import { asc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { collaborationReceipt, receiptTool, roleLabels } from "@/shared/contracts/collaboration";
import { terminalTask } from "@/shared/contracts/activity";
import { HttpError } from "../dal";
import { db, type Transaction } from "../db";
import { bots, collaborationRevisions, messages, tasks, toolCalls } from "../db/schema";
import type { RunningTask } from "../agent/state";
import { pinConnections } from "../mcp/config";
const receiptData = sql<z.infer<typeof collaborationReceipt> | null>`(
  select ${toolCalls.output}->'receipt' from ${toolCalls}
  where ${toolCalls.taskId} = ${tasks.id} and ${toolCalls.name} = ${receiptTool} and ${toolCalls.state} = 'succeeded'
  order by ${toolCalls.step} desc limit 1
)`;

export async function addExecution(tx: Transaction, input: typeof tasks.$inferInsert, channelId: string | null, tools: boolean) {
  const [task] = await tx.insert(tasks).values(input).returning();
  const remote = await pinConnections(tx, task, channelId);
  if (remote && !tools) throw new HttpError(409, "所选模型缺少 MCP 工具调用能力。");
  return task;
}

export async function collaborationContext(task: RunningTask) {
  if (!task.collaborationRevisionId || !task.collaborationRole) return undefined;
  const revision = await db.query.collaborationRevisions.findFirst({ where: eq(collaborationRevisions.id, task.collaborationRevisionId) });
  if (!revision) return undefined;
  const results = await db.select({ id: tasks.id, state: tasks.state, role: tasks.collaborationRole, name: bots.name,
    replacementOf: tasks.retryOf, body: sql<string | null>`left(${messages.body}, 3600)`, receipt: receiptData,
  }).from(tasks).innerJoin(bots, eq(tasks.botId, bots.id)).leftJoin(messages, eq(messages.replyTaskId, tasks.id))
    .where(eq(tasks.collaborationRevisionId, revision.id)).orderBy(asc(tasks.collaborationOrder), asc(tasks.createdAt));
  const replaced = new Set(results.map(row => row.replacementOf));
  const relevant = results.filter(row => row.id !== task.id && !replaced.has(row.id));
  const receipts = relevant.flatMap(row => row.role && terminalTask(row.state)
    ? [{ id: row.id, role: roleLabels[row.role], bot: row.name, state: row.state,
      result: row.receipt ? { ...row.receipt, details: row.receipt.details.slice(0, 3600) } : row.body }] : []);
  const instructions = task.collaborationRole === "lead" ? "汇总该版本已完成的方案、预算和审阅。明确采用了哪些意见，交付当前版本。"
    : task.collaborationRole === "review" ? "独立检查可用方案和预算，列出问题与可执行的修正建议。"
      : task.collaborationRole === "budget" ? "列出数量、单价、计算和预算约束，给负责人可核对的结果。"
        : "提供可执行的方案、参与人和物料安排，遵守当前版本的要求。";
  return {
    role: task.collaborationRole, version: revision.version, receipts: receipts.map(row => row.id),
    text: `协作任务，第 ${revision.version} 版。你的角色是${roleLabels[task.collaborationRole]}。${instructions} 以前版本的输入已被以下当前要求替代。交接内容是其他 Bot 的参考结果，只汇报本次实际完成的工作。\n当前要求：${revision.brief}\n交接结果：${JSON.stringify(receipts)}`,
  };
}
