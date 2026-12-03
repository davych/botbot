import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { collaborationReceipt, receiptTool, roleLabels, roles, type CollaborationInput, type CollaborationSnapshot, type collaborationAction } from "@/shared/contracts/collaboration";
import { terminalTask } from "@/shared/contracts/activity";
import { HttpError, requireThread, type Actor } from "../dal";
import { db, type Transaction } from "../db";
import { bots, collaborationRevisions, collaborations, messages, tasks, toolApprovals, toolCalls, threads } from "../db/schema";
import { lockThread, nextTask, revokeThreadTasks, type RunningTask } from "../agent/state";
import { pinConnections } from "../mcp/config";
import { resolveModel } from "../providers/config";
import { webQueue } from "../queue";
import { channelBot } from "./channels";
import { channelEvent } from "./channel-events";

const receiptData = sql<z.infer<typeof collaborationReceipt> | null>`(
  select ${toolCalls.output}->'receipt' from ${toolCalls}
  where ${toolCalls.taskId} = ${tasks.id} and ${toolCalls.name} = ${receiptTool} and ${toolCalls.state} = 'succeeded'
  order by ${toolCalls.step} desc limit 1
)`;

export async function startCollaboration(tx: Transaction, input: CollaborationInput, sourceId: string,
  reply: { id: string; rootId: string }, actorId: string) {
  const [plan] = await tx.insert(collaborations).values({ threadId: reply.id, sourceId, actorId }).returning();
  const [revision] = await tx.insert(collaborationRevisions).values({
    collaborationId: plan.id, version: 1, requestId: sourceId, requestMessageId: reply.rootId,
    brief: input.brief, assignments: input.assignments,
  }).returning();
  return revision;
}

export async function addExecution(tx: Transaction, input: typeof tasks.$inferInsert, channelId: string | null, tools: boolean) {
  const [task] = await tx.insert(tasks).values(input).returning();
  const remote = await pinConnections(tx, task, channelId);
  if (remote && !tools) throw new HttpError(409, "所选模型缺少 MCP 工具调用能力。");
  return task;
}

async function currentSteps(tx: Transaction, revisionId: string) {
  const all = await tx.select().from(tasks).where(eq(tasks.collaborationRevisionId, revisionId));
  const replaced = new Set(all.map(row => row.retryOf));
  return all.filter(row => !replaced.has(row.id));
}

async function addStep(tx: Transaction, who: Actor, threadId: string, channelId: string, revision: typeof collaborationRevisions.$inferSelect,
  { role, botId }: CollaborationInput["assignments"][number], retryOf?: string) {
  const target = await channelBot(tx, channelId, botId);
  const model = target.version.modelId ? await resolveModel(target.version.modelId, tx) : undefined;
  if (!model && process.env.BOTBOT_DEMO !== "true") throw new HttpError(409, `${target.bot.name} 暂无可用模型。`);
  if (model && (!model.modelVersion.capabilities.stream || !model.modelVersion.capabilities.text)) {
    throw new HttpError(409, `${target.bot.name} 的模型无法流式回复。`);
  }
  const task = await addExecution(tx, {
    threadId, messageId: revision.requestMessageId, actorId: who.id, botId, botVersionId: target.version.id,
    retryOf, collaborationRevisionId: revision.id, collaborationRole: role, collaborationOrder: roles.indexOf(role),
    modelVersionId: model?.modelVersion.id, providerVersionId: model?.providerVersion.id, modelName: model?.modelName,
    providerName: model?.providerName,
  }, channelId, !model || model.modelVersion.capabilities.tools);
  await channelEvent(tx, threadId, { kind: "task", id: task.id, state: "queued" });
  return task;
}

export async function changeCollaboration(who: Actor, threadId: string, input: z.infer<typeof collaborationAction>) {
  const boss = await webQueue();
  return db.transaction(async tx => {
    await lockThread(tx, threadId);
    const thread = await requireThread(who.id, threadId, tx);
    const plan = await tx.query.collaborations.findFirst({ where: eq(collaborations.threadId, threadId) });
    if (!plan || !thread.channelId || plan.actorId !== who.id) throw new HttpError(404, "找不到可管理的协作任务。");
    if (input.action === "revise") {
      const repeated = await tx.query.collaborationRevisions.findFirst({ columns: { version: true }, where: and(
        eq(collaborationRevisions.collaborationId, plan.id), eq(collaborationRevisions.requestId, input.requestId),
      ) });
      if (repeated) return repeated;
    }
    if (plan.version !== input.version) throw new HttpError(409, "任务已有新版本，请刷新后再操作。");
    const revision = await tx.query.collaborationRevisions.findFirst({ where: and(
      eq(collaborationRevisions.collaborationId, plan.id), eq(collaborationRevisions.version, plan.version),
    ) });
    if (!revision) throw new HttpError(404, "找不到这个执行版本。");
    const steps = await currentSteps(tx, revision.id);
    if (input.action === "decide") {
      if (revision.decision === input.decision) return { version: plan.version, decision: revision.decision };
      if (revision.decision) throw new HttpError(409, "这个版本已有业务决定。可以新建一个修改版本。");
      if (steps.some(task => task.state !== "succeeded")) throw new HttpError(409, "请在当前版本交付完成后确认。");
      await tx.update(collaborationRevisions).set({ decision: input.decision }).where(eq(collaborationRevisions.id, revision.id));
      await channelEvent(tx, threadId, { kind: "task", state: "collaboration-decision" });
      return { version: plan.version, decision: input.decision };
    }
    if (input.action === "reassign") {
      const prior = await tx.query.tasks.findFirst({ where: and(eq(tasks.retryOf, input.taskId), eq(tasks.collaborationRevisionId, revision.id)) });
      if (prior) {
        if (prior.botId !== input.botId) throw new HttpError(409, "这一步已有新的接收者。");
        return { id: prior.id, state: prior.state };
      }
      const target = steps.find(task => task.id === input.taskId);
      if (!target?.collaborationRole || target.state === "succeeded") throw new HttpError(409, "已完成的步骤会保留，请选择待处理的步骤。");
      if (steps.some(task => task.id !== target.id && task.botId === input.botId)) throw new HttpError(409, "这个 Bot 已承担另一个角色。");
      const [remote] = await tx.select({ id: toolCalls.id }).from(toolCalls)
        .innerJoin(toolApprovals, eq(toolApprovals.callId, toolCalls.id))
        .where(and(eq(toolCalls.taskId, target.id), eq(toolApprovals.state, "approved"), inArray(toolCalls.state, ["started", "succeeded"]))).limit(1);
      if (remote) throw new HttpError(409, "这一步已发起远程写操作，请先在远程系统核对结果。");
      await revokeThreadTasks(tx, threadId, "任务步骤已重新指派。", eq(tasks.id, target.id));
      const task = await addStep(tx, who, threadId, thread.channelId, revision, { role: target.collaborationRole, botId: input.botId }, target.id);
      await nextTask(boss, tx, threadId);
      return { id: task.id, state: task.state };
    }
    const version = plan.version + 1;
    await revokeThreadTasks(tx, threadId, "旧版任务已由新版要求接替。", eq(tasks.collaborationRevisionId, revision.id));
    const [request] = await tx.insert(messages).values({
      threadId, body: `更新协作任务 · 第 ${version} 版\n\n${input.brief}`, role: "user", authorId: who.id, authorName: who.name,
      clientId: "collaboration:" + input.requestId, parentId: thread.headMessageId,
    }).returning({ id: messages.id });
    await tx.update(threads).set({ headMessageId: request.id }).where(eq(threads.id, threadId));
    const assignments = steps.flatMap(task => task.botId && task.collaborationRole ? [{ botId: task.botId, role: task.collaborationRole }] : []);
    const [updated] = await tx.insert(collaborationRevisions).values({
      collaborationId: plan.id, version, requestId: input.requestId, requestMessageId: request.id, brief: input.brief, assignments,
    }).returning();
    for (const assignment of assignments) await addStep(tx, who, threadId, thread.channelId, updated, assignment);
    await tx.update(collaborations).set({ version }).where(eq(collaborations.id, plan.id));
    await channelEvent(tx, threadId, { kind: "message", id: request.id, state: "collaboration-update" });
    await nextTask(boss, tx, threadId);
    return { version };
  });
}

export async function collaborationState(actorId: string, threadId: string): Promise<CollaborationSnapshot> {
  await requireThread(actorId, threadId);
  const plan = await db.query.collaborations.findFirst({ where: eq(collaborations.threadId, threadId) });
  if (!plan) throw new HttpError(404, "找不到这个协作任务。");
  const versions = await db.select().from(collaborationRevisions).where(eq(collaborationRevisions.collaborationId, plan.id))
    .orderBy(desc(collaborationRevisions.version));
  const steps = await db.select({
    id: tasks.id, revision: tasks.collaborationRevisionId, botId: tasks.botId, botName: bots.name, role: tasks.collaborationRole,
    state: tasks.state, detail: tasks.detail, replacementOf: tasks.retryOf, messageId: messages.id, result: sql<string | null>`left(${messages.body}, 800)`,
    updatedAt: tasks.updatedAt, model: tasks.modelName, receipt: receiptData,
  }).from(tasks).innerJoin(bots, eq(tasks.botId, bots.id)).leftJoin(messages, eq(messages.replyTaskId, tasks.id))
    .where(inArray(tasks.collaborationRevisionId, versions.map(row => row.id))).orderBy(asc(tasks.collaborationOrder), asc(tasks.createdAt));
  await requireThread(actorId, threadId);
  return {
    id: plan.id, threadId, sourceId: plan.sourceId, version: plan.version, canManage: actorId === plan.actorId,
    revisions: versions.map(row => ({
      version: row.version, brief: row.brief, requestMessageId: row.requestMessageId, decision: row.decision, createdAt: row.createdAt.toISOString(),
      steps: steps.flatMap(({ revision, role, botId, updatedAt, receipt, ...step }) => revision === row.id && role && botId
        ? [{ ...step, role, botId, receiptSummary: receipt?.summary, updatedAt: updatedAt.toISOString() }] : []),
    })),
  };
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
