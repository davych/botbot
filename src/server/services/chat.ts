import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { EventType } from "@ag-ui/core";
import { db } from "../db";
import { artifacts, artifactVersions, assets, botTools, channelEvents, messageAssets, messages, taskEvents, tasks } from "../db/schema";
import { type Actor, HttpError, requireThread } from "../dal";
import { webQueue } from "../queue";
import { finalStates, lockThread, nextTask, openStates } from "../agent/state";
import { privateBot } from "./bots";
import { channelBot, channelDirectory } from "./channels";
import { channelEvent } from "./channel-events";
import { resolveModel } from "../providers/config";
import { pinConnections } from "../mcp/config";
import { assetInfo, listArtifacts, referenceForThread, scopedAssets } from "./artifacts";
import { conversationExecutions } from "../agent/executions";
import { isImageAsset, type ChatAsset, type SendMessage } from "@/shared/contracts/chat";
import { publicToolEvent } from "@/shared/contracts/activity";

export async function submit(who: Actor, input: SendMessage, rollback?: () => never) {
  if (input.options?.artifact && process.env.BOTBOT_DEMO !== "true") {
    throw new HttpError(400, "请在消息中描述需要交付的内容。");
  }
  const boss = await webQueue();
  return db.transaction(async tx => {
    await lockThread(tx, input.threadId);
    const thread = await requireThread(who.id, input.threadId, tx);
    const [previous] = await tx.select().from(messages).where(and(
      eq(messages.authorId, who.id), eq(messages.threadId, input.threadId), eq(messages.clientId, input.clientId),
    ));
    if (previous) {
      const previousTasks = await tx.select().from(tasks).where(and(eq(tasks.messageId, previous.id), sql`${tasks.retryOf} is null`));
      return { message: previous, tasks: previousTasks };
    }
    const channelId = thread.channelId;
    const { baseVersionId, reviewVersionId, artifact, requirements, assetIds } = input.options ?? {};
    if (reviewVersionId && (!channelId || input.botIds?.length !== 1 || baseVersionId || artifact || requirements || assetIds?.length)) {
      throw new HttpError(400, "请选择一个频道 Bot 审阅指定的产物版本。");
    }
    const queued = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.threadId, input.threadId), inArray(tasks.state, openStates))).limit(20);
    if (reviewVersionId && queued.length) throw new HttpError(409, "请等待当前任务结束后再发送审阅。");
    if (queued.length === 20) throw new HttpError(429, "会话排队任务已满，请等待已有任务完成。");
    const referenceId = reviewVersionId ?? baseVersionId;
    const reference = referenceId ? await referenceForThread(tx, input.threadId, referenceId) : undefined;
    if (baseVersionId && !reference?.currentId) throw new HttpError(404, "找不到当前会话的基准版本。");
    if (reviewVersionId && !reference) throw new HttpError(404, "找不到当前频道的产物版本。");
    const selected = channelId ? await Promise.all([...new Set(input.botIds ?? [])].map(id => channelBot(tx, channelId, id)))
      : [thread.botId ? await privateBot(tx, who.id, thread.botId) : null];
    const choice = input.providerSelection;
    if (choice && !selected.length) throw new HttpError(400, "请先 @ 要使用该模型的 Bot。");
    const override = choice && await resolveModel(choice.modelProfileId, tx, choice.providerId);
    const materials = await scopedAssets(who.id, input.threadId, [...new Set(assetIds ?? [])], tx);
    const hasImages = materials.some(asset => isImageAsset(asset.type));
    const routes = await Promise.all(selected.map(async target => ({ target,
      model: override || (target?.version.modelId ? await resolveModel(target.version.modelId, tx) : null),
    })));
    const expected = input.modelRoutes;
    if (expected && (routes.length !== expected.length || routes.some(({ target, model }) => !expected.some(route =>
      route.botId === (target?.bot.id ?? null) && route.modelVersionId === (model?.modelVersion.id ?? null)
      && route.providerVersionId === (model?.providerVersion.id ?? null))))) {
      throw new HttpError(409, "模型或连接配置已更新。请确认当前模型后重新发送。");
    }
    for (const { target, model } of routes) {
      if (model && (!model.modelVersion.capabilities.text || !model.modelVersion.capabilities.stream)) {
        throw new HttpError(409, "Bot 默认模型无法用于聊天。请选择其他模型。");
      }
      if (hasImages && !(model ? model.modelVersion.capabilities.image : process.env.BOTBOT_DEMO === "true")) {
        throw new HttpError(409, `${model?.modelName ?? target?.bot.name ?? "当前模型"} 不支持图片输入。请切换模型或移除图片。`);
      }
    }
    const [message] = await tx.insert(messages).values({
      threadId: input.threadId, clientId: input.clientId, role: "user", authorId: who.id, authorName: who.name, body: input.text,
    }).returning();
    if (materials.length) await tx.insert(messageAssets).values(materials.map((asset, position) => ({
      messageId: message.id, threadId: input.threadId, assetId: asset.id, position,
    })));
    const planned = [];
    for (const { target, model } of routes) {
      if (override && !override.modelVersion.capabilities.tools && target) {
        const [tool] = await tx.select({ id: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, target.version.id)).limit(1);
        if (tool) throw new HttpError(409, "所选模型无法调用这个 Bot 的工具。请选择支持工具调用的模型。");
      }
      const [task] = await tx.insert(tasks).values({
        threadId: input.threadId, messageId: message.id, actorId: who.id,
        botId: target?.bot.id, botVersionId: target?.version.id, modelVersionId: model?.modelVersion.id,
        providerVersionId: model?.providerVersion.id, modelName: model?.modelName, providerName: model?.providerName,
        options: { ...input.options, ...(assetIds ? { assetIds: materials.map(asset => asset.id) } : {}),
          ...(baseVersionId && reference?.currentId ? { baseCurrentId: reference.currentId } : {}) },
      }).returning();
      const remote = await pinConnections(tx, task, channelId);
      if (remote && model && !model.modelVersion.capabilities.tools) throw new HttpError(409, "所选模型缺少 MCP 工具调用能力。");
      planned.push(task);
    }
    if (planned.length) await nextTask(boss, tx, input.threadId);
    await channelEvent(tx, input.threadId, { kind: "message", id: message.id });
    for (const task of planned) await channelEvent(tx, input.threadId, { kind: "task", id: task.id, state: "queued" });
    rollback?.();
    return { message, tasks: planned };
  });
}

export async function snapshot(actorId: string, threadId: string) {
  return db.transaction(async tx => {
    const thread = await requireThread(actorId, threadId, tx);
    const defaultBot = thread.botId ? await privateBot(tx, actorId, thread.botId).catch(error => {
      if (error instanceof HttpError && error.status === 404) return undefined;
      throw error;
    }) : undefined;
    const history = (await tx.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(desc(messages.seq)).limit(250)).reverse();
    const active = await tx.select({
      id: tasks.id, state: tasks.state, actorId: tasks.actorId, detail: tasks.detail,
    }).from(tasks).where(and(
      eq(tasks.threadId, threadId), inArray(tasks.state, openStates),
    )).orderBy(asc(tasks.createdAt));
    const recent = await tx.select({
      id: tasks.id, state: tasks.state, actorId: tasks.actorId, detail: tasks.detail,
    }).from(tasks).where(eq(tasks.threadId, threadId)).orderBy(desc(tasks.createdAt)).limit(12);
    const channelId = thread.channelId;
    const [cursor] = channelId ? await tx.select({ seq: channelEvents.seq }).from(channelEvents)
      .where(eq(channelEvents.channelId, channelId)).orderBy(desc(channelEvents.seq)).limit(1) : [];
    const bots = channelId ? await channelDirectory(channelId, tx) : [];
    const replies = history.flatMap(row => row.replyTaskId ? [row.replyTaskId] : []);
    const published = replies.length ? await tx.select({
      taskId: artifactVersions.taskId, id: artifacts.id, title: sql<string>`coalesce(${artifactVersions.title}, ${artifacts.title})`,
      version: artifactVersions.version, versionId: artifactVersions.id,
    }).from(artifactVersions).innerJoin(artifacts, eq(artifactVersions.artifactId, artifacts.id))
      .where(inArray(artifactVersions.taskId, replies)) : [];
    const executions = await conversationExecutions(tx, actorId, threadId, history);
    const items = await listArtifacts(actorId, threadId, tx);
    const userMessages = history.filter(row => row.role === "user").map(row => row.id);
    const attachments = userMessages.length ? await tx.select({ messageId: messageAssets.messageId, asset: assetInfo }).from(messageAssets)
      .innerJoin(assets, eq(assets.id, messageAssets.assetId)).where(and(eq(messageAssets.threadId, threadId), inArray(messageAssets.messageId, userMessages)))
      .orderBy(asc(messageAssets.position)) : [];
    const byMessage = new Map<string, ChatAsset[]>();
    for (const row of attachments) {
      const group = byMessage.get(row.messageId);
      if (group) group.push(row.asset);
      else byMessage.set(row.messageId, [row.asset]);
    }
    return { thread, defaultModelId: thread.botId ? defaultBot?.version.modelId : null, history: history.map(row => ({
      ...row, publication: published.find(item => item.taskId === row.replyTaskId), attachments: byMessage.get(row.id),
    })), executions, active, recent, channelCursor: cursor?.seq ?? 0, bots, artifacts: items };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function taskStream(task: typeof tasks.$inferSelect, actorId: string, after: number, protocol: boolean, signal: AbortSignal, follow = false) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    wake?.();
  };
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      signal.addEventListener("abort", stop, { once: true });
      const write = (line: string) => { if (!stopped) controller.enqueue(encoder.encode(line)); };
      try {
        write(": connected\n\n");
        let heartbeat = Date.now();
        while (!stopped && !signal.aborted) {
          await requireThread(actorId, task.threadId);
          const result = await db.transaction(async tx => ({
            rows: await tx.select().from(taskEvents).where(and(eq(taskEvents.taskId, task.id), gt(taskEvents.seq, after)))
              .orderBy(asc(taskEvents.seq)).limit(100),
            task: await tx.query.tasks.findFirst({ where: eq(tasks.id, task.id) }),
          }), { isolationLevel: "repeatable read", accessMode: "read only" });
          if (result.rows.length) await requireThread(actorId, task.threadId);
          for (const row of result.rows) {
            const previousSeq = after;
            after = row.seq;
            const event = publicToolEvent(row.event);
            write("id: " + row.seq + "\ndata: " + JSON.stringify(protocol ? event : { seq: row.seq, previousSeq, version: row.version, event }) + "\n\n");
          }
          if (result.rows.length === 100) continue;
          if (!result.task || finalStates.some(state => state === result.task?.state)) break;
          if (!protocol && !follow && result.task.state === "waiting_approval") break;
          if (Date.now() - heartbeat > 10000) {
            write(": heartbeat\n\n");
            heartbeat = Date.now();
          }
          await new Promise<void>(resolve => {
            wake = resolve;
            timer = setTimeout(resolve, result.task?.state === "waiting_approval" ? 900 : 300);
          });
        }
      } catch {
        write("data: " + JSON.stringify(protocol ? { type: EventType.RUN_ERROR, message: "订阅已停止。" } : { error: "订阅已停止。" }) + "\n\n");
      } finally {
        signal.removeEventListener("abort", stop);
        if (!stopped) controller.close();
      }
    },
    cancel: stop,
  }), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
