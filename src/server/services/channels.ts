import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { bots, botVersions, channelBots, channelInvitations, channelMembers, channelPeers, channels, tasks, threads, user } from "../db/schema";
import { HttpError, type Actor, requireChannel } from "../dal";
import { nextTask, revokeThreadTasks } from "../agent/state";
import { webQueue } from "../queue";
import { channelAction, newChannel } from "@/shared/contracts/channels";
import { privateBot } from "./bots";
import { channelEvent } from "./channel-events";
import { lockChannel } from "./threads";
import { presenceIds } from "./channel-rtc";
import { unreadSequence } from "./thread-reads";

export async function createChannel(who: Actor, input: z.infer<typeof newChannel>) {
  return db.transaction(async tx => {
    const [channel] = await tx.insert(channels).values({ ...input, ownerId: who.id }).returning();
    await tx.insert(channelMembers).values({ channelId: channel.id, userId: who.id });
    const [thread] = await tx.insert(threads).values({ name: channel.name, kind: "channel", channelId: channel.id, createdBy: who.id }).returning();
    await tx.update(channels).set({ mainThreadId: thread.id }).where(eq(channels.id, channel.id));
    return { id: channel.id, threadId: thread.id };
  });
}

export function channelList(who: Actor) {
  const unread = unreadSequence(who.id, sql`t.id`, channelMembers.createdAt);
  return db.select({
    id: channels.id, name: channels.name, description: channels.description, threadId: threads.id, ownerId: channels.ownerId,
    unread: sql<boolean>`exists (select 1 from ${threads} t where t.channel_id = ${channels.id}
      and t.deleted_at is null and ${unread} is not null)`,
  }).from(channels).innerJoin(channelMembers, and(eq(channelMembers.channelId, channels.id), eq(channelMembers.userId, who.id)))
    .innerJoin(threads, eq(threads.id, channels.mainThreadId)).where(isNull(channels.deletedAt)).orderBy(channels.name);
}

export function invitations(who: Actor) {
  return db.select({
    id: channelInvitations.id, channelId: channels.id, name: channels.name, from: user.name,
  }).from(channelInvitations).innerJoin(channels, eq(channelInvitations.channelId, channels.id))
    .innerJoin(user, eq(user.id, channelInvitations.inviterId))
    .where(and(eq(channelInvitations.inviteeId, who.id), eq(channelInvitations.state, "pending"), isNull(channels.deletedAt))).orderBy(channels.name);
}

export async function channelThread(id: string, database: typeof db | Transaction = db) {
  const [thread] = await database.select({ id: threads.id }).from(threads).innerJoin(channels, eq(channels.mainThreadId, threads.id))
    .where(and(eq(channels.id, id), isNull(channels.deletedAt)));
  if (!thread) throw new HttpError(404, "找不到频道。");
  return thread;
}

export async function channelDirectory(channelId: string, database: typeof db | Transaction = db) {
  return database.select({ id: bots.id, name: bots.name, avatarUrl: bots.avatarUrl, description: botVersions.description, kind: bots.kind, modelId: botVersions.modelId }).from(channelBots)
    .innerJoin(bots, eq(channelBots.botId, bots.id)).innerJoin(botVersions, eq(bots.currentId, botVersions.id))
    .where(and(eq(channelBots.channelId, channelId), eq(bots.enabled, true),
      or(eq(bots.kind, "private"), eq(bots.published, true)))).orderBy(bots.name);
}

export async function channelBot(database: typeof db | Transaction, channelId: string, botId: string) {
  const [result] = await database.select({ bot: bots, version: botVersions }).from(channelBots)
    .innerJoin(bots, eq(channelBots.botId, bots.id)).innerJoin(botVersions, eq(bots.currentId, botVersions.id))
    .where(and(eq(channelBots.channelId, channelId), eq(bots.id, botId), eq(bots.enabled, true),
      or(eq(bots.kind, "private"), eq(bots.published, true))));
  if (!result) throw new HttpError(404, "这个 Bot 目前未在频道启用。");
  return result;
}

export function channelPeople(channelId: string, database: typeof db | Transaction = db) {
  return database.select({ id: user.id, name: user.name, avatarUrl: user.image, enabled: user.enabled }).from(channelMembers)
    .innerJoin(user, eq(user.id, channelMembers.userId)).where(eq(channelMembers.channelId, channelId)).orderBy(user.name);
}

export async function channelDetails(who: Actor, id: string) {
  await requireChannel(who.id, id);
  const [channel, members, botList, online] = await Promise.all([
    db.query.channels.findFirst({ columns: { id: true, name: true, ownerId: true, description: true }, where: eq(channels.id, id) }),
    channelPeople(id),
    channelDirectory(id),
    presenceIds(id),
  ]);
  await requireChannel(who.id, id);
  return { channel, members, bots: botList, online: online.map(row => row.actorId), canManage: channel?.ownerId === who.id };
}

export async function answerInvite(who: Actor, id: string, accept: boolean) {
  const invite = await db.query.channelInvitations.findFirst({
    where: and(eq(channelInvitations.id, id), eq(channelInvitations.inviteeId, who.id)),
  });
  if (!invite) throw new HttpError(404, "找不到邀请。");
  return db.transaction(async tx => {
    await lockChannel(tx, invite.channelId);
    const thread = await channelThread(invite.channelId, tx);
    const [current] = await tx.select().from(channelInvitations).where(eq(channelInvitations.id, id)).for("update");
    if (current.state !== "pending") {
      if (current.state === "accepted" && accept) {
        await requireChannel(who.id, invite.channelId, tx);
        return { threadId: thread.id };
      }
      throw new HttpError(409, "该邀请已处理。");
    }
    if (accept) await tx.insert(channelMembers).values({ channelId: current.channelId, userId: who.id }).onConflictDoNothing();
    await tx.update(channelInvitations).set({ state: accept ? "accepted" : "declined" }).where(eq(channelInvitations.id, id));
    if (accept) await channelEvent(tx, thread.id, { kind: "member", id: who.id, state: "joined" });
    return { threadId: accept ? thread.id : undefined };
  });
}

export async function manageChannel(who: Actor, id: string, input: z.infer<typeof channelAction>) {
  const boss = ["unbind", "remove-member", "leave"].includes(input.action) ? await webQueue() : undefined;
  return db.transaction(async tx => {
    const channel = await lockChannel(tx, id);
    await requireChannel(who.id, id, tx);
    if (input.action !== "leave" && channel.ownerId !== who.id) throw new HttpError(403, "仅频道创建者可以管理设置。");
    const thread = await channelThread(id, tx);
    if (input.action === "settings") {
      const { name, description } = input;
      await tx.update(channels).set({ name, description }).where(eq(channels.id, id));
      await tx.update(threads).set({ name }).where(eq(threads.id, thread.id));
      await channelEvent(tx, thread.id, { kind: "thread", id, state: "channel-settings" });
    } else if (input.action === "invite") {
      const target = await tx.query.user.findFirst({ where: and(eq(user.email, input.email.toLowerCase()), eq(user.enabled, true)) });
      if (!target) throw new HttpError(404, "找不到已注册并启用的账号。");
      const existing = await tx.query.channelMembers.findFirst({ where: and(eq(channelMembers.channelId, id), eq(channelMembers.userId, target.id)) });
      if (existing) throw new HttpError(409, "该账号已是频道成员。");
      const [saved] = await tx.insert(channelInvitations).values({ channelId: id, inviterId: who.id, inviteeId: target.id })
        .onConflictDoNothing().returning({ id: channelInvitations.id });
      if (!saved) throw new HttpError(409, "这个账号已有待处理的邀请。");
    } else if (input.action === "bind") {
      await privateBot(tx, who.id, input.botId);
      const [saved] = await tx.insert(channelBots).values({ channelId: id, botId: input.botId }).onConflictDoNothing().returning();
      if (!saved) throw new HttpError(409, "这个 Bot 已在频道内。");
      await channelEvent(tx, thread.id, { kind: "bot", id: input.botId, state: "bound" });
    } else {
      const scoped = await tx.select({ id: threads.id }).from(threads)
        .where(and(eq(threads.channelId, id), isNull(threads.deletedAt))).orderBy(asc(threads.id)).for("update");
      if (input.action === "delete") {
        const now = new Date();
        await tx.update(channels).set({ deletedAt: now }).where(eq(channels.id, id));
        await tx.update(channelInvitations).set({ state: "revoked" }).where(eq(channelInvitations.channelId, id));
        await tx.delete(channelPeers).where(eq(channelPeers.channelId, id));
        for (const row of scoped) await revokeThreadTasks(tx, row.id, "频道已删除。");
        return { ok: true };
      }
      const targetBot = input.action === "unbind" ? input.botId : undefined;
      const targetUser = input.action === "remove-member" ? input.userId : input.action === "leave" ? who.id : undefined;
      if (targetUser === channel.ownerId) throw new HttpError(409, "创建者需要继续管理此频道。");
      if (targetBot) {
        await tx.delete(channelBots).where(and(eq(channelBots.channelId, id), eq(channelBots.botId, targetBot)));
        await channelEvent(tx, thread.id, { kind: "bot", id: targetBot, state: "unbound" });
      }
      if (targetUser) {
        await tx.delete(channelMembers).where(and(eq(channelMembers.channelId, id), eq(channelMembers.userId, targetUser)));
        await tx.delete(channelPeers).where(and(eq(channelPeers.channelId, id), eq(channelPeers.actorId, targetUser)));
        await tx.update(channelInvitations).set({ state: "revoked" }).where(and(eq(channelInvitations.channelId, id), eq(channelInvitations.inviteeId, targetUser)));
        await channelEvent(tx, thread.id, { kind: "member", id: targetUser, state: "removed" });
      }
      const filter = targetBot ? eq(tasks.botId, targetBot) : targetUser ? eq(tasks.actorId, targetUser) : undefined;
      if (filter && boss) for (const row of scoped) {
        await revokeThreadTasks(tx, row.id, "频道权限已变更。", filter);
        await nextTask(boss, tx, row.id);
      }
    }
    return { ok: true };
  });
}
