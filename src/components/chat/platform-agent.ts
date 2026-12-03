import { AbstractAgent, type RunAgentInput } from "@ag-ui/client";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { Observable } from "rxjs";
import type { TaskState } from "@/shared/contracts/activity";
import type { ProviderSelection, TaskOptions } from "@/shared/contracts/chat";

type Activity = { id: string; state: TaskState };
type ReviewSubmission = { versionId: string; botId: string; clientId: string };

class ClientError extends Error {}

export class PlatformAgUiAgent extends AbstractAgent {
  submission: ((text: string) => { options?: TaskOptions; providerSelection?: ProviderSelection; botIds?: string[]; mentions?: string[] }) | undefined;
  onSubmitted: ((task: Activity | undefined, botIds: string[], review?: ReviewSubmission) => void) | undefined;
  onRejected: ((text: string, reason: string, review?: ReviewSubmission) => void) | undefined;
  onSettled: (() => void) | undefined;

  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable(subscriber => {
      const controller = new AbortController();
      subscriber.next({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
      void this.send(input, controller.signal).then(() => {
        subscriber.next({ type: EventType.RUN_FINISHED, threadId: input.threadId, runId: input.runId });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) subscriber.next({ type: EventType.RUN_ERROR,
          message: error instanceof ClientError ? error.message : "连接中断，请确认消息状态。" });
      }).finally(() => {
        subscriber.complete();
        this.onSettled?.();
      });
      return () => controller.abort();
    });
  }

  private async send(input: RunAgentInput, signal: AbortSignal) {
    const last = input.messages.at(-1);
    const text = last?.role === "user" && typeof last.content === "string" ? last.content : "";
    const review = input.forwardedProps?.runConfig?.review as ReviewSubmission | undefined;
    const submission = review ? { options: { reviewVersionId: review.versionId }, botIds: [review.botId] } : this.submission?.(text);
    const prefix = submission?.mentions?.filter(mention => !text.includes(mention)).join(" ");
    const messages = last?.role === "user" ? [{ ...last, id: review?.clientId ?? last.id, content: prefix ? prefix + " " + text : text }]
      : input.messages.slice(-1);
    const body = JSON.stringify({ ...input, messages, forwardedProps: {
      options: submission?.options, botIds: submission?.botIds, providerSelection: submission?.providerSelection,
    } });
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch("/api/ag-ui", {
          method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
          body, signal, cache: "no-store",
        });
        const result = await response.json();
        if (response.ok) {
          this.onSubmitted?.(result.tasks[0], submission?.botIds ?? [], review);
          return;
        }
        if (response.status < 500) {
          const reason = result.error ?? "消息发送失败。";
          this.onRejected?.(text, reason, review);
          throw new ClientError(reason);
        }
      } catch (error) {
        if (signal.aborted || error instanceof ClientError) throw error;
      }
      if (attempt >= 3) throw new ClientError("连接中断，打开会话确认消息状态。");
      await new Promise(resolve => setTimeout(resolve, attempt * 400));
    }
  }
}
