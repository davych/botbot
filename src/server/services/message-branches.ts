import { and, eq, inArray, sql } from "drizzle-orm";
import { lockThread, openStates } from "../agent/state";
import { HttpError, requireThread } from "../dal";
import { db, type Transaction } from "../db";
import { messageFeedback, messages, tasks, threadContexts, threads } from "../db/schema";
import { channelEvent } from "./channel-events";

export async function branchIds(database: typeof db | Transaction, threadId: string, headId: string, before?: number, limit?: number) {
  const result = await database.execute<{ id: string }>(sql`
    with recursive branch as (
      select id, parent_id, seq from messages where id = ${headId} and thread_id = ${threadId}
      union all
      select m.id, m.parent_id, m.seq from messages m join branch b on b.parent_id = m.id
        where m.thread_id = ${threadId} and m.seq < b.seq
    )
    select id from branch where ${before === undefined ? sql`true` : sql`seq < ${before}`}
    order by seq desc ${limit === undefined ? sql`` : sql`limit ${limit}`}
  `);
  return result.rows.map(row => row.id);
}

export async function idleBranch(tx: Transaction, threadId: string) {
  const [active] = await tx.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.threadId, threadId), inArray(tasks.state, openStates))).limit(1);
  if (active) throw new HttpError(409, "请等当前任务完成或停止后再切换分支。");
}

export async function moveBranch(tx: Transaction, threadId: string, headId: string | null, newBranch = false) {
  await tx.update(threads).set({ headMessageId: headId, ...(newBranch ? { hasBranches: true } : {}) }).where(eq(threads.id, threadId));
  await tx.delete(threadContexts).where(eq(threadContexts.threadId, threadId));
  await channelEvent(tx, threadId, { kind: "thread", id: threadId, state: "branch" });
}

export async function chooseBranch(actorId: string, threadId: string, headId: string) {
  return db.transaction(async tx => {
    await lockThread(tx, threadId);
    const thread = await requireThread(actorId, threadId, tx);
    if (thread.archivedAt) throw new HttpError(409, "请先恢复这个线程。");
    const row = await tx.query.messages.findFirst({ where: and(eq(messages.id, headId), eq(messages.threadId, threadId)) });
    if (!row) throw new HttpError(404, "找不到消息分支。");
    if (headId === thread.headMessageId) return { headId };
    await idleBranch(tx, threadId);
    await moveBranch(tx, threadId, headId, true);
    return { headId };
  });
}

export async function rateMessage(actorId: string, threadId: string, messageId: string, rating: "positive" | "negative") {
  return db.transaction(async tx => {
    await requireThread(actorId, threadId, tx);
    const row = await tx.query.messages.findFirst({ where: and(eq(messages.id, messageId), eq(messages.threadId, threadId),
      eq(messages.role, "assistant")) });
    if (!row) throw new HttpError(404, "找不到可反馈的回复。");
    await tx.insert(messageFeedback).values({ actorId, messageId, rating }).onConflictDoUpdate({
      target: [messageFeedback.messageId, messageFeedback.actorId], set: { rating, updatedAt: new Date() },
    });
    return { rating };
  });
}
