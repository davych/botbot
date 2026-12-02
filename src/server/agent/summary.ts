import { Buffer } from "node:buffer";
import { and, desc, eq, lte } from "drizzle-orm";
import { db } from "../db";
import { artifacts, threadContexts, type ThreadSummary } from "../db/schema";
import { checkRun, type RunningTask } from "./state";

export type ContextRow = { id: string; seq: number; role: "user" | "assistant"; body: string };
export const tokens = (value: unknown) => Math.ceil(Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value)) / 2.8);

function distinct(items: string[], cap: number) {
  return [...new Set(items.filter(Boolean))].slice(-cap);
}
export function summarize(rows: ContextRow[], earlier?: ThreadSummary, currentArtifacts: string[] = []): ThreadSummary {
  const userLines = rows.filter(row => row.role === "user").flatMap(row => row.body.split(/[\n。！？!?]/)).map(line => line.trim()).filter(Boolean);
  const assistantLines = rows.filter(row => row.role === "assistant").flatMap(row => row.body.split(/[\n。！？!?]/)).map(line => line.trim()).filter(Boolean);
  const summary: ThreadSummary = {
    goals: distinct([...(earlier?.goals ?? []), ...userLines.map(line => line.slice(0, 140))], 8),
    constraints: distinct([...(earlier?.constraints ?? []), ...userLines.filter(line =>
      /必须|保持|要求|限制|不要|只用|务必|不得|至多|至少|must|require|only|avoid|at least|no more/i.test(line)).map(line => line.slice(0, 180))], 16),
    completed: distinct([...(earlier?.completed ?? []), ...assistantLines.filter(line =>
      /已|完成|confirmed|decided|done/i.test(line)).map(line => line.slice(0, 140))], 8),
    pending: distinct([...(earlier?.pending ?? []), ...userLines.filter(line =>
      /待办|后续|下一步|稍后|待确认|todo|next|pending/i.test(line)).map(line => line.slice(0, 150))], 12),
    numbers: distinct([...(earlier?.numbers ?? []), ...userLines.flatMap(line => line.match(/[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?/g) ?? [])], 40),
    artifacts: distinct([...(earlier?.artifacts ?? []), ...currentArtifacts], 12),
  };
  return summary;
}

export async function compactHistory(task: RunningTask, rows: ContextRow[], budget: number) {
  if (rows.reduce((sum, row) => sum + tokens(row.body) + 12, 0) < budget) return { recent: rows, summary: undefined };
  let recentCost = 0;
  let cut = rows.length;
  const recentBudget = Math.max(500, budget * .55);
  while (cut > 0) {
    const row = rows[cut - 1];
    const cost = tokens(row.body) + 12;
    if (cut < rows.length && recentCost + cost > recentBudget) break;
    recentCost += cost;
    cut--;
  }
  const previous = rows.slice(0, cut);
  const last = previous.at(-1);
  if (!last) return { recent: rows, summary: undefined };
  const snapshot = await db.transaction(async tx => {
    await checkRun(tx, task);
    const prior = await tx.query.threadContexts.findFirst({
      where: and(eq(threadContexts.threadId, task.threadId), lte(threadContexts.throughSeq, last.seq)),
      orderBy: desc(threadContexts.throughSeq),
    });
    if (prior?.throughSeq === last.seq) return prior;
    const currentArtifacts = (await tx.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.threadId, task.threadId))
      .orderBy(desc(artifacts.createdAt)).limit(12)).map(row => row.id);
    const uncovered = previous.filter(row => row.seq > (prior?.throughSeq ?? 0));
    const latest = await tx.query.threadContexts.findFirst({ where: eq(threadContexts.threadId, task.threadId), orderBy: desc(threadContexts.version) });
    const [version] = await tx.insert(threadContexts).values({
      threadId: task.threadId, version: (latest?.version ?? 0) + 1, throughSeq: last.seq,
      sourceIds: uncovered.map(row => row.id), summary: summarize(uncovered, prior?.summary, currentArtifacts),
    }).returning();
    return version;
  });
  return { recent: rows.slice(cut), summary: snapshot.summary };
}
