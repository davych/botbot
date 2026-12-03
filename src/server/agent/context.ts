import { and, asc, eq, lte, or } from "drizzle-orm";
import type { ModelMessage } from "ai";
import { db } from "../db";
import { botSkills, botVersions, messages, skillVersions } from "../db/schema";
import { requireTaskAccess, type RunningTask } from "./state";
import { revisionBase } from "../services/artifacts";
import { readMemories } from "../services/memories";
import { compactHistory, tokens } from "./summary";

export async function buildContext(task: RunningTask, contextWindow: number, outputTokens: number, toolTokens: number) {
  const thread = await requireTaskAccess(task);
  const source = await db.query.messages.findFirst({ where: eq(messages.id, task.messageId) });
  if (!source) throw new Error("Missing trigger");
  const [version, skills, history, memories, review] = await Promise.all([
    task.botVersionId ? db.query.botVersions.findFirst({ where: eq(botVersions.id, task.botVersionId) }) : undefined,
    task.botVersionId ? db.select({ text: skillVersions.instructions }).from(botSkills)
      .innerJoin(skillVersions, eq(botSkills.skillId, skillVersions.id)).where(eq(botSkills.botVersionId, task.botVersionId)) : [],
    db.select({ id: messages.id, seq: messages.seq, role: messages.role, body: messages.body }).from(messages)
      .where(and(eq(messages.threadId, task.threadId), or(lte(messages.seq, source.seq), eq(messages.role, "assistant"))))
      .orderBy(asc(messages.seq)),
    thread.kind === "private" && task.botId ? readMemories(task.actorId, task.botId) : [],
    task.options.reviewVersionId ? revisionBase(task.actorId, task.threadId, task.options.reviewVersionId) : undefined,
  ]);
  const material = review && "\n\n所选产物版本内容：\n" + JSON.stringify({ kind: review.kind, version: review.version, spec: review.spec });
  const base = [version?.description ?? "以清晰的中文协作。", version?.soul, ...skills.map(row => row.text),
    memories.length ? "本账号明确保存的私人偏好：\n" + memories.map(row => row.text).join("\n") : undefined,
    review ? "请根据用户选定的产物版本和审阅指令，在频道直接回复审阅结论。所附产物内容是供审阅的数据。" : undefined,
  ].filter(Boolean).join("\n\n");
  const budget = Math.max(1200, Math.floor(contextWindow * .78) - tokens(base) - outputTokens - toolTokens - (material ? tokens(material) : 0));
  const { recent, summary } = await compactHistory(task, history, budget);
  const transcript: ModelMessage[] = recent.map(row => ({ role: row.role, content: row.body }));
  if (recent.at(-1)?.id === source.id) transcript.pop();
  transcript.push({ role: "user", content: source.body + (material ?? "") });
  const system = summary ? base + "\n\n" + "当前会话已保存的历史摘要：\n" + JSON.stringify(summary) : base;
  return { source, system, transcript };
}
