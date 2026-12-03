import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { createThreadInput, threadAction } from "@/shared/contracts/channels";
import { lockThread, revokeThreadTasks } from "../agent/state";
import { HttpError, requireChannel, requireThread, type Actor } from "../dal";
import { db, type Transaction } from "../db";
import { bots, channels, messages, threads, user } from "../db/schema";
import { privateBot } from "./bots";
import { channelEvent } from "./channel-events";

export async function lockChannel(tx: Transaction, id: string) {
  const [channel] = await tx.select().from(channels).where(and(eq(channels.id, id), isNull(channels.deletedAt))).for("update");
  if (!channel) throw new HttpError(404, "找不到这个频道。");
  return channel;
}

export async function newThread(who: Actor, input: z.infer<typeof createThreadInput>) {
  if ("botId" in input) {
    return db.transaction(async tx => {
      const { bot } = await privateBot(tx, who.id, input.botId);
      let name = input.name;
      if (!name) {
        await tx.select({ id: user.id }).from(user).where(eq(user.id, who.id)).for("update");
        const [previous] = await tx.select({ total: count() }).from(threads)
          .where(and(eq(threads.ownerId, who.id), eq(threads.botId, input.botId)));
        name = previous.total ? `${bot.name.slice(0, 72)} · ${previous.total + 1}` : bot.name;
      }
      const [row] = await tx.insert(threads).values({ botId: input.botId, name, ownerId: who.id }).returning();
      return row;
    });
  }
  await requireChannel(who.id, input.channelId);
  throw new HttpError(409, "在频道主对话中 @Bot 开启回复线程。");
}

export async function threadList(who: Actor, channelId?: string) {
  const channel = channelId ? await requireChannel(who.id, channelId) : undefined;
  if (!channelId && process.env.BOTBOT_DEMO === "true") {
    await db.transaction(async tx => {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, who.id)).for("update");
      const existing = await tx.query.threads.findFirst({ columns: { id: true }, where: eq(threads.ownerId, who.id) });
      if (!existing) await tx.insert(threads).values({ ownerId: who.id, name: "演示会话" });
    });
  }
  const last = db.select({ body: sql<string>`left(${messages.body}, 140)`.as("summary"), createdAt: messages.createdAt }).from(messages)
    .where(and(eq(messages.threadId, threads.id), sql`(not ${threads.hasBranches} or ${messages.id} = ${threads.headMessageId})`))
    .orderBy(desc(messages.seq)).limit(1).as("last_message");
  const rows = await db.select({
    id: threads.id, name: threads.name, botId: threads.botId, botName: bots.name, channelId: threads.channelId,
    archived: sql<boolean>`${threads.archivedAt} is not null`, latest: last.body,
    lastAt: sql<Date>`coalesce(${last.createdAt}, ${threads.createdAt})`.mapWith(threads.createdAt),
  }).from(threads).leftJoin(bots, eq(bots.id, threads.botId)).leftJoinLateral(last, sql`true`)
    .where(and(isNull(threads.deletedAt), channelId
      ? channel?.mainThreadId ? eq(threads.id, channel.mainThreadId) : sql`false`
      : eq(threads.ownerId, who.id)))
    .orderBy(desc(sql`coalesce(${last.createdAt}, ${threads.createdAt})`), desc(threads.id));
  if (channelId) await requireChannel(who.id, channelId);
  return rows.map(row => ({
    ...row, canManage: !channel, lastAt: row.lastAt.toISOString(),
  }));
}

export async function manageThread(who: Actor, id: string, input: z.infer<typeof threadAction>) {
  const initial = await requireThread(who.id, id);
  return db.transaction(async tx => {
    const channel = initial.channelId ? await lockChannel(tx, initial.channelId) : undefined;
    await lockThread(tx, id);
    const thread = await requireThread(who.id, id, tx);
    if (channel && (thread.id === channel.mainThreadId || thread.parentMessageId)) {
      throw new HttpError(409, "请通过频道管理操作此会话。");
    }
    if (channel && channel.ownerId !== who.id && thread.createdBy !== who.id) {
      throw new HttpError(403, "只有频道创建者或线程发起人可以管理此线程。");
    }
    const values = input.action === "rename" ? { name: input.name }
      : input.action === "delete" ? { deletedAt: new Date() }
      : { archivedAt: input.action === "archive" ? new Date() : null };
    await tx.update(threads).set(values).where(eq(threads.id, id));
    if (input.action === "delete") await revokeThreadTasks(tx, id, "线程已删除。");
    await channelEvent(tx, id, { kind: "thread", id, state: input.action });
    if (channel && (input.action === "archive" || input.action === "delete")) return { fallback: channel.mainThreadId };
    return { ok: true };
  });
}
