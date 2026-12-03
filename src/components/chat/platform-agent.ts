import { AbstractAgent, type RunAgentInput } from "@ag-ui/client";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { EventSchema } from "@ag-ui/core/schemas";
import { Observable } from "rxjs";
import type { ProviderSelection, TaskOptions } from "@/shared/contracts/chat";

type Activity = { id: string; state: string };
type ReviewSubmission = { versionId: string; botId: string; clientId: string };

class ClientError extends Error {}
const retryDelay = (times: number) => new Promise(resolve => setTimeout(resolve, Math.min(times * 400, 2200)));

async function* frames(source: ReadableStream<Uint8Array>) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      buffer += decoder.decode(new Uint8Array(part.value), { stream: true });
      if (buffer.length > 512_000) throw new ClientError("事件过大。");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const data = buffer.slice(0, boundary).split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart());
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
        if (data.length) yield JSON.parse(data.join("\n"));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export class PlatformAgUiAgent extends AbstractAgent {
  activeTask: string | undefined;
  resumeAfter = 0;
  submission: ((text: string) => { options?: TaskOptions; providerSelection?: ProviderSelection; botIds?: string[]; mentions?: string[] }) | undefined;
  onActivity: ((activity: Activity | undefined) => void) | undefined;
  onConnection: ((reconnecting: boolean) => void) | undefined;
  onSettled: (() => void) | undefined;
  onSubmitted: ((botIds: string[], review?: ReviewSubmission) => void) | undefined;
  onRejected: ((text: string, reason: string, review?: ReviewSubmission) => void) | undefined;

  run(input: RunAgentInput) { return this.subscribeToTask(input, true); }
  protected connect(input: RunAgentInput) { return this.subscribeToTask(input, false); }

  async cancel(taskId: string) {
    const response = await fetch("/api/tasks/" + taskId + "/cancel", { method: "POST" });
    if (!response.ok) throw new Error("无法停止任务。");
    const { state } = await response.json();
    if (state === "cancel_requested") this.onActivity?.({ id: taskId, state });
    else { this.onActivity?.(undefined); this.onSettled?.(); }
  }

  private async send(input: RunAgentInput, signal: AbortSignal): Promise<Activity | undefined> {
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
        if (response.ok) { this.onSubmitted?.(submission?.botIds ?? [], review); return result.tasks[0]; }
        if (response.status < 500) {
          const reason = result.error ?? "消息发送失败。";
          this.onRejected?.(text, reason, review);
          throw new ClientError(reason);
        }
      } catch (error) {
        if (signal.aborted || error instanceof ClientError || attempt >= 3) throw error;
      }
      if (attempt >= 3) throw new ClientError("连接中断，打开会话确认消息状态。");
      await retryDelay(attempt);
    }
  }

  private subscribeToTask(input: RunAgentInput, submit: boolean): Observable<BaseEvent> {
    return new Observable(subscriber => {
      const controller = new AbortController();
      void (async () => {
        const submitted = submit ? await this.send(input, controller.signal) : undefined;
        const taskId = submit ? submitted?.id : this.activeTask;
        if (!taskId) {
          subscriber.next({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
          subscriber.next({ type: EventType.RUN_FINISHED, threadId: input.threadId, runId: input.runId });
          subscriber.complete();
          this.onSettled?.();
          return;
        }
        this.activeTask = taskId;
        if (submitted) this.onActivity?.(submitted);
        let after = submit ? 0 : this.resumeAfter;
        let started = false;
        let attempts = 0;
        let terminal = false;
        const openText = new Set<string>();
        const seenTools = new Set<string>();
        while (!controller.signal.aborted && !terminal) {
          try {
            const response = await fetch("/api/tasks/" + taskId + "/events?afterSeq=" + after, {
              cache: "no-store", signal: controller.signal,
            });
            if (!response.ok || !response.body) {
              if (response.status < 500) throw new ClientError("无法访问任务。");
              throw new Error("SSE unavailable");
            }
            for await (const frame of frames(response.body)) {
              if (!frame.event) throw new ClientError("订阅已停止。");
              if (frame.seq <= after) continue;
              if (frame.version !== 1 || !Number.isSafeInteger(frame.seq)) throw new ClientError("事件版本不受支持。");
              after = frame.seq;
              if (attempts) this.onConnection?.(false);
              attempts = 0;
              const event = EventSchema.parse(frame.event);
              if (event.type === EventType.RUN_STARTED) {
                if (started) {
                  for (const messageId of openText) subscriber.next({ type: EventType.TEXT_MESSAGE_END, messageId });
                  openText.clear();
                  subscriber.next({ type: EventType.MESSAGES_SNAPSHOT, messages: input.messages });
                  continue;
                }
                started = true;
              }
              if (event.type === EventType.TEXT_MESSAGE_START) openText.add(event.messageId);
              if (event.type === EventType.TEXT_MESSAGE_END) openText.delete(event.messageId);
              if (event.type === EventType.TOOL_CALL_START) seenTools.add(event.toolCallId);
              if (event.type === EventType.TOOL_CALL_RESULT && !seenTools.has(event.toolCallId)) continue;
              if (event.type === EventType.STATE_SNAPSHOT && typeof event.snapshot?.state === "string") {
                this.onActivity?.({ id: taskId, state: event.snapshot.state });
              }
              if (event.type === EventType.RUN_FINISHED || event.type === EventType.RUN_ERROR) {
                for (const messageId of openText) subscriber.next({ type: EventType.TEXT_MESSAGE_END, messageId });
                if (!started) subscriber.next({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
                this.activeTask = undefined;
                this.onActivity?.(undefined);
                terminal = true;
              }
              subscriber.next(event.type === EventType.RUN_STARTED || event.type === EventType.RUN_FINISHED
                ? { ...event, runId: input.runId } : event);
              if (terminal) break;
            }
          } catch (error) {
            if (controller.signal.aborted) return;
            if (error instanceof ClientError) throw error;
          }
          if (terminal || controller.signal.aborted) break;
          if (++attempts > 6) throw new ClientError("连接中断，重新打开会话可继续查看。");
          this.onConnection?.(true);
          await retryDelay(attempts);
        }
        subscriber.complete();
        if (terminal) this.onSettled?.();
      })().catch((error: unknown) => {
        if (!controller.signal.aborted) {
          this.onConnection?.(false);
          this.onActivity?.(undefined);
          subscriber.next({ type: EventType.RUN_ERROR, message: error instanceof ClientError ? error.message : "任务订阅失败。" });
          subscriber.complete();
        }
      });
      return () => { controller.abort(); };
    });
  }
}
