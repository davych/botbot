import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { EventType } from "@ag-ui/core";
import { db } from "../db";
import { messages, taskEvents, tasks, threads } from "../db/schema";
import { type Actor, requireThread } from "../dal";
import { enqueue, webQueue } from "../queue";
import { privateBot } from "./bots";
import { resolveModel } from "../providers/config";
import type { SendMessage } from "@/shared/contracts/chat";

export async function submit(who: Actor, input: SendMessage, rollback?: () => never) {
  const boss = await webQueue();
  return db.transaction(async tx => {
    await tx.select({ id: threads.id }).from(threads).where(eq(threads.id, input.threadId)).for("update");
    const thread = await requireThread(who.id, input.threadId, tx);
    const [previous] = await tx.select().from(messages).where(and(
      eq(messages.authorId, who.id), eq(messages.threadId, input.threadId), eq(messages.clientId, input.clientId),
    ));
    if (previous) {
      const previousTasks = await tx.select().from(tasks).where(eq(tasks.messageId, previous.id));
      return { message: previous, tasks: previousTasks };
    }
    const [message] = await tx.insert(messages).values({
      threadId: input.threadId, clientId: input.clientId, role: "user", authorId: who.id, authorName: who.name, body: input.text,
    }).returning();
    const selected = thread.botId ? await privateBot(tx, who.id, thread.botId) : null;
    const model = selected?.version.modelId ? await resolveModel(selected.version.modelId, tx) : null;
    const [task] = await tx.insert(tasks).values({
      threadId: input.threadId, messageId: message.id, actorId: who.id,
      botId: selected?.bot.id, botVersionId: selected?.version.id, modelVersionId: model?.modelVersion.id,
      providerVersionId: model?.providerVersion.id,
    }).returning();
    const active = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.threadId, input.threadId), inArray(tasks.state, ["queued", "running", "waiting_approval", "cancel_requested"])));
    if (active.length === 1) await enqueue(boss, tx, task.id);
    rollback?.();
    return { message, tasks: [task] };
  });
}

export async function snapshot(actorId: string, threadId: string) {
  return db.transaction(async tx => {
    const thread = await requireThread(actorId, threadId, tx);
    const history = await tx.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(asc(messages.seq));
    const active = await tx.select().from(tasks).where(and(
      eq(tasks.threadId, threadId), inArray(tasks.state, ["queued", "running", "waiting_approval", "cancel_requested"]),
    )).orderBy(asc(tasks.createdAt));
    return { thread, history, active };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export const finalStates = ["succeeded", "failed", "cancelled", "needs_attention"] as const;

export function taskStream(task: typeof tasks.$inferSelect, actorId: string, after: number, protocol: boolean, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    wake?.();
  };
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      signal.addEventListener("abort", stop, { once: true });
      const write = (line: string) => { if (!stopped) controller.enqueue(encoder.encode(line)); };
      try {
        write(": connected\n\n");
        let heartbeat = Date.now();
        while (!stopped && !signal.aborted) {
          await requireThread(actorId, task.threadId);
          const result = await db.transaction(async tx => ({
            rows: await tx.select().from(taskEvents).where(and(eq(taskEvents.taskId, task.id), gt(taskEvents.seq, after)))
              .orderBy(asc(taskEvents.seq)).limit(100),
            task: await tx.query.tasks.findFirst({ where: eq(tasks.id, task.id) }),
          }), { isolationLevel: "repeatable read", accessMode: "read only" });
          for (const row of result.rows) {
            after = row.seq;
            write("id: " + row.seq + "\ndata: " + JSON.stringify(protocol ? row.event : { seq: row.seq, version: row.version, event: row.event }) + "\n\n");
          }
          if (result.rows.length === 100) continue;
          if (!result.task || finalStates.some(state => state === result.task?.state)) break;
          if (!protocol && result.task.state === "waiting_approval") break;
          if (Date.now() - heartbeat > 10000) {
            write(": heartbeat\n\n");
            heartbeat = Date.now();
          }
          await new Promise<void>(resolve => { wake = resolve; timer = setTimeout(resolve, 250); });
        }
      } catch {
        write("data: " + JSON.stringify(protocol ? { type: EventType.RUN_ERROR, message: "订阅已停止。" } : { error: "订阅已停止。" }) + "\n\n");
      } finally {
        signal.removeEventListener("abort", stop);
        if (!stopped) controller.close();
      }
    },
    cancel: stop,
  }), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
