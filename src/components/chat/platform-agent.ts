import { AbstractAgent, type RunAgentInput } from "@ag-ui/client";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { EventSchema } from "@ag-ui/core/schemas";
import { Observable } from "rxjs";
import type { TaskOptions } from "@/shared/contracts/chat";

type Activity = { id: string; state: string };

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
  submission: ((text: string) => { options?: TaskOptions; botIds?: string[] }) | undefined;
  onActivity: ((activity: Activity | undefined) => void) | undefined;
  onSettled: (() => void) | undefined;

  run(input: RunAgentInput) { return this.subscribeToTask(input, true); }
  protected connect(input: RunAgentInput) { return this.subscribeToTask(input, false); }

  async cancel() {
    if (!this.activeTask) return;
    const response = await fetch("/api/tasks/" + this.activeTask + "/cancel", { method: "POST" });
    if (!response.ok) throw new Error("无法停止任务。");
    const { state } = await response.json();
    this.onActivity?.({ id: this.activeTask, state });
  }

  private async send(input: RunAgentInput, signal: AbortSignal): Promise<string | undefined> {
    const last = input.messages.at(-1);
    const text = last?.role === "user" && typeof last.content === "string" ? last.content : "";
    const body = JSON.stringify({ ...input, messages: input.messages.slice(-1), forwardedProps: this.submission?.(text) });
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch("/api/ag-ui", {
          method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
          body, signal, cache: "no-store",
        });
        const result = await response.json();
        if (response.ok) return result.tasks[0]?.id;
        if (response.status < 500) throw new ClientError(result.error ?? "消息发送失败。");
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
        const taskId = submit ? await this.send(input, controller.signal) : this.activeTask;
        if (!taskId) {
          subscriber.next({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
          subscriber.next({ type: EventType.RUN_FINISHED, threadId: input.threadId, runId: input.runId });
          subscriber.complete();
          this.onSettled?.();
          return;
        }
        this.activeTask = taskId;
        this.onActivity?.({ id: taskId, state: "queued" });
        let after = 0;
        let started = false;
        let attempts = 0;
        let terminal = false;
        const openText = new Set<string>();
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
          await retryDelay(attempts);
        }
        subscriber.complete();
        if (terminal) this.onSettled?.();
      })().catch((error: unknown) => {
        if (!controller.signal.aborted) {
          this.onActivity?.(undefined);
          subscriber.next({ type: EventType.RUN_ERROR, message: error instanceof ClientError ? error.message : "任务订阅失败。" });
          subscriber.complete();
        }
      });
      return () => { controller.abort(); };
    });
  }
}
