import { EventType } from "@ag-ui/core";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { bots, botVersions, channelBots, channelInvitations, channelMembers, channels, tasks, threads, user } from "../db/schema";
import { HttpError, type Actor, requireThread } from "../dal";
import { lockThread, nextTask, openStates, saveEvents } from "../agent/state";
import { webQueue } from "../queue";
import { channelAction, newChannel } from "@/shared/contracts/channels";
import { privateBot } from "./bots";
import { channelEvent } from "./channel-events";

export async function createChannel(who: Actor, input: z.infer<typeof newChannel>) {
  return db.transaction(async tx => {
    const [channel] = await tx.insert(channels).values({ ...input, ownerId: who.id }).returning();
    await tx.insert(channelMembers).values({ channelId: channel.id, userId: who.id });
    const [thread] = await tx.insert(threads).values({ name: channel.name, kind: "channel", channelId: channel.id }).returning();
    return { id: channel.id, threadId: thread.id };
  });
}

export function channelList(who: Actor) {
  return db.select({
    id: channels.id, name: channels.name, description: channels.description, threadId: threads.id, ownerId: channels.ownerId,
  }).from(channels).innerJoin(channelMembers, and(eq(channelMembers.channelId, channels.id), eq(channelMembers.userId, who.id)))
    .innerJoin(threads, eq(threads.channelId, channels.id)).orderBy(channels.name);
}

export function invitations(who: Actor) {
  return db.select({
    id: channelInvitations.id, channelId: channels.id, name: channels.name, from: user.name,
  }).from(channelInvitations).innerJoin(channels, eq(channelInvitations.channelId, channels.id))
    .innerJoin(user, eq(user.id, channelInvitations.inviterId))
    .where(and(eq(channelInvitations.inviteeId, who.id), eq(channelInvitations.state, "pending"))).orderBy(channels.name);
}

export async function channelThread(id: string, database: typeof db | Transaction = db) {
  const thread = await database.query.threads.findFirst({ where: eq(threads.channelId, id) });
  if (!thread) throw new HttpError(404, "找不到频道。");
  return thread;
}

export async function channelDirectory(channelId: string, database: typeof db | Transaction = db) {
  return database.select({ id: bots.id, name: bots.name, kind: bots.kind, modelId: botVersions.modelId }).from(channelBots)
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

export async function channelDetails(who: Actor, id: string) {
  const thread = await channelThread(id);
  await requireThread(who.id, thread.id);
  const [channel, members, botList] = await Promise.all([
    db.query.channels.findFirst({ where: eq(channels.id, id) }),
    db.select({ id: user.id, name: user.name, enabled: user.enabled }).from(channelMembers)
      .innerJoin(user, eq(user.id, channelMembers.userId)).where(eq(channelMembers.channelId, id)).orderBy(user.name),
    channelDirectory(id),
  ]);
  await requireThread(who.id, thread.id);
  return { channel, members, bots: botList, canManage: channel?.ownerId === who.id };
}

export async function answerInvite(who: Actor, id: string, accept: boolean) {
  const invite = await db.query.channelInvitations.findFirst({
    where: and(eq(channelInvitations.id, id), eq(channelInvitations.inviteeId, who.id)),
  });
  if (!invite) throw new HttpError(404, "找不到邀请。");
  const thread = await channelThread(invite.channelId);
  return db.transaction(async tx => {
    await lockThread(tx, thread.id);
    const [current] = await tx.select().from(channelInvitations).where(eq(channelInvitations.id, id)).for("update");
    if (current.state !== "pending") {
      if (current.state === "accepted" && accept) {
        await requireThread(who.id, thread.id, tx);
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
  const thread = await channelThread(id);
  const boss = await webQueue();
  return db.transaction(async tx => {
    await lockThread(tx, thread.id);
    await requireThread(who.id, thread.id, tx);
    const channel = await tx.query.channels.findFirst({ where: eq(channels.id, id) });
    if (!channel) throw new HttpError(404, "找不到频道。");
    if (input.action !== "leave" && channel.ownerId !== who.id) throw new HttpError(403, "仅频道创建者可以管理设置。");
    if (input.action === "invite") {
      const target = await tx.query.user.findFirst({ where: and(eq(user.email, input.email.toLowerCase()), eq(user.enabled, true)) });
      if (!target) throw new HttpError(404, "找不到已注册并启用的账号。");
      const existing = await tx.query.channelMembers.findFirst({ where: and(eq(channelMembers.channelId, id), eq(channelMembers.userId, target.id)) });
      if (existing) throw new HttpError(409, "该账号已是频道成员。");
      await tx.insert(channelInvitations).values({ channelId: id, inviterId: who.id, inviteeId: target.id }).onConflictDoNothing();
    } else if (input.action === "bind") {
      await privateBot(tx, who.id, input.botId);
      await tx.insert(channelBots).values({ channelId: id, botId: input.botId }).onConflictDoNothing();
      await channelEvent(tx, thread.id, { kind: "bot", id: input.botId, state: "bound" });
    } else {
      const targetBot = input.action === "unbind" ? input.botId : undefined;
      const targetUser = input.action === "remove-member" ? input.userId : input.action === "leave" ? who.id : undefined;
      if (targetUser === channel.ownerId) throw new HttpError(409, "创建者需要继续管理此频道。");
      if (targetBot) {
        await tx.delete(channelBots).where(and(eq(channelBots.channelId, id), eq(channelBots.botId, targetBot)));
        await channelEvent(tx, thread.id, { kind: "bot", id: targetBot, state: "unbound" });
      }
      if (targetUser) {
        await tx.delete(channelMembers).where(and(eq(channelMembers.channelId, id), eq(channelMembers.userId, targetUser)));
        await tx.update(channelInvitations).set({ state: "revoked" }).where(and(eq(channelInvitations.channelId, id), eq(channelInvitations.inviteeId, targetUser)));
        await channelEvent(tx, thread.id, { kind: "member", id: targetUser, state: "removed" });
      }
      const affected = await tx.select().from(tasks).where(and(eq(tasks.threadId, thread.id), inArray(tasks.state, openStates),
        targetBot ? eq(tasks.botId, targetBot) : eq(tasks.actorId, targetUser!))).for("update");
      for (const task of affected) {
        const state = task.state === "running" || task.state === "cancel_requested" ? "cancel_requested" : "cancelled";
        await tx.update(tasks).set({ state, detail: "频道权限已变更。", updatedAt: new Date() }).where(eq(tasks.id, task.id));
        if (state === "cancelled") await saveEvents(tx, task.id, [{ type: EventType.RUN_ERROR, code: "cancelled", message: "频道权限已变更。" }]);
        await channelEvent(tx, thread.id, { kind: "task", id: task.id, state });
      }
      await nextTask(boss, tx, thread.id);
    }
    return { ok: true };
  });
}
