import { and, asc, eq, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { ModelMessage } from "ai";
import { db } from "../db";
import { botSkills, botVersions, messages, skillVersions, tasks } from "../db/schema";
import { requireTaskAccess, type RunningTask } from "./state";
import { revisionBase } from "../services/artifacts";
import { readMemories } from "../services/memories";
import { compactHistory, tokens } from "./summary";

export async function buildContext(task: RunningTask, contextWindow: number, outputTokens: number, toolTokens: number) {
  const thread = await requireTaskAccess(task);
  const source = await db.query.messages.findFirst({ where: eq(messages.id, task.messageId) });
  if (!source) throw new Error("Missing trigger");
  const earlierRequest = alias(messages, "earlier_request");
  const [version, skills, history, memories, review] = await Promise.all([
    task.botVersionId ? db.query.botVersions.findFirst({ where: eq(botVersions.id, task.botVersionId) }) : undefined,
    task.botVersionId ? db.select({ id: skillVersions.id, name: skillVersions.name, version: skillVersions.version,
      text: skillVersions.instructions }).from(botSkills).innerJoin(skillVersions, eq(botSkills.skillId, skillVersions.id))
      .where(eq(botSkills.botVersionId, task.botVersionId)).orderBy(asc(skillVersions.name), asc(skillVersions.version)) : [],
    db.select({ id: messages.id, seq: messages.seq, role: messages.role, body: messages.body }).from(messages)
      .leftJoin(tasks, eq(tasks.id, messages.replyTaskId)).leftJoin(earlierRequest, eq(earlierRequest.id, tasks.messageId))
      .where(and(eq(messages.threadId, task.threadId), or(lt(messages.seq, source.seq), and(eq(messages.role, "assistant"),
        task.retryOf ? lt(earlierRequest.seq, source.seq) : undefined))))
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
  transcript.push({ role: "user", content: source.body + (material ?? "") });
  const system = summary ? base + "\n\n" + "当前会话已保存的历史摘要：\n" + JSON.stringify(summary) : base;
  return { source, system, transcript, skills: skills.map(({ id, name, version }) => ({ id, name, version })) };
}
