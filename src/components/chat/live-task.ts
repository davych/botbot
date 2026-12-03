import { useEffect, useRef, useState } from "react";
import { HttpAgent } from "@ag-ui/client";
import type { BaseEvent } from "@ag-ui/core";
import { z } from "zod";
import { applyTaskEvent, terminalTask, type Execution, type TaskProgress } from "@/shared/contracts/activity";
import { ApiError } from "../api";

const cursor = z.object({ seq: z.number().int().positive(), previousSeq: z.number().int().nonnegative(),
  version: z.literal(1), taskId: z.string() });

export function useLiveTask(threadId: string, execution: Execution | undefined, onChanged: () => void) {
  const id = execution?.id;
  const seed = execution?.progress;
  const [live, setLive] = useState<{ id: string; progress: TaskProgress }>();
  const [reconnecting, setReconnecting] = useState(false);
  const initial = useRef(seed);
  const active = !!seed && !terminalTask(seed.state);
  useEffect(() => { initial.current = seed; }, [seed]);

  useEffect(() => {
    if (!id || !active || !initial.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    let progress = initial.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const agent = new HttpAgent({ url: "/api/ag-ui", threadId, fetch: async (input, init) => {
      const reply = await fetch(input, { ...init, signal, cache: "no-store" });
      if (!reply.ok) throw new ApiError(reply.status, "无法连接智能体事件。");
      return reply;
    } });
    let attempts = 0;
    let unsubscribe: (() => void) | undefined;

    function retry(error?: unknown) {
      if (signal.aborted || terminalTask(progress.state)) return;
      if (error instanceof ApiError && [401, 404].includes(error.status)) { onChanged(); return; }
      setReconnecting(true);
      timer = setTimeout(connect, Math.min(250 + ++attempts * 300, 2500));
    }

    function connect() {
      const subscription = agent.run({ threadId, runId: id!, messages: [], tools: [], state: {}, context: [],
        forwardedProps: { operation: "events", taskId: id, afterSeq: progress.seq } }).subscribe({
        next(event: BaseEvent) {
          const decoded = cursor.safeParse(event.metadata?.botbotCursor);
          if (!decoded.success || decoded.data.taskId !== id) return;
          const frame = decoded.data;
          if (frame.seq <= progress.seq) return;
          if (frame.previousSeq !== progress.seq) {
            unsubscribe?.();
            retry();
            return;
          }
          const before = progress.state;
          progress = applyTaskEvent(progress, frame.seq, event);
          setLive({ id: id!, progress });
          attempts = 0;
          setReconnecting(false);
          if (before !== progress.state) onChanged();
        },
        error: retry,
        complete: () => retry(),
      });
      unsubscribe = () => subscription.unsubscribe();
    }
    connect();
    return () => { controller.abort(); clearTimeout(timer); unsubscribe?.(); };
  }, [active, id, onChanged, threadId]);

  const progress = seed && live && live.id === id && live.progress.seq > seed.seq ? live.progress : seed;
  return { progress, reconnecting: active && reconnecting };
}
