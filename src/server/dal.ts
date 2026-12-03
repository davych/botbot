import { and, eq, isNotNull, or } from "drizzle-orm";
import { authForRequest } from "./auth";
import { db, type Transaction } from "./db";
import { channelMembers, threads, user } from "./db/schema";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function actor(headers: Headers) {
  const session = await authForRequest(headers).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session?.user.enabled) throw new HttpError(401, "请登录后继续。");
  return { id: session.user.id, name: session.user.name, role: session.user.role };
}
export type Actor = Awaited<ReturnType<typeof actor>>;

export async function requireThread(actorId: string, threadId: string, database: typeof db | Transaction = db) {
  const [thread] = await database.select({
    id: threads.id, name: threads.name, ownerId: threads.ownerId, botId: threads.botId, kind: threads.kind, channelId: threads.channelId,
  })
    .from(threads).innerJoin(user, and(eq(user.id, actorId), eq(user.enabled, true)))
    .leftJoin(channelMembers, and(eq(channelMembers.channelId, threads.channelId), eq(channelMembers.userId, actorId)))
    .where(and(eq(threads.id, threadId), or(
      and(eq(threads.kind, "private"), eq(threads.ownerId, actorId)),
      and(eq(threads.kind, "channel"), isNotNull(channelMembers.userId)),
    )));
  if (!thread) throw new HttpError(404, "找不到这个会话。");
  return thread;
}
