import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, type Transaction } from "../db";
import { threads } from "../db/schema";
import { HttpError, requireThread } from "../dal";
import { privateBot } from "./bots";
import { channelBot } from "./channels";

export type BotScope = Awaited<ReturnType<typeof resolveBotScope>>;
export type BotContentTarget = { threadId: string; botId: string };

export async function resolveBotScope(actorId: string, threadId: string, botId: string | null, database: typeof db | Transaction = db,
  allowDraft = false) {
  const unavailable = () => new HttpError(404, "找不到这个 Bot 的内容。");
  const thread = await requireThread(actorId, threadId, database).catch(async error => {
    if (!(error instanceof HttpError) || error.status !== 404 || !allowDraft || !botId) throw error;
    const existing = await database.query.threads.findFirst({ columns: { id: true }, where: eq(threads.id, threadId) });
    if (existing) throw unavailable();
    return undefined;
  });
  if (thread?.channelId) {
    if (!botId || !thread.channelOwnerId) throw unavailable();
    const { bot, version } = await channelBot(database, thread.channelId, botId);
    const role = thread.channelOwnerId === actorId ? "owner" as const : "member" as const;
    return { actorId, threadId, botId, bot, version, channelId: thread.channelId, channelName: thread.channelName,
      channelOwnerId: thread.channelOwnerId, role, draft: false };
  }
  if (thread && thread.botId !== botId) throw unavailable();
  const configured = botId ? await privateBot(database, actorId, botId) : undefined;
  return { actorId, threadId, botId, bot: configured?.bot, version: configured?.version,
    channelId: null, channelName: null, channelOwnerId: null, role: "private" as const, draft: !thread };
}

export function scopeThreads(database: typeof db | Transaction, scope: BotScope) {
  return database.select({ id: threads.id }).from(threads).where(and(isNull(threads.deletedAt),
    scope.channelId ? eq(threads.channelId, scope.channelId) : and(eq(threads.id, scope.threadId), eq(threads.ownerId, scope.actorId))));
}

export function botObjectDirectory(scope: BotScope) {
  if (!scope.botId) return "";
  const scene = scope.channelId ? "channels/" + scope.channelId
    : "private/" + createHash("sha256").update(scope.actorId).digest("hex") + "/" + scope.threadId;
  return "bots/" + scope.botId + "/" + scene + "/";
}

export function soulFor(scope: BotScope, version = scope.version) {
  const scene = scope.role === "owner"
    ? "你正在与频道创建者协作。可以协助拟定频道规则、整理共享成果或梳理成员配置。频道权限只能由应用执行。"
    : scope.role === "member"
      ? "你正在与频道成员协作。可以讨论和整理这个频道的共享成果。成员管理和频道设置由创建者负责。"
      : "这是账号的私人会话。使用本对话的历史、工作记录以及此账号与当前 Bot 的长期记忆。";
  return [
    version?.description || "以清晰的中文协作。",
    version?.soul?.trim(),
    "当前场景：" + scene,
  ].filter(Boolean).join("\n\n");
}
