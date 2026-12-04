import { appendSoul, soulInput, type BotContent, type BotDocument, type BotFile, type soulUpdate } from "@/shared/contracts/bot-content";
import { and, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { HttpError, type Actor } from "../dal";
import { db, type Transaction } from "../db";
import { botVersions, messages, tasks, toolCalls, user, userBotMemories } from "../db/schema";
import { botWorkRecord, listArtifacts } from "./artifacts";
import { resolveBotScope, soulFor, type BotScope } from "./bot-scope";
import { canManageBot, lockBot, saveBotSoul } from "./bots";

const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>|]/g, character => "\\" + character);
const documentKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu, "");
const memoryLimit = 40;

export function sensitiveBotContent(text: string) {
  return /密码|口令|验证码|私钥|密钥|机密|身份证号|银行卡|\b(?:pass(?:word|code|phrase)|credentials?|secrets?|private[ _-]?key|(?:api|access)[ _-]?key|access[ _-]?token|bearer)\b|\b(?:sk[-_]|gh[pousr]_|xox[baprs]-|AKIA|ASIA)[a-z0-9_-]{8,}|https?:\/\/[^/\s]+:[^/\s]+@|\b[A-Za-z0-9+/_-]{36,}={0,2}\b/iu.test(text);
}

export function soulEditRequested(text: string) {
  if (/^\s*(?:请问\s*)?(?:如何|怎么|在哪里|是否可以|how (?:do|can|should) i\b)/iu.test(text)
    || /(?:不要|不用|别|暂不|please (?:do not|don't))\s*(?:补充|添加|修改|更新|编辑|edit|append|change|update)/iu.test(text)) return false;
  return /\bsoul(?:\.md)?\b|人格配置|角色设定/i.test(text) &&
    /补充|添加|加入|新增|更新|修改|编辑|保存|记入|写入|加一条|\b(?:add|append|edit|change|save|update|write)\b/i.test(text);
}

export async function botContent(who: Actor, threadId: string, botId: string, allowDraft: boolean, file?: BotFile, timeZone?: string) {
  return db.transaction(async database => {
    const scope = await resolveBotScope(who.id, threadId, botId, database, allowDraft);
    const labels = {
      botName: scope.bot!.name,
      context: scope.channelName ?? (scope.draft ? "新对话" : "当前私聊"),
      role: scope.role,
    };
    if (!file) return { ...labels, artifacts: await listArtifacts(scope, database) } satisfies BotContent;
    const editable = file === "SOUL.md" && scope.version && canManageBot(who, scope.bot!)
      ? { versionId: scope.version.id, soul: scope.version.soul } : undefined;
    const body = file === "SOUL.md" ? soulFor(scope) : memoryText(scope, await botWorkRecord(scope, database), timeZone,
      await botMemories(scope, database));
    return { ...labels, editable, markdown: "# " + file + "\n\n" + body + "\n" } satisfies BotDocument;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function editSoul(who: Actor, threadId: string, botId: string, draft: boolean, input: z.infer<typeof soulUpdate>) {
  return db.transaction(async tx => {
    await resolveBotScope(who.id, threadId, botId, tx, draft);
    const bot = await lockBot(tx, botId);
    if (!bot || !canManageBot(who, bot)) throw new HttpError(404, "找不到可管理的 Bot。");
    if (bot.currentId !== input.versionId) throw new HttpError(409, "SOUL.md 已更新，请重新打开文件后保存。");
    const version = await tx.query.botVersions.findFirst({ where: eq(botVersions.id, input.versionId) });
    if (!version) throw new HttpError(404, "找不到这个 Bot 的 SOUL.md。");
    return saveBotSoul(tx, who, bot, version, input.soul, "bot.soul_edited");
  });
}

export async function appendSoulRule(tx: Transaction, actorId: string, threadId: string, botId: string, sourceId: string, rule: string) {
  const { bot: target } = await resolveBotScope(actorId, threadId, botId, tx);
  const [who, source] = await Promise.all([
    tx.query.user.findFirst({ where: and(eq(user.id, actorId), eq(user.enabled, true)) }),
    tx.query.messages.findFirst({ where: and(eq(messages.id, sourceId), eq(messages.threadId, threadId), eq(messages.authorId, actorId)) }),
  ]);
  if (!target || !who || !source || !soulEditRequested(source.body) || !canManageBot(who, target)) {
    throw new HttpError(403, "当前消息没有授权修改这个 Bot 的 SOUL.md。");
  }
  if (sensitiveBotContent(source.body) || sensitiveBotContent(rule)) throw new HttpError(400, "SOUL.md 未保存，请移除敏感信息后重试。");
  const bot = await lockBot(tx, botId);
  const current = bot?.currentId ? await tx.query.botVersions.findFirst({ where: eq(botVersions.id, bot.currentId) }) : undefined;
  if (!bot?.enabled || !current) throw new HttpError(404, "找不到可管理的 Bot。");
  if (!canManageBot(who, bot)) throw new HttpError(403, "当前账号无权修改这个 Bot 的 SOUL.md。");
  const lines = new Set(current.soul.split("\n").map(documentKey));
  const [prior] = await tx.select({ output: toolCalls.output }).from(toolCalls)
    .innerJoin(tasks, eq(tasks.id, toolCalls.taskId)).innerJoin(messages, eq(messages.id, tasks.messageId))
    .where(and(eq(tasks.botId, botId), eq(tasks.actorId, actorId), eq(messages.body, source.body),
      eq(toolCalls.name, appendSoul), eq(toolCalls.state, "succeeded")))
    .orderBy(desc(toolCalls.updatedAt)).limit(1);
  const priorRule = (prior?.output as { rule?: string } | undefined)?.rule;
  if (lines.has(documentKey(rule)) || (priorRule && lines.has(documentKey(priorRule)))) {
    return { text: "SOUL.md 已包含这条规则。", rule: priorRule ?? rule };
  }
  const next = current.soul + (current.soul ? current.soul.endsWith("\n\n") ? "" : current.soul.endsWith("\n") ? "\n" : "\n\n" : "") + "- " + rule;
  if (!soulInput.safeParse(next).success) throw new HttpError(409, "SOUL.md 空间不足，请在编辑器中整理后重试。");
  await saveBotSoul(tx, who, bot, current, next, "bot.soul_appended");
  return { text: "已保存到 SOUL.md。", rule };
}

const memoryScope = (actorId: string, botId: string) =>
  and(eq(userBotMemories.userId, actorId), eq(userBotMemories.botId, botId), eq(userBotMemories.deleted, false));

export async function botMemories(scope: BotScope, database: typeof db | Transaction = db) {
  if (scope.role !== "private" || !scope.botId) return [];
  const rows = await database.select({ text: userBotMemories.text }).from(userBotMemories)
    .where(memoryScope(scope.actorId, scope.botId)).orderBy(desc(userBotMemories.updatedAt)).limit(memoryLimit);
  return rows.map(row => row.text).filter(text => !sensitiveBotContent(text));
}

export async function writeBotMemory(tx: Transaction, who: { actorId: string; threadId: string; botId: string },
  input: { action: "remember" | "replace" | "forget"; text: string; previous?: string }) {
  const { actorId, threadId, botId } = who;
  const scope = await resolveBotScope(actorId, threadId, botId, tx);
  if (scope.role !== "private") throw new HttpError(403, "长期记忆只在这个 Bot 的私聊中使用。");
  if (sensitiveBotContent(input.text) || (input.previous && sensitiveBotContent(input.previous))) {
    throw new HttpError(400, "MEMORY.md 未保存，请移除敏感信息。");
  }
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"botbot memory:" + actorId + ":" + botId}, 0))`);
  const rows = await tx.select({ id: userBotMemories.id, text: userBotMemories.text }).from(userBotMemories).where(memoryScope(actorId, botId));
  const duplicate = rows.find(row => documentKey(row.text) === documentKey(input.text));
  const previous = input.previous && rows.find(row => documentKey(row.text) === documentKey(input.previous!));
  const target = input.action === "forget" ? duplicate : input.action === "replace" ? previous : undefined;
  if (input.action !== "remember" && !target) return { text: "MEMORY.md 中没有对应的记忆条目。" };
  if (target) {
    const remove = input.action === "forget" || Boolean(duplicate && duplicate.id !== target.id);
    await tx.update(userBotMemories).set(remove ? { deleted: true, updatedAt: new Date() }
      : { text: input.text, sourceId: threadId, updatedAt: new Date() }).where(eq(userBotMemories.id, target.id));
    return { text: input.action === "forget" ? "已从 MEMORY.md 删除这条记忆。" : "已更新 MEMORY.md。" };
  }
  if (duplicate) return { text: "MEMORY.md 已包含这条记忆。" };
  if (rows.length >= memoryLimit) return { text: "MEMORY.md 已满。可以替换过时的条目。" };
  await tx.insert(userBotMemories).values({ userId: actorId, botId, sourceId: threadId, text: input.text });
  return { text: "已保存到 MEMORY.md。" };
}

export function memoryText(scope: Pick<BotScope, "role" | "channelName">, records: Awaited<ReturnType<typeof botWorkRecord>>, timeZone = "UTC",
  memories: string[] = []) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en", {
      timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit",
    });
  } catch (error) {
    if (error instanceof RangeError) throw new HttpError(400, "时区无效。");
    throw error;
  }
  const label = scope.role === "owner" ? "频道创建者发起的文件" : scope.role === "member" ? "频道成员发起的文件" : "本次私聊生成的文件";
  const entries = records.map(record => {
    const { year, month, day } = Object.fromEntries(formatter.formatToParts(record.date).map(part => [part.type, part.value]));
    return `- ${year}-${month}-${day} · ${plain(record.title)} · 第 ${record.version} 版`;
  });
  return [memories.length ? "## 长期记忆\n\n" + memories.map(text => "- " + plain(text)).join("\n") : "",
    label + (scope.channelName ? " · " + plain(scope.channelName) : ""), entries.join("\n") || "当前场景还没有交付记录。"].filter(Boolean).join("\n\n");
}
