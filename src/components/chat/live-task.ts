import { useEffect, useRef, useState } from "react";
import { EventSchema } from "@ag-ui/core/schemas";
import { applyTaskEvent, terminalTask, type Execution, type TaskProgress } from "@/shared/contracts/activity";

async function* frames(source: ReadableStream<Uint8Array>) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      buffer += decoder.decode(part.value, { stream: true });
      if (buffer.length > 1_000_000) throw new Error("Event stream frame too large");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const data = buffer.slice(0, boundary).split("\n").filter(line => line.startsWith("data:"));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
        if (data.length) yield JSON.parse(data.map(line => line.slice(5).trimStart()).join("\n"));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function useLiveTask(execution: Execution | undefined, onChanged: () => void) {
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
    void (async () => {
      let attempts = 0;
      while (!signal.aborted && !terminalTask(progress.state)) {
        try {
          const response = await fetch(`/api/tasks/${id}/events?follow=true&afterSeq=${progress.seq}`, { signal, cache: "no-store" });
          if ([401, 404].includes(response.status)) { onChanged(); return; }
          if (!response.ok || !response.body) throw new Error("Event stream unavailable");
          let connected = false;
          for await (const frame of frames(response.body)) {
            if (frame.version !== 1 || !Number.isSafeInteger(frame.seq)) throw new Error("Invalid event cursor");
            if (frame.seq <= progress.seq) continue;
            if (frame.previousSeq !== progress.seq) throw new Error("Missing earlier task event");
            const before = progress.state;
            progress = applyTaskEvent(progress, frame.seq, EventSchema.parse(frame.event));
            setLive({ id: id!, progress });
            if (!connected) { connected = true; setReconnecting(false); attempts = 0; }
            if (before !== progress.state) onChanged();
            if (terminalTask(progress.state)) return;
          }
        } catch {
          if (signal.aborted) return;
        }
        if (signal.aborted) return;
        setReconnecting(true);
        await new Promise(resolve => setTimeout(resolve, Math.min(++attempts * 350, 2500)));
      }
    })();
    return () => controller.abort();
  }, [active, id, onChanged]);

  const progress = seed && live && live.id === id && live.progress.seq > seed.seq ? live.progress : seed;
  return { progress, reconnecting: active && reconnecting };
}
