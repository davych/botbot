import { and, asc, eq, lte, or } from "drizzle-orm";
import type { ModelMessage } from "ai";
import { db } from "../db";
import { botSkills, botVersions, messages, skillVersions } from "../db/schema";
import type { RunningTask } from "./state";

export async function buildContext(task: RunningTask) {
  const source = await db.query.messages.findFirst({ where: eq(messages.id, task.messageId) });
  if (!source) throw new Error("Missing trigger");
  const [version, skills, history] = await Promise.all([
    task.botVersionId ? db.query.botVersions.findFirst({ where: eq(botVersions.id, task.botVersionId) }) : undefined,
    task.botVersionId ? db.select({ text: skillVersions.instructions }).from(botSkills)
      .innerJoin(skillVersions, eq(botSkills.skillId, skillVersions.id)).where(eq(botSkills.botVersionId, task.botVersionId)) : [],
    db.select({ role: messages.role, body: messages.body }).from(messages)
      .where(and(eq(messages.threadId, task.threadId), or(lte(messages.seq, source.seq), eq(messages.role, "assistant"))))
      .orderBy(asc(messages.seq)),
  ]);
  const transcript: ModelMessage[] = history.map(row => ({ role: row.role, content: row.body }));
  if (history.at(-1)?.body !== source.body || history.at(-1)?.role !== "user") {
    transcript.push({ role: "user", content: source.body });
  }
  const system = [version?.description ?? "以清晰的中文协作。", version?.soul, ...skills.map(row => row.text)]
    .filter(Boolean).join("\n\n");
  return { source, system, transcript };
}
