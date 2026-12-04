import { EventType, type BaseEvent } from "@ag-ui/core";
import { and, asc, count, eq, inArray, isNull, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PgBoss } from "pg-boss";
import { db, type Transaction } from "../db";
import { agentRuns, bots, messages, providerConnections, providerVersions, taskEvents, tasks, threads } from "../db/schema";
import { HttpError, requireThread } from "../dal";
import { enqueue, type JobData } from "../queue";
import { privateBot } from "../services/bots";
import { channelBot } from "../services/channels";
import { channelEvent } from "../services/channel-events";
import { activityEvent } from "@/shared/contracts/activity";

export type Task = typeof tasks.$inferSelect;
export type RunningTask = Task & { runId: string };
export const openStates = ["queued", "running", "waiting_approval", "waiting_tool", "cancel_requested"] as const;
export const finalStates = ["succeeded", "failed", "cancelled", "needs_attention"] as const;
export type FinalState = typeof finalStates[number];

export class StaleRun extends Error {}
export class Cancelled extends Error {}
export class NeedsAttention extends Error {}

export async function lockThread(tx: Transaction, id: string) {
  const [row] = await tx.select({ id: threads.id }).from(threads).where(eq(threads.id, id)).for("update");
  if (!row) throw new HttpError(404, "找不到会话。");
}

export async function nextTask(boss: PgBoss, tx: Transaction, threadId: string) {
  const prior = alias(tasks, "prior_collaboration_step");
  const replacement = alias(tasks, "replacement_collaboration_step");
  const blocked = tx.select({ id: prior.id }).from(prior).where(and(
    eq(prior.collaborationRevisionId, tasks.collaborationRevisionId),
    sql`${prior.collaborationOrder} < ${tasks.collaborationOrder}`, ne(prior.state, "succeeded"),
    notExists(tx.select({ id: replacement.id }).from(replacement).where(eq(replacement.retryOf, prior.id))),
  ));
  const [head] = await tx.select({ id: tasks.id, jobId: tasks.jobId, state: tasks.state }).from(tasks)
    .innerJoin(messages, eq(messages.id, tasks.messageId))
    .where(and(eq(tasks.threadId, threadId), inArray(tasks.state, openStates),
      or(ne(tasks.state, "queued"), isNull(tasks.collaborationRevisionId), sql`${tasks.collaborationOrder} < 2`, notExists(blocked))))
    .orderBy(sql`${tasks.state} = 'queued'`, asc(messages.seq), asc(tasks.collaborationOrder), asc(tasks.createdAt), asc(tasks.id)).limit(1);
  if (!head || head.state !== "queued" || head.jobId) return;
  const jobId = await enqueue(boss, tx, head.id);
  await tx.update(tasks).set({ jobId }).where(eq(tasks.id, head.id));
}

export async function requireTaskAccess(task: Task, database: typeof db | Transaction = db) {
  const thread = await requireThread(task.actorId, task.threadId, database);
  if (thread.channelId && task.botId) await channelBot(database, thread.channelId, task.botId);
  else if (thread.kind === "private") {
    if (thread.botId !== task.botId) throw new HttpError(404, "找不到可用于当前会话的 Bot。");
    if (task.botId) await privateBot(database, task.actorId, task.botId);
  }
  return thread;
}

async function hasCapacity(tx: Transaction, task: Task) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"botbot-user:" + task.actorId}, 0))`);
  const other = and(eq(tasks.state, "running"), ne(tasks.id, task.id));
  const [account] = await tx.select({ count: count() }).from(tasks).where(and(other, eq(tasks.actorId, task.actorId)));
  if (account.count >= 5) return false;
  if (!task.providerVersionId) return true;
  const [model] = await tx.select({ id: providerConnections.id, limit: providerVersions.concurrency }).from(providerVersions)
    .innerJoin(providerConnections, eq(providerConnections.id, providerVersions.providerId))
    .where(eq(providerVersions.id, task.providerVersionId)).for("update", { of: providerConnections });
  if (!model) return true;
  const [provider] = await tx.select({ count: count() }).from(tasks)
    .innerJoin(providerVersions, eq(tasks.providerVersionId, providerVersions.id))
    .where(and(other, eq(providerVersions.providerId, model.id)));
  return provider.count < model.limit;
}

export async function claim(boss: PgBoss, data: JobData, jobId: string): Promise<RunningTask | null> {
  const taskId = data.taskId;
  const task = await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) });
  if (!task) return null;
  return db.transaction(async tx => {
    await lockThread(tx, task.threadId);
    const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
    if (!current || current.jobId !== jobId || !["queued", "running", "waiting_tool", "cancel_requested"].includes(current.state)) return null;
    if (current.state !== "cancel_requested" && !await hasCapacity(tx, current)) {
      const retry = await enqueue(boss, tx, taskId, data.stage, new Date(Date.now() + 1800 + Math.random() * 500));
      await tx.update(tasks).set({ jobId: retry, state: data.stage ? "waiting_tool" : "queued", updatedAt: new Date() }).where(eq(tasks.id, taskId));
      return null;
    }
    if (current.runId) {
      await tx.update(agentRuns).set({ state: "interrupted", updatedAt: new Date() })
        .where(and(eq(agentRuns.id, current.runId), eq(agentRuns.state, "running")));
    }
    const fence = current.fence + 1;
    const [run] = await tx.insert(agentRuns).values({ taskId: task.id, parentId: current.runId, fence }).returning();
    const state = current.state === "cancel_requested" ? "cancel_requested" : "running";
    const [row] = await tx.update(tasks).set({
      state, runId: run.id, fence, startedAt: current.startedAt ?? new Date(), updatedAt: new Date(), detail: null,
    }).where(eq(tasks.id, taskId)).returning();
    await saveEvents(tx, task.id, [
      { type: EventType.RUN_STARTED, threadId: task.threadId, runId: run.id, parentRunId: current.runId ?? undefined },
      { type: EventType.STATE_SNAPSHOT, snapshot: { taskId, state, attempt: fence } },
    ]);
    await channelEvent(tx, task.threadId, { kind: "task", id: task.id, state });
    return { ...row, runId: run.id };
  });
}

export async function checkRun(tx: Transaction, task: RunningTask, authorize = true) {
  if (authorize) await lockThread(tx, task.threadId);
  const [current] = await tx.select().from(tasks).where(eq(tasks.id, task.id)).for("update");
  if (!current || current.fence !== task.fence || current.runId !== task.runId) throw new StaleRun();
  if (authorize) {
    if (current.state === "cancel_requested") throw new Cancelled();
    if (current.state !== "running") throw new StaleRun();
    await requireTaskAccess(current, tx);
  }
  return current;
}

export async function saveEvents(tx: Transaction, taskId: string, events: BaseEvent[]) {
  if (events.length) await tx.insert(taskEvents).values(events.map(event => ({ taskId, event })));
}

export async function emit(task: RunningTask, ...events: BaseEvent[]) {
  await db.transaction(async tx => {
    await checkRun(tx, task);
    await saveEvents(tx, task.id, events);
  });
}

export async function finish(boss: PgBoss, task: RunningTask, requested: FinalState, detail?: string, message?: { id: string; text: string },
  failedDelivery = false) {
  await db.transaction(tx => finishInTransaction(tx, boss, task, requested, detail, message, failedDelivery));
}

export async function finishInTransaction(tx: Transaction, boss: PgBoss, task: RunningTask, requested: FinalState, detail?: string, message?: { id: string; text: string },
  failedDelivery = false) {
  await lockThread(tx, task.threadId);
  const current = await checkRun(tx, task, false);
  if (!["running", "cancel_requested"].includes(current.state)) throw new StaleRun();
  let state: FinalState = current.state === "cancel_requested" ? "cancelled" : requested;
  if (state === "succeeded") {
    try { await requireTaskAccess(task, tx); }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      state = "cancelled";
    }
  }
  if (state === "succeeded" && message) {
    const bot = task.botId ? await tx.query.bots.findFirst({ where: eq(bots.id, task.botId) }) : undefined;
    const thread = await tx.query.threads.findFirst({ columns: { headMessageId: true }, where: eq(threads.id, task.threadId) });
    await tx.insert(messages).values({
      id: message.id, threadId: task.threadId, role: "assistant", authorName: bot?.name ?? "演示 Bot",
      body: message.text, authorBotId: task.botId, replyTaskId: task.id,
      parentId: task.options.regenerateParent !== undefined ? task.options.regenerateParent : thread?.headMessageId,
    });
    await tx.update(threads).set({ headMessageId: message.id }).where(eq(threads.id, task.threadId));
    await channelEvent(tx, task.threadId, { kind: "message", id: message.id, state: "assistant" });
  }
  const safeDetail = state === "cancelled" ? "任务已停止。" : detail;
  const deliveryStatus = current.deliveryStatus === "uploading"
    ? state === "succeeded" ? "ready" : state === "needs_attention" && failedDelivery ? "failed" : null : current.deliveryStatus;
  await saveEvents(tx, task.id, [
    ...(deliveryStatus && deliveryStatus !== current.deliveryStatus ? [activityEvent({ kind: "delivery", state: deliveryStatus })] : []),
    { type: EventType.STATE_SNAPSHOT, snapshot: { taskId: task.id, state } },
    state === "succeeded"
      ? { type: EventType.RUN_FINISHED, threadId: task.threadId, runId: task.runId }
      : { type: EventType.RUN_ERROR, message: safeDetail ?? "任务未完成。", code: state },
  ]);
  await tx.update(tasks).set({ state, detail: safeDetail, deliveryStatus, updatedAt: new Date() }).where(eq(tasks.id, task.id));
  await tx.update(agentRuns).set({ state, updatedAt: new Date() }).where(eq(agentRuns.id, task.runId));
  await channelEvent(tx, task.threadId, { kind: "task", id: task.id, state });
  await nextTask(boss, tx, task.threadId);
}

export async function cancelTask(boss: PgBoss, actorId: string, id: string) {
  const initial = await db.query.tasks.findFirst({ where: eq(tasks.id, id) });
  if (!initial || initial.actorId !== actorId) throw new HttpError(404, "找不到可停止的任务。");
  return db.transaction(async tx => {
    await lockThread(tx, initial.threadId);
    await requireThread(actorId, initial.threadId, tx);
    const [current] = await tx.select().from(tasks).where(eq(tasks.id, id)).for("update");
    if (current.state === "queued" || current.state === "waiting_approval" || current.state === "waiting_tool") {
      await tx.update(tasks).set({ state: "cancelled", detail: "任务已停止。", updatedAt: new Date() }).where(eq(tasks.id, id));
      await saveEvents(tx, id, [{ type: EventType.RUN_ERROR, message: "任务已停止。", code: "cancelled" }]);
      await channelEvent(tx, current.threadId, { kind: "task", id, state: "cancelled" });
      await nextTask(boss, tx, current.threadId);
      return { state: "cancelled" };
    }
    if (current.state === "running") {
      await tx.update(tasks).set({ state: "cancel_requested", updatedAt: new Date() }).where(eq(tasks.id, id));
      await saveEvents(tx, id, [{ type: EventType.STATE_SNAPSHOT, snapshot: { taskId: id, state: "cancel_requested" } }]);
      await channelEvent(tx, current.threadId, { kind: "task", id, state: "cancel_requested" });
      return { state: "cancel_requested" };
    }
    return { state: current.state };
  });
}

export async function revokeThreadTasks(tx: Transaction, threadId: string, detail: string, filter?: SQL) {
  const affected = await tx.select({ id: tasks.id, state: tasks.state }).from(tasks)
    .where(and(eq(tasks.threadId, threadId), inArray(tasks.state, openStates), filter)).for("update");
  for (const task of affected) {
    const state = task.state === "running" || task.state === "cancel_requested" ? "cancel_requested" : "cancelled";
    await tx.update(tasks).set({ state, detail, updatedAt: new Date() }).where(eq(tasks.id, task.id));
    if (state === "cancelled") await saveEvents(tx, task.id, [{ type: EventType.RUN_ERROR, code: "cancelled", message: detail }]);
    await channelEvent(tx, threadId, { kind: "task", id: task.id, state });
  }
}
