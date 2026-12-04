import { and, asc, count, desc, eq, gt, inArray, isNull, lt, max, sql } from "drizzle-orm";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { RunFinishedEventSchema } from "@ag-ui/core/schemas";
import { db, type Transaction } from "../db";
import { artifacts, artifactVersions, assets, bots as botRecords, botTools, channelEvents, collaborations, messageAssets, messageFeedback, messages, taskEvents, tasks, threads } from "../db/schema";
import { type Actor, HttpError, requireThread } from "../dal";
import { webQueue } from "../queue";
import { finalStates, lockThread, nextTask, openStates } from "../agent/state";
import { privateBot } from "./bots";
import { channelBot, channelDirectory, channelPeople } from "./channels";
import { channelEvent } from "./channel-events";
import { resolveModel } from "../providers/config";
import { assetInfo, referenceForThread, scopedAssets } from "./artifacts";
import { resolveBotScope } from "./bot-scope";
import { conversationExecutions } from "../agent/executions";
import { unreadSequence } from "./thread-reads";
import { isImageAsset, type ChatAsset, type SendMessage } from "@/shared/contracts/chat";
import { findBotMentions, type ReplyParticipant, type ReplyThread } from "@/shared/contracts/channels";
import { publicToolEvent } from "@/shared/contracts/activity";
import { signChannelMessage } from "./channel-rtc";
import { branchIds, idleBranch, moveBranch } from "./message-branches";
import { lockChannel, startChat } from "./threads";
import { addExecution } from "./collaborations";

export async function submit(who: Actor, input: SendMessage, rollback?: () => never) {
  if (input.options?.artifact && process.env.BOTBOT_DEMO !== "true") {
    throw new HttpError(400, "请在消息中描述需要交付的内容。");
  }
  const boss = await webQueue();
  return db.transaction(async tx => {
    const started = input.startBotId ? await startChat(tx, who, input.threadId, input.startBotId, input.text) : undefined;
    await lockThread(tx, input.threadId);
    const thread = await requireThread(who.id, input.threadId, tx);
    const channelId = thread.channelId;
    const inChannelMain = Boolean(channelId && thread.id === thread.mainThreadId);
    if (input.clientId.startsWith("origin:")) throw new HttpError(400, "消息标识无效。");
    const [previous] = await tx.select().from(messages).where(and(
      eq(messages.authorId, who.id), eq(messages.threadId, input.threadId), eq(messages.clientId, input.clientId),
    ));
    if (previous) {
      const reply = inChannelMain ? await replyFor(tx, previous.id) : undefined;
      const root = reply ? await tx.query.messages.findFirst({ where: and(eq(messages.threadId, reply.id),
        eq(messages.clientId, "origin:" + previous.id)) }) : undefined;
      const previousTasks = await tx.select().from(tasks).where(and(eq(tasks.messageId, root?.id ?? previous.id), isNull(tasks.retryOf)));
      const attached = thread.channelId ? await tx.select(assetInfo).from(messageAssets)
        .innerJoin(assets, eq(assets.id, messageAssets.assetId)).where(eq(messageAssets.messageId, previous.id))
        .orderBy(asc(messageAssets.position)) : [];
      const packet = channelId ? makePacket(previous, channelId, attached, reply) : undefined;
      return { message: previous, tasks: previousTasks, packet, replyThreadId: reply?.id };
    }
    if (started === false) throw new HttpError(409, "这个 Chat 已创建，请重新打开后继续发送。");
    if (thread.archivedAt) throw new HttpError(409, "请先恢复这个线程，再发送消息。");
    const original = input.editMessageId ? await tx.query.messages.findFirst({ where: and(
      eq(messages.id, input.editMessageId), eq(messages.threadId, input.threadId), eq(messages.authorId, who.id), eq(messages.role, "user"),
    ) }) : undefined;
    if (input.editMessageId && !original) throw new HttpError(404, "找不到可编辑的消息。");
    if (original?.clientId?.startsWith("origin:")) throw new HttpError(409, "请在主对话中编辑父消息。");
    if (original && inChannelMain) {
      const [edited] = await tx.update(messages).set({ body: input.text }).where(eq(messages.id, original.id)).returning();
      await channelEvent(tx, thread.id, { kind: "message", id: edited.id, state: "edited" });
      return { message: edited, tasks: [], packet: undefined };
    }
    if (original) await idleBranch(tx, input.threadId);
    const { baseVersionId, assetIds } = input.options ?? {};
    const quote = input.options?.quote ?? original?.quote ?? undefined;
    const queued = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.threadId, input.threadId), inArray(tasks.state, openStates))).limit(20);
    if (queued.length === 20) throw new HttpError(429, "会话排队任务已满，请等待已有任务完成。");
    if (queued.length && (await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.threadId, input.threadId),
      inArray(tasks.state, openStates), sql`${tasks.options} ? 'regenerateParent'`)).limit(1)).length) {
      throw new HttpError(409, "请等回复重新生成后继续发送。");
    }
    if (quote && !await tx.query.messages.findFirst({ columns: { id: true }, where: and(
      eq(messages.id, quote.messageId), eq(messages.threadId, input.threadId),
    ) })) throw new HttpError(404, "找不到引用的消息。");
    const directory = channelId && (inChannelMain || thread.parentMessageId) ? await channelDirectory(channelId, tx) : undefined;
    const mentioned = directory
      ? findBotMentions(input.text, directory, input.botIds).filter(bot => !input.selectedMentions || input.botIds?.includes(bot.id)).map(bot => bot.id)
      : [...new Set(input.botIds ?? [])];
    if (directory && input.selectedMentions && input.botIds?.some(id => !mentioned.includes(id))) {
      throw new HttpError(409, "草稿中有 Bot 已离开频道或提及失效。请确认成员后重新选择。");
    }
    if (mentioned.length > 8) throw new HttpError(400, "每条消息最多调用 8 个 Bot。");
    const selected = channelId ? await Promise.all(mentioned.map(id => channelBot(tx, channelId, id)))
      : [thread.botId ? await privateBot(tx, who.id, thread.botId) : null];
    if (baseVersionId && selected.length !== 1) throw new HttpError(400, "请 @ 生成此文件的 Bot。");
    const targetScope = baseVersionId ? await resolveBotScope(who.id, input.threadId, selected[0]?.bot.id ?? null, tx) : undefined;
    const reference = targetScope && baseVersionId ? await referenceForThread(tx, targetScope, baseVersionId) : undefined;
    if (baseVersionId && !reference?.currentId) throw new HttpError(404, "找不到当前 Bot 可修订的版本。");
    const choice = input.providerSelection;
    if (choice && !selected.length) throw new HttpError(400, "请先 @ 要使用该模型的 Bot。");
    const override = choice && await resolveModel(choice.modelProfileId, tx, choice.providerId);
    const originalAssets = original && !assetIds ? await tx.select({ id: messageAssets.assetId }).from(messageAssets)
      .where(eq(messageAssets.messageId, original.id)).orderBy(asc(messageAssets.position)) : [];
    const materials = await scopedAssets(who.id, input.threadId, [...new Set(assetIds ?? originalAssets.map(row => row.id))], tx);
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
      parentId: original ? original.parentId : thread.headMessageId, quote,
    }).returning();
    if (original) await moveBranch(tx, thread.id, message.id, true);
    else await tx.update(threads).set({ headMessageId: message.id }).where(eq(threads.id, thread.id));
    if (materials.length) await tx.insert(messageAssets).values(materials.map((asset, position) => ({
      messageId: message.id, threadId: input.threadId, assetId: asset.id, position,
    })));
    const reply = channelId && inChannelMain && routes.length ? await createReply(tx, channelId, message, who.id) : undefined;
    const targetThreadId = reply?.id ?? input.threadId;
    const sourceMessageId = reply?.rootId ?? message.id;
    const planned = [];
    for (const { target, model } of routes) {
      if (override && !override.modelVersion.capabilities.tools && target) {
        const [tool] = await tx.select({ id: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, target.version.id)).limit(1);
        if (tool) throw new HttpError(409, "所选模型无法调用这个 Bot 的工具。请选择支持工具调用的模型。");
      }
      const task = await addExecution(tx, {
        threadId: targetThreadId, messageId: sourceMessageId, actorId: who.id,
        botId: target?.bot.id, botVersionId: target?.version.id, modelVersionId: model?.modelVersion.id,
        providerVersionId: model?.providerVersion.id, modelName: model?.modelName, providerName: model?.providerName,
        options: { ...input.options, quote, ...(materials.length ? { assetIds: materials.map(asset => asset.id) } : {}),
          ...(baseVersionId && reference?.currentId ? { baseCurrentId: reference.currentId } : {}) },
      }, channelId, !model || model.modelVersion.capabilities.tools);
      planned.push(task);
    }
    if (planned.length) await nextTask(boss, tx, targetThreadId);
    await channelEvent(tx, input.threadId, { kind: "message", id: message.id, state: original ? "branch" : "user" });
    for (const task of planned) await channelEvent(tx, targetThreadId, { kind: "task", id: task.id, state: "queued" });
    rollback?.();
    const packet = channelId ? makePacket(message, channelId, materials.map(({ id, name, width, height, type }) => ({
      id, name, type, width, height,
    })), reply && { id: reply.id, replies: 0 }) : undefined;
    return { message, tasks: planned, packet, replyThreadId: reply?.id };
  });
}

function makePacket(row: typeof messages.$inferSelect, channelId: string, attachments: ChatAsset[], reply?: ReplyThread) {
  if (!row.authorId || row.role !== "user") return;
  return signChannelMessage({
    channelId, threadId: row.threadId, id: row.id, seq: row.seq, authorId: row.authorId, authorName: row.authorName,
    role: row.role, body: row.body, createdAt: row.createdAt.toISOString(), attachments, parentId: row.parentId,
    quote: row.quote ?? undefined, reply,
  });
}

async function createReply(tx: Transaction, channelId: string, parent: typeof messages.$inferSelect, createdBy: string) {
  const [thread] = await tx.insert(threads).values({
    channelId, kind: "channel", parentMessageId: parent.id, createdBy, name: "回复线程",
  }).returning({ id: threads.id });
  const [root] = await tx.insert(messages).values({
    threadId: thread.id, role: parent.role, authorId: parent.authorId, authorBotId: parent.authorBotId, authorName: parent.authorName,
    clientId: "origin:" + parent.id, body: parent.body, quote: parent.quote, createdAt: parent.createdAt,
  }).returning({ id: messages.id });
  await tx.update(threads).set({ headMessageId: root.id }).where(eq(threads.id, thread.id));
  return { id: thread.id, rootId: root.id };
}

export async function openReply(who: Actor, threadId: string, messageId: string) {
  const thread = await requireThread(who.id, threadId);
  if (!thread.channelId || thread.mainThreadId !== threadId) throw new HttpError(404, "找不到这个频道的原消息。");
  const channelId = thread.channelId;
  return db.transaction(async tx => {
    await lockChannel(tx, channelId);
    await lockThread(tx, threadId);
    const current = await requireThread(who.id, threadId, tx);
    const parent = await tx.query.messages.findFirst({ where: and(eq(messages.id, messageId), eq(messages.threadId, threadId)) });
    if (!parent) throw new HttpError(404, "找不到这个频道的原消息。");
    const existing = await tx.query.threads.findFirst({ columns: { id: true, deletedAt: true }, where: eq(threads.parentMessageId, messageId) });
    if (existing) {
      if (existing.deletedAt) throw new HttpError(404, "找不到这条回复线程。");
      return { id: existing.id };
    }
    if (current.archivedAt) throw new HttpError(409, "请先恢复这个频道，再开启回复线程。");
    const reply = await createReply(tx, channelId, parent, who.id);
    await channelEvent(tx, threadId, { kind: "thread", id: reply.id, state: "created" });
    return { id: reply.id };
  });
}

async function replySummaries(tx: Transaction, ids: string[], reader?: { id: string; joinedAt: Date | null }) {
  const summaries = new Map<string, ReplyThread & { participants: ReplyParticipant[] }>();
  if (!ids.length) return summaries;
  const rows = await tx.select({ parent: threads.parentMessageId, id: threads.id, replies: count(messages.id),
    unread: reader ? sql<boolean>`${unreadSequence(reader.id, threads.id, reader.joinedAt ? sql`${reader.joinedAt}::timestamptz` : undefined)} is not null` : sql<boolean>`false`,
    collaborationVersion: collaborations.version, role: messages.role, authorId: messages.authorId,
    authorBotId: messages.authorBotId, name: messages.authorName }).from(threads)
    .leftJoin(messages, and(eq(messages.threadId, threads.id),
      sql`${messages.clientId} is distinct from 'origin:' || ${threads.parentMessageId}::text`,
      sql`(not ${threads.hasBranches} or ${messages.id} in (
        with recursive branch as (
          select m.id, m.parent_id, m.seq from messages m where m.id = ${threads.headMessageId} and m.thread_id = ${threads.id}
          union all
          select m.id, m.parent_id, m.seq from messages m join branch b on b.parent_id = m.id
            where m.thread_id = ${threads.id} and m.seq < b.seq
        ) select id from branch
      ))`))
    .leftJoin(collaborations, eq(collaborations.threadId, threads.id))
    .where(and(inArray(threads.parentMessageId, ids), isNull(threads.deletedAt)))
    .groupBy(threads.id, collaborations.id, messages.role, messages.authorId, messages.authorBotId, messages.authorName)
    .orderBy(desc(max(messages.seq)));
  for (const row of rows) {
    if (!row.parent) continue;
    const summary = summaries.get(row.parent) ?? { id: row.id, replies: 0, unread: row.unread,
      collaborationVersion: row.collaborationVersion ?? undefined, participants: [] };
    summary.replies += row.replies;
    if (row.role && row.name && summary.participants.length < 3) {
      const id = row.role === "user" ? row.authorId : row.authorBotId;
      if (!summary.participants.some(person => person.role === row.role && (id ? person.id === id : person.name === row.name))) {
        summary.participants.push({ id, name: row.name, role: row.role });
      }
    }
    summaries.set(row.parent, summary);
  }
  return summaries;
}

async function replyFor(tx: Transaction, id: string) {
  const row = (await replySummaries(tx, [id])).get(id);
  return row && { id: row.id, replies: row.replies, collaborationVersion: row.collaborationVersion ?? undefined };
}

export async function snapshot(actorId: string, threadId: string, before?: number, focus?: string) {
  return db.transaction(async tx => {
    const thread = await requireThread(actorId, threadId, tx);
    const target = focus && await tx.query.messages.findFirst({ columns: { id: true, seq: true },
      where: and(eq(messages.id, focus), eq(messages.threadId, threadId)) });
    if (focus && !target) throw new HttpError(404, "这条消息已删除或无法查看。");
    const defaultBot = thread.botId ? await privateBot(tx, actorId, thread.botId).catch(error => {
      if (error instanceof HttpError && error.status === 404) return undefined;
      throw error;
    }) : undefined;
    const chatBot = defaultBot?.bot ?? (thread.botId ? await tx.query.bots.findFirst({
      columns: { id: true, name: true, avatarUrl: true }, where: eq(botRecords.id, thread.botId),
    }) : undefined);
    const limit = 50;
    const boundary = target ? Math.min(target.seq + 1, before ?? Infinity) : before;
    const branchHead = target ? target.id : thread.headMessageId;
    const ids = thread.hasBranches && branchHead ? await branchIds(tx, threadId, branchHead, boundary, limit + 1) : undefined;
    const history = (await tx.select().from(messages).where(and(eq(messages.threadId, threadId), boundary ? lt(messages.seq, boundary) : undefined,
      ids ? inArray(messages.id, ids) : undefined)).orderBy(desc(messages.seq)).limit(limit + 1));
    const hasEarlier = history.length > limit;
    if (hasEarlier) history.pop();
    history.reverse();
    const variants = thread.hasBranches && before === undefined
      ? await tx.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(desc(messages.seq)).limit(750) : [];
    const unique = new Map([...variants, ...history].map(row => [row.id, row]));
    const available = [...unique.values()];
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
    const [bots, members] = channelId ? await Promise.all([
      channelDirectory(channelId, tx), channelPeople(channelId, tx),
    ]) : [[], []];
    const replies = available.flatMap(row => row.replyTaskId ? [row.replyTaskId] : []);
    const published = replies.length ? await tx.select({
      taskId: artifactVersions.taskId, id: artifacts.id, title: sql<string>`coalesce(${artifactVersions.title}, ${artifacts.title})`,
      version: artifactVersions.version, versionId: artifactVersions.id, kind: artifacts.kind, threadId: tasks.threadId,
      messageId: tasks.messageId, botId: tasks.botId,
    }).from(artifactVersions).innerJoin(artifacts, eq(artifactVersions.artifactId, artifacts.id))
      .leftJoin(tasks, eq(artifactVersions.taskId, tasks.id))
      .where(inArray(artifactVersions.taskId, replies)) : [];
    const executions = await conversationExecutions(tx, actorId, threadId, available);
    const userMessages = available.filter(row => row.role === "user").map(row => row.id);
    const attachments = userMessages.length ? await tx.select({ messageId: messageAssets.messageId, asset: assetInfo }).from(messageAssets)
      .innerJoin(assets, eq(assets.id, messageAssets.assetId)).where(and(eq(messageAssets.threadId, threadId), inArray(messageAssets.messageId, userMessages)))
      .orderBy(asc(messageAssets.position)) : [];
    const childByParent = threadId === thread.mainThreadId
      ? await replySummaries(tx, available.map(row => row.id), { id: actorId, joinedAt: thread.channelJoinedAt }) : undefined;
    const parent = thread.parentMessageId ? await tx.query.messages.findFirst({
      where: eq(messages.id, thread.parentMessageId),
    }) : undefined;
    const parentAssets = parent ? await tx.select(assetInfo).from(messageAssets)
      .innerJoin(assets, eq(assets.id, messageAssets.assetId)).where(eq(messageAssets.messageId, parent.id))
      .orderBy(asc(messageAssets.position)) : undefined;
    const originClientId = parent && "origin:" + parent.id;
    const originRow = originClientId && (available.find(row => row.clientId === originClientId) ?? await tx.query.messages.findFirst({
      where: and(eq(messages.threadId, threadId), eq(messages.clientId, originClientId)),
    }));
    const byMessage = new Map<string, ChatAsset[]>();
    for (const row of attachments) {
      const group = byMessage.get(row.messageId);
      if (group) group.push(row.asset);
      else byMessage.set(row.messageId, [row.asset]);
    }
    const ratings = replies.length ? await tx.select({ id: messageFeedback.messageId, rating: messageFeedback.rating }).from(messageFeedback)
      .where(and(eq(messageFeedback.actorId, actorId), inArray(messageFeedback.messageId,
        available.filter(row => row.role === "assistant").map(row => row.id)))) : [];
    const feedback = new Map(ratings.map(row => [row.id, row.rating]));
    const render = (row: typeof messages.$inferSelect) => {
      const origin = parent && row.clientId === "origin:" + parent.id;
      const item = published.find(item => item.taskId === row.replyTaskId &&
        (channelId ? bots.some(bot => bot.id === item.botId) : !thread.botId || Boolean(defaultBot)));
      return { ...row, body: origin ? parent.body : row.body, quote: origin ? parent.quote : row.quote, editable: origin ? false : undefined,
        publication: item && {
          id: item.id, title: item.title, version: item.version, versionId: item.versionId, kind: item.kind,
          source: item.messageId && item.threadId ? { threadId: item.threadId, messageId: item.messageId,
            botId: item.botId ?? thread.botId, botName: row.authorName } : undefined,
        },
        attachments: origin ? parentAssets : byMessage.get(row.id),
        feedback: feedback.get(row.id), reply: childByParent?.get(row.id) };
    };
    return { thread, focus: target ? target.id : undefined, botName: chatBot?.name, chatBot: chatBot && { id: chatBot.id, name: chatBot.name, avatarUrl: chatBot.avatarUrl,
      available: Boolean(defaultBot) }, defaultModelId: thread.botId ? defaultBot?.version.modelId : null,
      history: history.map(render), origin: originRow ? render(originRow) : undefined, variants: variants.map(render), hasEarlier, executions, active, recent,
      channelCursor: cursor?.seq ?? 0, bots, members };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

const streamHeaders = { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" };
type ProtocolStream = { runId?: string; parentRunId?: string; stopAtInterrupt?: boolean };

export function emptyRun(threadId: string, runId: string) {
  const frames: BaseEvent[] = [
    { type: EventType.RUN_STARTED, threadId, runId },
    { type: EventType.RUN_FINISHED, threadId, runId, outcome: { type: "success" } },
  ];
  return new Response(frames.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), { headers: streamHeaders });
}

export function taskStream(task: typeof tasks.$inferSelect, actorId: string, after: number, protocol: false | ProtocolStream,
  signal: AbortSignal, follow = false) {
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
        let started = false;
        let interrupted = false;
        const emitProtocol = (event: BaseEvent, seq?: number) => write(
          (seq === undefined ? "" : "id: " + seq + "\n") + "data: " + JSON.stringify(event) + "\n\n",
        );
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
            let event = publicToolEvent(row.event);
            if (!protocol) {
              write("id: " + row.seq + "\ndata: " + JSON.stringify({ seq: row.seq, previousSeq, version: row.version, event }) + "\n\n");
              continue;
            }
            const metadata = { ...event.metadata, botbotCursor: { seq: row.seq, previousSeq, version: row.version, taskId: task.id } };
            const runId = protocol.runId;
            if (runId && !started && event.type !== EventType.RUN_STARTED) {
              emitProtocol({ type: EventType.RUN_STARTED, threadId: task.threadId, runId, parentRunId: protocol.parentRunId });
              started = true;
            }
            if (event.type === EventType.RUN_STARTED) {
              if (runId && started) {
                emitProtocol({ type: EventType.CUSTOM, name: "botbot.run.attempt", value: event.runId, metadata }, row.seq);
                continue;
              }
              started = true;
              event = runId ? { ...event, runId, parentRunId: protocol.parentRunId } : event;
            } else if (event.type === EventType.RUN_FINISHED) {
              const finished = RunFinishedEventSchema.safeParse(event);
              interrupted = finished.data?.outcome?.type === "interrupt";
              if (runId) event = { ...event, runId };
              if (interrupted && actorId !== task.actorId) {
                event = { ...event, outcome: { type: "interrupt", interrupts: [] } };
              }
            } else if (event.type === EventType.RUN_ERROR && event.code === "cancelled" && (runId || result.task?.runId)) {
              event = { type: EventType.RUN_FINISHED, threadId: task.threadId, runId: runId ?? result.task!.runId!,
                outcome: { type: "cancelled" } };
            }
            emitProtocol({ ...event, metadata }, row.seq);
            if (interrupted && protocol.stopAtInterrupt) break;
          }
          if (protocol && interrupted && protocol.stopAtInterrupt) break;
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
  }), { headers: { ...streamHeaders, "X-Botbot-Task-Id": task.id } });
}
