import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { authForRequest } from "./auth";
import { db, type Transaction } from "./db";
import { channelMembers, channels, threads, user } from "./db/schema";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Actor = { id: string; name: string; role: "admin" | "user"; avatarUrl?: string | null };

export async function authenticatedSession(headers: Headers): Promise<{ who: Actor; sessionId: string }> {
  const session = await authForRequest(headers).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session?.user.enabled) throw new HttpError(401, "请登录后继续。");
  return { who: { id: session.user.id, name: session.user.name, role: session.user.role, avatarUrl: session.user.image }, sessionId: session.session.id };
}
export async function actor(headers: Headers) {
  return (await authenticatedSession(headers)).who;
}

export async function requireChannel(actorId: string, channelId: string, database: typeof db | Transaction = db) {
  const [channel] = await database.select({ id: channels.id, name: channels.name, ownerId: channels.ownerId, mainThreadId: channels.mainThreadId })
    .from(channels).innerJoin(channelMembers, and(eq(channelMembers.channelId, channels.id), eq(channelMembers.userId, actorId)))
    .innerJoin(user, and(eq(user.id, actorId), eq(user.enabled, true)))
    .where(and(eq(channels.id, channelId), isNull(channels.deletedAt)));
  if (!channel) throw new HttpError(404, "找不到这个频道。");
  return channel;
}

export async function requireThread(actorId: string, threadId: string, database: typeof db | Transaction = db) {
  const [thread] = await database.select({
    id: threads.id, name: threads.name, ownerId: threads.ownerId, botId: threads.botId, kind: threads.kind, channelId: threads.channelId,
    createdBy: threads.createdBy, archivedAt: threads.archivedAt, headMessageId: threads.headMessageId, hasBranches: threads.hasBranches,
    parentMessageId: threads.parentMessageId, mainThreadId: channels.mainThreadId, channelOwnerId: channels.ownerId, channelName: channels.name,
    channelJoinedAt: channelMembers.createdAt,
  })
    .from(threads).innerJoin(user, and(eq(user.id, actorId), eq(user.enabled, true)))
    .leftJoin(channels, eq(channels.id, threads.channelId))
    .leftJoin(channelMembers, and(eq(channelMembers.channelId, threads.channelId), eq(channelMembers.userId, actorId)))
    .where(and(eq(threads.id, threadId), isNull(threads.deletedAt), or(
      and(eq(threads.kind, "private"), eq(threads.ownerId, actorId)),
      and(eq(threads.kind, "channel"), isNotNull(channelMembers.userId), isNull(channels.deletedAt)),
    )));
  if (!thread) throw new HttpError(404, "找不到这个会话。");
  return thread;
}
