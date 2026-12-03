import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import { messages, threads } from "../db/schema";
import { requireThread } from "../dal";

export async function searchMessages(actorId: string, threadId: string, query: string) {
  const thread = await requireThread(actorId, threadId);
  const room = threadId === thread.mainThreadId && thread.channelId;
  const bodyPosition = sql<number>`strpos(lower(${messages.body}), lower(${query}))`;
  const titlePosition = sql<number>`strpos(lower(${threads.name}), lower(${query}))`;
  const hits = await db.select({
    id: messages.id, threadId: messages.threadId, threadName: threads.name, authorName: messages.authorName,
    createdAt: messages.createdAt, snippet: sql<string>`substring(${messages.body}, greatest(1, ${bodyPosition} - 45), 160)`,
  }).from(messages).innerJoin(threads, eq(threads.id, messages.threadId))
    .where(and(isNull(threads.deletedAt), room ? eq(threads.channelId, room) : eq(threads.id, threadId),
      or(sql`${bodyPosition} > 0`, sql`${titlePosition} > 0 and ${messages.id} = ${threads.headMessageId}`)))
    .orderBy(desc(sql`${bodyPosition} > 0`), desc(messages.seq)).limit(40);
  await requireThread(actorId, threadId);
  return hits.map(hit => ({ ...hit, createdAt: hit.createdAt.toISOString() }));
}
