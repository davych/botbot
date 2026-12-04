import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import { requireThread, HttpError } from "../dal";
import { db } from "../db";
import { messages, threadReads } from "../db/schema";

export function unreadSequence(actorId: string, threadId: SQLWrapper, joinedAt?: SQLWrapper) {
  return sql<number | null>`(
    select m.seq from ${messages} m
    where m.thread_id = ${threadId} and m.author_id is distinct from ${actorId}
      and (m.client_id is null or m.client_id not like 'origin:%')
      ${joinedAt ? sql`and m.created_at >= ${joinedAt}` : sql.empty()}
      and m.seq > coalesce((select r.through_seq from ${threadReads} r where r.actor_id = ${actorId} and r.thread_id = ${threadId}), 0)
    order by m.seq desc limit 1
  )`.mapWith(value => value === null ? null : Number(value));
}

export async function markThreadRead(actorId: string, threadId: string, throughSeq: number) {
  return db.transaction(async tx => {
    await requireThread(actorId, threadId, tx);
    const message = await tx.query.messages.findFirst({ columns: { id: true },
      where: and(eq(messages.threadId, threadId), eq(messages.seq, throughSeq)) });
    if (!message) throw new HttpError(404, "找不到这条消息。");
    await tx.insert(threadReads).values({ actorId, threadId, throughSeq }).onConflictDoUpdate({
      target: [threadReads.actorId, threadReads.threadId],
      set: { throughSeq: sql`greatest(${threadReads.throughSeq}, excluded.through_seq)` },
      setWhere: sql`${threadReads.throughSeq} < excluded.through_seq`,
    });
    return { throughSeq };
  });
}
