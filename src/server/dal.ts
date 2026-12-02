import { and, eq } from "drizzle-orm";
import { auth } from "./auth";
import { db, type Transaction } from "./db";
import { threads, user } from "./db/schema";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function actor(headers: Headers) {
  const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session?.user.enabled) throw new HttpError(401, "请登录后继续。");
  return { id: session.user.id, name: session.user.name, role: session.user.role };
}
export type Actor = Awaited<ReturnType<typeof actor>>;

export async function requireThread(actorId: string, threadId: string, database: typeof db | Transaction = db) {
  const [thread] = await database.select({ id: threads.id, name: threads.name, ownerId: threads.ownerId, botId: threads.botId })
    .from(threads).innerJoin(user, and(eq(user.id, actorId), eq(user.enabled, true)))
    .where(and(eq(threads.id, threadId), eq(threads.ownerId, actorId)));
  if (!thread) throw new HttpError(404, "找不到这个会话。");
  return thread;
}
