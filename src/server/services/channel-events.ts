import { and, asc, eq, gt } from "drizzle-orm";
import { db, type Transaction } from "../db";
import { channelEvents, threads } from "../db/schema";
import { requireChannel } from "../dal";

type ChannelEvent = { kind: "member" | "bot" | "message" | "task" | "artifact" | "thread"; id?: string; state?: string };

export async function channelEvent(tx: Transaction, threadId: string, event: ChannelEvent) {
  const thread = await tx.query.threads.findFirst({ columns: { channelId: true }, where: eq(threads.id, threadId) });
  if (thread?.channelId) await tx.insert(channelEvents).values({
    channelId: thread.channelId, threadId, kind: event.kind, state: event.state, subjectId: event.id,
  });
}

export function channelStream(channelId: string, actorId: string, after: number, signal: AbortSignal) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  const stop = () => { stopped = true; clearTimeout(timer); wake?.(); };
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      signal.addEventListener("abort", stop, { once: true });
      const send = (frame: string) => { if (!stopped) controller.enqueue(encoder.encode(frame)); };
      try {
        let heartbeat = Date.now();
        send(": connected\n\n");
        while (!stopped && !signal.aborted) {
          await requireChannel(actorId, channelId);
          const rows = await db.select().from(channelEvents)
            .where(and(eq(channelEvents.channelId, channelId), gt(channelEvents.seq, after))).orderBy(asc(channelEvents.seq)).limit(100);
          if (rows.length) {
            await requireChannel(actorId, channelId);
            for (const row of rows) {
              after = row.seq;
              send("id: " + row.seq + "\ndata: " + JSON.stringify(row) + "\n\n");
            }
          }
          if (rows.length === 100) continue;
          if (Date.now() - heartbeat > 10000) { send(": heartbeat\n\n"); heartbeat = Date.now(); }
          await new Promise<void>(resolve => { wake = resolve; timer = setTimeout(resolve, 400); });
        }
      } catch {
        send("event: closed\ndata: {}\n\n");
      } finally {
        signal.removeEventListener("abort", stop);
        if (!stopped) controller.close();
      }
    },
    cancel: stop,
  }), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
