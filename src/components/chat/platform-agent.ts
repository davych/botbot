import { AbstractAgent, type RunAgentInput } from "@ag-ui/client";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { Observable } from "rxjs";

export class PlatformAgUiAgent extends AbstractAgent {
  activeTask: string | undefined;

  run(input: RunAgentInput): Observable<BaseEvent> {
    return this.events("/api/ag-ui", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }, false);
  }

  protected connect(): Observable<BaseEvent> {
    return this.activeTask
      ? this.events("/api/tasks/" + this.activeTask + "/events", {}, true)
      : new Observable(subscriber => subscriber.complete());
  }

  private events(url: string, init: RequestInit, replay: boolean): Observable<BaseEvent> {
    return new Observable(subscriber => {
      const controller = new AbortController();
      void (async () => {
        let cursor = 0;
        let terminal = false;
        let attempts = 0;
        while (!controller.signal.aborted && !terminal) {
          try {
            const response = await fetch(url + (replay ? "?afterSeq=" + cursor : ""), { ...init, cache: "no-store", signal: controller.signal });
            if (!response.ok || !response.body) {
              if (response.status < 500) {
                subscriber.next({ type: EventType.RUN_ERROR, message: "无法访问任务。" });
                break;
              }
              throw new Error("SSE unavailable");
            }
            const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
            let pending = "";
            try {
              while (!terminal) {
                const part = await reader.read();
                if (part.done) break;
                pending += part.value;
                let delimiter = pending.indexOf("\n\n");
                while (delimiter >= 0) {
                  const raw = pending.slice(0, delimiter).split("\n").find(line => line.startsWith("data: "));
                  pending = pending.slice(delimiter + 2);
                  delimiter = pending.indexOf("\n\n");
                  if (!raw) continue;
                  const payload = JSON.parse(raw.slice(6));
                  const event: BaseEvent = replay ? payload.event : payload;
                  if (replay && !event) {
                    subscriber.next({ type: EventType.RUN_ERROR, message: "订阅已停止。" });
                    terminal = true;
                    break;
                  }
                  if (replay && payload.seq <= cursor) continue;
                  if (replay) cursor = payload.seq;
                  subscriber.next(event);
                  terminal = event.type === EventType.RUN_FINISHED || event.type === EventType.RUN_ERROR;
                }
              }
            } finally {
              await reader.cancel().catch(() => {});
              reader.releaseLock();
            }
          } catch {
            if (controller.signal.aborted) return;
          }
          if (terminal || controller.signal.aborted) break;
          if (!replay || ++attempts > 6) {
            subscriber.next({ type: EventType.RUN_ERROR, message: "连接中断。重新打开会话可继续查看。" });
            break;
          }
          await new Promise(resolve => setTimeout(resolve, Math.min(attempts * 400, 2000)));
        }
        subscriber.complete();
      })().catch(() => subscriber.error(new Error("任务订阅失败")));
      return () => controller.abort();
    });
  }
}
