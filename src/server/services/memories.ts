import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { userBotMemories } from "../db/schema";
import { HttpError, requireThread, type Actor } from "../dal";
import { privateBot } from "./bots";

export const memoryInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), id: z.uuid().optional(), threadId: z.uuid(), text: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("delete"), id: z.uuid(), threadId: z.uuid() }),
]);

export async function readMemories(actorId: string, botId: string) {
  return db.select({ id: userBotMemories.id, text: userBotMemories.text, updatedAt: userBotMemories.updatedAt })
    .from(userBotMemories).where(and(eq(userBotMemories.userId, actorId), eq(userBotMemories.botId, botId), eq(userBotMemories.deleted, false)))
    .orderBy(desc(userBotMemories.updatedAt)).limit(30);
}

async function ownThread(who: Actor, threadId: string) {
  const thread = await requireThread(who.id, threadId);
  if (thread.kind !== "private" || !thread.botId) throw new HttpError(403, "个人记忆只用于已配置 Bot 的私人会话。");
  await privateBot(db, who.id, thread.botId);
  return thread.botId;
}

export async function memoryList(who: Actor, threadId: string) {
  return readMemories(who.id, await ownThread(who, threadId));
}

export async function changeMemory(who: Actor, input: z.infer<typeof memoryInput>) {
  const botId = await ownThread(who, input.threadId);
  if (input.action === "save" && !input.id) {
    const [memory] = await db.insert(userBotMemories).values({ userId: who.id, botId, sourceId: input.threadId, text: input.text })
      .returning({ id: userBotMemories.id });
    return memory;
  }
  const [memory] = await db.update(userBotMemories).set(
    input.action === "delete" ? { deleted: true, updatedAt: new Date() } : { text: input.text, updatedAt: new Date() },
  ).where(and(eq(userBotMemories.id, input.id!), eq(userBotMemories.userId, who.id), eq(userBotMemories.botId, botId), eq(userBotMemories.deleted, false)))
    .returning({ id: userBotMemories.id });
  if (!memory) throw new HttpError(404, "找不到该偏好。");
  return memory;
}
