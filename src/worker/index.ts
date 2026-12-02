import { randomUUID } from "node:crypto";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { streamText } from "ai";
import { and, asc, eq } from "drizzle-orm";
import { db, pool } from "../server/db";
import { messages, taskEvents, tasks, threads } from "../server/db/schema";
import { enqueue, queueName, startQueue } from "../server/queue";
import { demoModel, fixtureSections } from "../server/providers/demo";
import { pinnedModel } from "../server/providers/model";

const boss = await startQueue(true);

await boss.work<{ taskId: string }>(queueName, { localConcurrency: 5, pollingIntervalSeconds: 0.5 }, async jobs => {
  for (const job of jobs) {
    const task = await db.query.tasks.findFirst({ where: eq(tasks.id, job.data.taskId) });
    if (!task || !["queued", "running"].includes(task.state)) continue;
    const runId = randomUUID();
    const messageId = randomUUID();
    const toolCallId = randomUUID();
    const event = (value: BaseEvent) => db.insert(taskEvents).values({ taskId: task.id, event: value });
    await db.transaction(async tx => {
      await tx.update(tasks).set({ state: "running", updatedAt: new Date() }).where(eq(tasks.id, task.id));
      await tx.insert(taskEvents).values({ taskId: task.id, event: { type: EventType.RUN_STARTED, runId, threadId: task.threadId } });
    });
    try {
      const source = await db.query.messages.findFirst({ where: eq(messages.id, task.messageId) });
      if (!source) throw new Error("Missing trigger");
      const configured = task.modelVersionId && task.providerVersionId
        ? await pinnedModel(task.modelVersionId, task.providerVersionId) : null;
      if (!configured && process.env.BOTBOT_DEMO !== "true") throw new Error("No configured model");
      const sections = fixtureSections(source.body);
      if (!configured) {
        await event({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: "整理需求", parentMessageId: messageId });
        await event({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: "{}" });
        await event({ type: EventType.TOOL_CALL_END, toolCallId });
        await event({ type: EventType.TOOL_CALL_RESULT, messageId: randomUUID(), toolCallId, role: "tool", content: "需求已读取" });
      }
      await event({ type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" });
      const model = streamText({ model: configured?.model ?? demoModel(sections), prompt: source.body, maxRetries: 0,
        abortSignal: AbortSignal.timeout(configured?.timeoutMs ?? 30000), onError: () => {} });
      let body = "";
      for await (const delta of model.textStream) {
        body += delta;
        await event({ type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta });
      }
      if (await model.finishReason !== "stop") throw new Error("Incomplete model stream");
      await event({ type: EventType.TEXT_MESSAGE_END, messageId });
      await finish("succeeded", { type: EventType.RUN_FINISHED, threadId: task.threadId, runId }, body);
    } catch {
      await finish("failed", { type: EventType.RUN_ERROR, message: "任务未完成。", code: "worker_failed" });
    }
    async function finish(state: "succeeded" | "failed", finalEvent: BaseEvent, body?: string) {
      if (!task) return;
      await db.transaction(async tx => {
        await tx.select({ id: threads.id }).from(threads).where(eq(threads.id, task.threadId)).for("update");
        if (body) await tx.insert(messages).values({ id: messageId, threadId: task.threadId, role: "assistant", authorName: "演示 Bot", body });
        await tx.insert(taskEvents).values({ taskId: task.id, event: finalEvent });
        await tx.update(tasks).set({ state, updatedAt: new Date() }).where(eq(tasks.id, task.id));
        const [next] = await tx.select().from(tasks).where(and(eq(tasks.threadId, task.threadId), eq(tasks.state, "queued")))
          .orderBy(asc(tasks.createdAt)).limit(1);
        if (next) await enqueue(boss, tx, next.id);
      });
    }
  }
});

console.info("Botbot Worker ready");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  void boss.stop({ graceful: true, timeout: 15_000 }).then(() => pool.end()).catch(() => { process.exitCode = 1; });
});
