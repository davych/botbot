import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { WorkItem } from "@/shared/contracts/activity";
import { db } from "../db";
import { bots, channelMembers, channels, collaborationRevisions, collaborations, tasks, threads } from "../db/schema";
import { openStates } from "../agent/state";

export async function workItems(actorId: string): Promise<WorkItem[]> {
  const later = alias(tasks, "later_execution");
  const visible = and(isNull(threads.deletedAt), or(eq(threads.ownerId, actorId),
    and(isNotNull(threads.channelId), isNull(channels.deletedAt), isNotNull(channelMembers.userId))));
  const executing = await db.select({
    id: tasks.id, threadId: tasks.threadId, messageId: tasks.messageId, title: sql<string>`coalesce(${channels.name}, ${threads.name})`,
    botId: tasks.botId, botName: bots.name, channelId: threads.channelId, state: tasks.state,
    attention: sql<boolean>`${tasks.actorId} = ${actorId} and ${tasks.state} in ('waiting_approval','needs_attention','failed')`,
  }).from(tasks).innerJoin(threads, eq(tasks.threadId, threads.id))
    .leftJoin(bots, eq(bots.id, tasks.botId)).leftJoin(channels, eq(threads.channelId, channels.id))
    .leftJoin(channelMembers, and(eq(channelMembers.channelId, threads.channelId), eq(channelMembers.userId, actorId)))
    .leftJoin(collaborationRevisions, eq(tasks.collaborationRevisionId, collaborationRevisions.id))
    .leftJoin(collaborations, eq(collaborationRevisions.collaborationId, collaborations.id))
    .leftJoin(later, eq(later.retryOf, tasks.id))
    .where(and(visible, isNull(later.id), or(isNull(tasks.collaborationRevisionId), eq(collaborationRevisions.version, collaborations.version)),
      or(inArray(tasks.state, openStates),
      and(eq(tasks.actorId, actorId), inArray(tasks.state, ["failed", "needs_attention"]), sql`${tasks.updatedAt} > now() - interval '1 day'`))))
    .orderBy(desc(sql`${tasks.actorId} = ${actorId} and ${tasks.state} = 'waiting_approval'`), desc(tasks.updatedAt)).limit(24);
  const decisions = await db.select({
    id: collaborations.id, threadId: collaborations.threadId, messageId: collaborationRevisions.requestMessageId,
    title: channels.name, channelId: channels.id,
  }).from(collaborations).innerJoin(threads, eq(collaborations.threadId, threads.id))
    .innerJoin(channels, eq(threads.channelId, channels.id))
    .innerJoin(channelMembers, and(eq(channelMembers.channelId, channels.id), eq(channelMembers.userId, actorId)))
    .innerJoin(collaborationRevisions, and(eq(collaborationRevisions.collaborationId, collaborations.id),
      eq(collaborationRevisions.version, collaborations.version)))
    .where(and(visible, eq(collaborations.actorId, actorId), isNull(collaborationRevisions.decision),
      sql`not exists (select 1 from ${tasks} where ${tasks.collaborationRevisionId} = ${collaborationRevisions.id} and ${tasks.state} <> 'succeeded'
        and not exists (select 1 from agent_tasks replacement where replacement.retry_of = ${tasks.id}))`))
    .orderBy(desc(collaborationRevisions.createdAt)).limit(20);
  return [...decisions.map(row => ({ ...row, attention: true, state: "business_decision" as const, botId: null, botName: null })), ...executing];
}
