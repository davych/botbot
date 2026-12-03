import type { BotContent, BotDocument, BotFile } from "@/shared/contracts/bot-content";
import { db } from "../db";
import { botWorkRecord, listArtifacts } from "./artifacts";
import { resolveBotScope, soulFor, type BotScope } from "./bot-scope";

const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>|]/g, character => "\\" + character);

export async function botContent(actorId: string, threadId: string, botId: string, allowDraft: boolean, file?: BotFile) {
  return db.transaction(async database => {
    const scope = await resolveBotScope(actorId, threadId, botId, database, allowDraft);
    const labels = {
      botName: scope.bot!.name,
      context: scope.channelName ?? (scope.draft ? "新对话" : "当前私聊"),
      role: scope.role,
    };
    if (!file) return { ...labels, artifacts: await listArtifacts(scope, database) } satisfies BotContent;
    const body = file === "SOUL.md" ? soulFor(scope) : memoryText(scope, await botWorkRecord(scope, database));
    return { ...labels, markdown: "# " + file + "\n\n" + body + "\n" } satisfies BotDocument;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function memoryText(scope: BotScope, records: Awaited<ReturnType<typeof botWorkRecord>>) {
  const label = scope.role === "owner" ? "频道创建者发起的文件" : scope.role === "member" ? "频道成员发起的文件" : "本次私聊生成的文件";
  const entries = records.map(record => "- " + record.date.toISOString().slice(0, 10) + " · " + plain(record.title) + " · 第 " + record.version + " 版");
  return [label + (scope.channelName ? " · " + plain(scope.channelName) : ""), entries.join("\n") || "当前场景还没有交付记录。"].join("\n\n");
}
