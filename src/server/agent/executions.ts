import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db, type Transaction } from "../db";
import { artifactVersions, bots, collaborationRevisions, collaborations, messages, modelProfiles, modelVersions, providerConnections,
  providerVersions, slideDrafts, taskEvents, taskMcp, tasks, toolApprovals, toolCalls, usageRecords } from "../db/schema";
import { HttpError, requireThread } from "../dal";
import { webQueue } from "../queue";
import { channelEvent } from "../services/channel-events";
import { applyTaskEvent, initialProgress, type Execution, type TokenUsage } from "@/shared/contracts/activity";
import { artifactTools } from "@/shared/contracts/artifacts";
import { lockThread, nextTask, openStates, requireTaskAccess } from "./state";
import { idleBranch, moveBranch } from "../services/message-branches";

const retryable = ["cancelled", "failed", "needs_attention"] as const;
function startedWrites(tx: Transaction, taskIds: string[]) {
  return tx.selectDistinct({ taskId: toolCalls.taskId }).from(toolCalls)
    .innerJoin(toolApprovals, eq(toolApprovals.callId, toolCalls.id))
    .where(and(inArray(toolCalls.taskId, taskIds), eq(toolApprovals.state, "approved"), inArray(toolCalls.state, ["started", "succeeded"])));
}

export async function retryExecution(actorId: string, id: string, regenerate = false, requestDelivery = false) {
  const source = await db.query.tasks.findFirst({ where: and(eq(tasks.id, id), eq(tasks.actorId, actorId)) });
  if (!source) throw new HttpError(404, "找不到可重试的任务。");
  const boss = await webQueue();
  return db.transaction(async tx => {
    await lockThread(tx, source.threadId);
    const thread = await requireThread(actorId, source.threadId, tx);
    if (thread.archivedAt) throw new HttpError(409, "请先恢复这个线程。");
    const previous = await tx.query.tasks.findFirst({ where: eq(tasks.retryOf, id) });
    if (previous) return { id: previous.id, state: previous.state };
    const [current] = await tx.select().from(tasks).where(eq(tasks.id, id));
    const deliveryOnly = !regenerate && current.deliveryStatus === "failed";
    if (requestDelivery && !deliveryOnly) throw new HttpError(409, "这个文件目前不能重试保存。");
    if (current.collaborationRevisionId) {
      if (!deliveryOnly) throw new HttpError(409, "请在协作任务中重新指派这一步。");
      const [revision] = await tx.select({ id: collaborationRevisions.id }).from(collaborationRevisions)
        .innerJoin(collaborations, and(eq(collaborationRevisions.collaborationId, collaborations.id),
          eq(collaborationRevisions.version, collaborations.version)))
        .where(eq(collaborationRevisions.id, current.collaborationRevisionId));
      if (!revision) throw new HttpError(409, "协作任务已有新版本。");
    }
    if (regenerate ? current.state !== "succeeded" : !retryable.some(state => state === current.state)) {
      throw new HttpError(409, "此任务无法重新运行。");
    }
    if (!deliveryOnly && (await startedWrites(tx, [id])).length) throw new HttpError(409, "该任务已发起远程写操作，请先在远程系统核对结果。");
    await requireTaskAccess(current, tx);
    let regenerateParent: string | null | undefined;
    if (regenerate) {
      await idleBranch(tx, source.threadId);
      const reply = await tx.query.messages.findFirst({ where: eq(messages.replyTaskId, id) });
      const delivered = await tx.query.artifactVersions.findFirst({ columns: { id: true }, where: eq(artifactVersions.taskId, id) });
      if (!reply || delivered) throw new HttpError(409, "只有已完成的文本回复可以重新生成。");
      regenerateParent = reply.parentId;
      await moveBranch(tx, thread.id, thread.headMessageId, true);
    }
    const queued = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.threadId, source.threadId), inArray(tasks.state, openStates))).limit(20);
    if (queued.length === 20) throw new HttpError(429, "会话排队任务已满，请等待已有任务完成。");
    const { threadId, messageId, botId, botVersionId, modelVersionId, providerVersionId, modelName, providerName,
      options, storageVersionId, collaborationRevisionId, collaborationOrder, collaborationRole } = current;
    const deliverySourceId = deliveryOnly ? options.deliverySourceId ?? id : undefined;
    const [task] = await tx.insert(tasks).values({ threadId, messageId, actorId, botId, botVersionId, modelVersionId,
      providerVersionId, modelName, providerName, options: { ...options,
        regenerateParent: regenerate ? regenerateParent : options.regenerateParent, deliverySourceId },
      storageVersionId: deliveryOnly ? null : storageVersionId, retryOf: id,
      collaborationRevisionId, collaborationOrder, collaborationRole }).returning({ id: tasks.id, state: tasks.state });
    if (deliverySourceId) {
      const prior = await tx.query.toolCalls.findFirst({ where: and(eq(toolCalls.taskId, deliverySourceId),
        inArray(toolCalls.name, Object.keys(artifactTools))) });
      if (prior) {
        const { modelId, name, args } = prior;
        await tx.insert(toolCalls).values({ taskId: task.id, step: 0, position: 0, modelId, name, args });
      } else {
        const slide = await tx.query.slideDrafts.findFirst({ where: and(eq(slideDrafts.taskId, deliverySourceId),
          sql`${slideDrafts.spec} is not null and ${slideDrafts.screenshotHash} is not null`) });
        if (!slide) throw new HttpError(409, "找不到可以保存的文件内容。");
      }
    } else {
      const connections = await tx.select({ versionId: taskMcp.versionId }).from(taskMcp).where(eq(taskMcp.taskId, id));
      if (connections.length) await tx.insert(taskMcp).values(connections.map(row => ({ ...row, taskId: task.id })));
    }
    await channelEvent(tx, threadId, { kind: "task", id: task.id, state: task.state });
    await nextTask(boss, tx, threadId);
    return task;
  });
}

export async function conversationExecutions(tx: Transaction, actorId: string, threadId: string, history: typeof messages.$inferSelect[]) {
  const sources = history.filter(row => row.role === "user").map(row => row.id);
  const replies = new Map(history.flatMap(row => row.replyTaskId ? [[row.replyTaskId, row.id]] : []));
  const rows = await tx.select({ id: tasks.id, messageId: tasks.messageId, actorId: tasks.actorId, botId: tasks.botId, botName: bots.name,
    retryOf: tasks.retryOf, detail: tasks.detail, state: tasks.state,
    collaborationRevisionId: tasks.collaborationRevisionId, collaborationRole: tasks.collaborationRole,
    deliveryStatus: tasks.deliveryStatus,
    deliveryRetry: sql<boolean>`${tasks.options} ? 'deliverySourceId'`,
    remoteOutcomeUnknown: sql<boolean>`exists (
      select 1 from ${toolCalls} join ${toolApprovals} on ${toolApprovals.callId} = ${toolCalls.id}
      where ${toolCalls.taskId} = ${tasks.id} and ${toolCalls.state} = 'started' and ${toolApprovals.state} = 'approved'
    )`,
    regenerated: sql<boolean>`${tasks.options} ? 'regenerateParent'`,
    modelName: sql<string | null>`coalesce(${tasks.modelName}, ${modelProfiles.name})`, modelId: modelVersions.modelId,
    providerName: sql<string | null>`coalesce(${tasks.providerName}, ${providerConnections.name})`,
    modelVersion: modelVersions.version, providerVersion: providerVersions.version,
    used: sql<boolean>`exists (select 1 from ${usageRecords} where ${usageRecords.taskId} = ${tasks.id})`,
  }).from(tasks).leftJoin(bots, eq(tasks.botId, bots.id)).leftJoin(modelVersions, eq(tasks.modelVersionId, modelVersions.id))
    .leftJoin(modelProfiles, eq(modelVersions.profileId, modelProfiles.id)).leftJoin(providerVersions, eq(tasks.providerVersionId, providerVersions.id))
    .leftJoin(providerConnections, eq(providerVersions.providerId, providerConnections.id)).where(and(eq(tasks.threadId, threadId), or(
    inArray(tasks.messageId, sources), inArray(tasks.id, [...replies.keys()]), inArray(tasks.state, openStates),
  ))).orderBy(asc(tasks.createdAt), asc(tasks.id));
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const usage = new Map<string, TokenUsage>();
  const measured = await tx.select({ taskId: usageRecords.taskId, inputTokens: usageRecords.inputTokens, outputTokens: usageRecords.outputTokens,
    inputSource: usageRecords.inputSource, outputSource: usageRecords.outputSource }).from(usageRecords).where(inArray(usageRecords.taskId, ids));
  for (const row of measured) {
    const amount = usage.get(row.taskId) ?? {
      input: { reported: null, estimated: null, missing: 0 }, output: { reported: null, estimated: null, missing: 0 },
    };
    for (const [target, count, source] of [[amount.input, row.inputTokens, row.inputSource],
      [amount.output, row.outputTokens, row.outputSource]] as const) {
      if (source === "reported") target.reported = (target.reported ?? 0) + count;
      else if (source === "estimated") target.estimated = (target.estimated ?? 0) + count;
      else target.missing++;
    }
    usage.set(row.taskId, amount);
  }
  const writes = new Set((await startedWrites(tx, ids)).map(row => row.taskId));
  const delivered = new Set((await tx.select({ id: artifactVersions.taskId }).from(artifactVersions)
    .where(inArray(artifactVersions.taskId, ids))).map(row => row.id));
  const retried = new Set(rows.map(row => row.retryOf).filter(Boolean));
  const executions = new Map<string, Execution>(rows.map(({ state, deliveryStatus, modelName, modelId, modelVersion, providerName, providerVersion, used, ...row }) => [row.id, {
    ...row, replyId: replies.get(row.id), progress: { ...initialProgress(state), delivery: deliveryStatus ?? undefined },
    usage: usage.get(row.id),
    model: modelName && modelId && providerName && modelVersion && providerVersion
      ? { name: modelName, modelId, provider: providerName, modelVersion, providerVersion, used } : undefined,
    canRetryDelivery: row.actorId === actorId && deliveryStatus === "failed" && !retried.has(row.id),
    canRetry: deliveryStatus !== "failed" && !row.collaborationRevisionId && row.actorId === actorId && !writes.has(row.id)
      && !retried.has(row.id) && retryable.some(value => state === value),
    canRegenerate: !row.collaborationRevisionId && row.actorId === actorId && state === "succeeded" && replies.has(row.id)
      && !writes.has(row.id) && !delivered.has(row.id) && !retried.has(row.id),
  } satisfies Execution]));
  const events = await tx.select({ taskId: taskEvents.taskId, event: taskEvents.event, seq: taskEvents.seq }).from(taskEvents)
    .where(and(inArray(taskEvents.taskId, ids), sql`(
      ${taskEvents.event}->>'type' not in ('TOOL_CALL_ARGS', 'TEXT_MESSAGE_CONTENT')
      or (${taskEvents.event}->>'type' = 'TEXT_MESSAGE_CONTENT' and ${inArray(taskEvents.taskId, rows.filter(row => row.state !== "succeeded").map(row => row.id))})
    )`)).orderBy(asc(taskEvents.seq));
  for (const { taskId, seq, event } of events) {
    const execution = executions.get(taskId)!;
    execution.progress = applyTaskEvent(execution.progress, seq, event);
  }
  const toolStates = await tx.select({ id: toolCalls.id, taskId: toolCalls.taskId, state: toolCalls.state, decision: {
    id: toolApprovals.id, state: toolApprovals.state, expiresAt: toolApprovals.expiresAt,
  } }).from(toolCalls)
    .leftJoin(toolApprovals, eq(toolApprovals.callId, toolCalls.id))
    .where(and(inArray(toolCalls.taskId, ids), inArray(toolCalls.state, ["succeeded", "denied", "failed", "waiting_approval", "started"])));
  for (const { id, taskId, state, decision } of toolStates) {
    // Older events carry less status information than the versioned call row.
    const tool = executions.get(taskId)?.progress.tools.find(tool => tool.id === id);
    if (tool && state !== "pending") {
      tool.state = state;
      if (decision) {
        tool.approval = true;
        if (executions.get(taskId)?.actorId === actorId) tool.decision = { ...decision, expiresAt: decision.expiresAt.toISOString() };
      }
    }
  }
  for (const { id, state, deliveryStatus } of rows) {
    const execution = executions.get(id)!;
    execution.progress.state = state;
    execution.progress.delivery = deliveryStatus ?? undefined;
    if (state === "succeeded") execution.progress.text = undefined;
  }
  return [...executions.values()];
}
