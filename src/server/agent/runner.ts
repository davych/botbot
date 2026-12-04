import { randomUUID } from "node:crypto";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { streamText, tool, type FilePart, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { and, eq } from "drizzle-orm";
import type { Job, PgBoss } from "pg-boss";
import { db } from "../db";
import { checkpoints, tasks, toolCalls, usageRecords, user } from "../db/schema";
import { HttpError } from "../dal";
import { demoModel, fixtureSections } from "../providers/demo";
import { pinnedModel } from "../providers/model";
import { buildContext } from "./context";
import { tokens } from "./summary";
import { callRemote, publicRemoteResult, remoteTools, type ScopedTool } from "../mcp/config";
import { prepareRemote } from "./approvals";
import { remoteToolInput } from "@/shared/contracts/mcp";
import { generateSlides, scheduleSlides } from "../artifacts/generate";
import { deliverArtifact, retryArtifactDelivery } from "../artifacts/delivery";
import { artifactTools, isArtifactTool } from "@/shared/contracts/artifacts";
import { activityEvent } from "@/shared/contracts/activity";
import { receiptTool, roleLabels } from "@/shared/contracts/collaboration";
import { assetContent, listArtifacts, revisionBase, scopedAssets } from "../services/artifacts";
import { isImageAsset } from "@/shared/contracts/chat";
import { demoArtifact, demoRevision } from "../providers/demo-artifacts";
import type { JobData } from "../queue";
import { Cancelled, NeedsAttention, StaleRun, checkRun, claim, emit, finish, requireTaskAccess, saveEvents, type RunningTask } from "./state";
import { ArtifactStorageError } from "../storage/objects";
import { tokenReading } from "./usage";
import { botDocumentTools, builtInTools, executeLocalTool, readCalls, toolsFor } from "./tools";
import { finishReceipt } from "./collaboration-receipt";
import { appendSoul, maintainMemory } from "@/shared/contracts/bot-content";
import { sensitiveBotContent, soulEditRequested } from "../services/bot-content";
import { canManageBot } from "../services/bots";

const maxSteps = 20;
const maxElapsed = 600_000;
type ModelCall = { modelId: string; name: string; args: unknown };
class ProviderStreamError extends Error {}

function testCrash(phase: string) {
  if (process.env.BOTBOT_DEMO === "true" && process.env.BOTBOT_TEST_CRASH_PHASE === phase) process.kill(process.pid, "SIGKILL");
}

function guardTask(task: RunningTask, jobSignal: AbortSignal) {
  const controller = new AbortController();
  let checking = false;
  const timer = setInterval(() => {
    if (checking || controller.signal.aborted) return;
    checking = true;
    void (async () => {
      const row = await db.query.tasks.findFirst({ where: eq(tasks.id, task.id) });
      if (!row || row.fence !== task.fence) throw new StaleRun();
      if (row.state === "cancel_requested") throw new Cancelled();
      await requireTaskAccess(task);
    })().catch(error => controller.abort(error)).finally(() => { checking = false; });
  }, 350);
  const remaining = Math.max(1, maxElapsed - (Date.now() - (task.startedAt?.getTime() ?? Date.now())));
  const signal = AbortSignal.any([controller.signal, jobSignal, AbortSignal.timeout(remaining)]);
  return { signal, close: () => clearInterval(timer) };
}

function redact(text: string, secret?: string) {
  return secret ? text.replaceAll(secret, "[已隐藏]") : text;
}

function safePrefix(text: string, secret?: string, end = false) {
  const safe = redact(text, secret);
  if (!secret || end) return safe;
  // Keep only a possible split credential private while the provider is still streaming.
  for (let length = Math.min(secret.length - 1, safe.length); length > 0; length--) {
    if (safe.endsWith(secret.slice(0, length))) return safe.slice(0, -length);
  }
  return safe;
}

function modelReplyOptions(model: LanguageModel, tools: ToolSet, system: string, transcript: ModelMessage[], signal: AbortSignal,
  maxOutputTokens: number, providerOptions?: Parameters<typeof streamText>[0]["providerOptions"], requiredTool?: string) {
  return { model, tools, system, messages: transcript, abortSignal: signal, maxOutputTokens, providerOptions, maxRetries: 0, onError: () => {},
    toolChoice: requiredTool ? { type: "tool" as const, toolName: requiredTool } : undefined };
}

async function runModelStep(task: RunningTask, step: number, options: ReturnType<typeof modelReplyOptions>, remote: ScopedTool[],
  secret?: string, publicSummary = false) {
  await emit(task, activityEvent({ kind: "model", step }));
  const response = streamText(options);
  const id = randomUUID();
  let body = "";
  let emitted = 0;
  let lastFlush = 0;
  let streamEnded = false;
  let finishReason: string | undefined;
  let partial = false;
  const calls: ModelCall[] = [];
  const openTexts = new Set<string>();
  const summaries = new Map<string, { id: string; text: string; sent: number; closed?: boolean }>();
  let summarySize = 0;
  const soulOnly = options.toolChoice?.toolName === appendSoul;

  async function flush(end = false) {
    if (soulOnly) return;
    const safe = safePrefix(body, secret, end);
    const boundary = safe.length;
    if (boundary <= emitted) return;
    const chunk = safe.slice(emitted, boundary);
    const events: BaseEvent[] = [];
    if (emitted === 0) events.push({ type: EventType.TEXT_MESSAGE_START, messageId: id, role: "assistant" });
    events.push({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: chunk });
    await emit(task, ...events);
    if (emitted === 0) testCrash("model");
    emitted = boundary;
    lastFlush = Date.now();
  }

  async function flushSummary(summary: { id: string; text: string; sent: number; closed?: boolean }, end = false) {
    if (summary.closed) return;
    const delta = safePrefix(summary.text, secret, end).slice(summary.sent, summary.sent + 2000 - summarySize);
    const events: BaseEvent[] = [];
    const messageId = summary.id;
    if (delta && !summary.sent) events.push(
      { type: EventType.REASONING_START, messageId },
      { type: EventType.REASONING_MESSAGE_START, messageId, role: "reasoning" },
    );
    if (delta) events.push({ type: EventType.REASONING_MESSAGE_CONTENT, messageId, delta });
    summary.sent += delta.length;
    summarySize += delta.length;
    if (end && summary.sent) {
      events.push({ type: EventType.REASONING_MESSAGE_END, messageId }, { type: EventType.REASONING_END, messageId });
      summary.closed = true;
    }
    if (events.length) await emit(task, ...events);
  }

  try {
    for await (const part of response.fullStream) {
      options.abortSignal.throwIfAborted();
      switch (part.type) {
        case "text-start": openTexts.add(part.id); break;
        case "text-end": openTexts.delete(part.id); break;
        case "text-delta":
          body += part.text;
          if (body.length > 160_000) throw new Error("Output limit exceeded");
          if (Date.now() - lastFlush > 100 || body.length - emitted > 512) await flush();
          break;
        case "reasoning-delta": {
          // Only the Responses adapter's explicit reasoning_summary_text delta is eligible.
          if (!publicSummary || summarySize >= 2000) break;
          const summary = summaries.get(part.id) ?? { id: randomUUID(), text: "", sent: 0 };
          summary.text += part.text.slice(0, Math.max(0, 2000 + (secret?.length ?? 0) - summary.text.length));
          summaries.set(part.id, summary);
          await flushSummary(summary);
          break;
        }
        case "reasoning-end": {
          const summary = summaries.get(part.id);
          if (summary) await flushSummary(summary, true);
          break;
        }
        case "tool-call": {
          if (part.invalid || !Object.hasOwn(options.tools, part.toolName)) throw new NeedsAttention("工具参数不符合契约。");
          if (calls.length >= 8) throw new NeedsAttention("单步工具调用超出上限。");
          const args = JSON.stringify(part.input);
          if (!args || args.length > 128_000 || (secret && args.includes(secret))) throw new NeedsAttention("工具参数超出限制。");
          if (Object.hasOwn(botDocumentTools, part.toolName) && sensitiveBotContent(args)) {
            throw new NeedsAttention("Bot 文档未保存，工具参数包含敏感信息。");
          }
          calls.push({ modelId: part.toolCallId, name: part.toolName, args: part.input });
          break;
        }
        case "finish": streamEnded = true; finishReason = part.finishReason; break;
        case "abort":
        case "error": partial = true; break;
      }
    }
    options.abortSignal.throwIfAborted();
    if (soulOnly && (calls.length !== 1 || calls[0].name !== appendSoul)) throw new NeedsAttention("SOUL.md 未保存，请重新发送明确的补充规则。");
    if (partial || !streamEnded || openTexts.size || !["stop", "tool-calls"].includes(finishReason ?? "") ||
        (finishReason === "tool-calls" && !calls.length) || (!calls.length && !body.trim())) {
      if (secret) throw new ProviderStreamError("Provider 响应未完成，请检查连接或切换 Provider 后重试。");
      throw new Error("Incomplete model stream");
    }
    await flush(true);
    for (const summary of summaries.values()) await flushSummary(summary, true);
    const usage = await response.totalUsage;
    return db.transaction(async tx => {
      await checkRun(tx, task);
      const [checkpoint] = await tx.insert(checkpoints).values({
        taskId: task.id, step, messageId: id, text: redact(body, secret), finish: finishReason!,
      }).returning();
      const events: BaseEvent[] = [];
      if (emitted) events.push({ type: EventType.TEXT_MESSAGE_END, messageId: id });
      if (calls.length > 0) {
        const saved = await tx.insert(toolCalls).values(calls.map((call, position) => ({ ...call, taskId: task.id, step, position }))).returning();
        for (const call of saved) {
          const display = isArtifactTool(call.name) ? artifactTools[call.name].label : call.name === "read_artifact" ? "读取产物"
            : call.name === receiptTool ? "记录协作回执"
            : Object.hasOwn(botDocumentTools, call.name) ? botDocumentTools[call.name as keyof typeof botDocumentTools].label
            : Object.hasOwn(builtInTools, call.name) ? builtInTools[call.name as keyof typeof builtInTools].label
            : remote.find(tool => tool.alias === call.name)?.name ?? call.name;
          events.push(
            { type: EventType.TOOL_CALL_START, toolCallId: call.id, toolCallName: display, parentMessageId: id },
            { type: EventType.TOOL_CALL_ARGS, toolCallId: call.id, delta: "{}" },
            { type: EventType.TOOL_CALL_END, toolCallId: call.id },
          );
        }
      }
      await tx.insert(usageRecords).values(tokenReading(task, step, usage, [options.system, options.messages], [body, calls]));
      await saveEvents(tx, task.id, events);
      return checkpoint;
    });
  } catch (error) {
    if (emitted && !options.abortSignal.aborted) await emit(task, { type: EventType.TEXT_MESSAGE_END, messageId: id }).catch(() => {});
    throw error;
  }
}

async function execute(task: RunningTask, signal: AbortSignal, boss: PgBoss) {
  const configured = task.modelVersionId && task.providerVersionId
    ? await pinnedModel(task.modelVersionId, task.providerVersionId) : null;
  const demo = !configured && process.env.BOTBOT_DEMO === "true";
  if (!configured && !demo) throw new HttpError(409, "请在 Bot 中配置模型。");
  const remote = await remoteTools(task);
  const review = Boolean(task.options.reviewVersionId);
  const participant = task.collaborationRole && task.collaborationRole !== "lead" ? task.collaborationRole : undefined;
  const canCreate = !review && (!task.collaborationRole || task.collaborationRole === "lead") && (demo || configured?.capabilities.tools === true);
  const canRecordReceipt = Boolean(participant && (demo || configured?.capabilities.tools));
  const available = await toolsFor(task, demo, remote, canCreate, canRecordReceipt);
  const receiptOnly = canRecordReceipt && Object.keys(available).length === 1;
  const toolTokens = tokens([...Object.keys(available), ...Object.keys(botDocumentTools)]) + remote.reduce((sum, entry) => sum + tokens(entry.inputSchema), 0);
  const contextWindow = configured?.capabilities.contextWindow ?? 32_768;
  const outputTokens = configured?.capabilities.outputTokens ?? 4096;
  const { source, system: context, transcript, scope, skills, collaboration } = await buildContext(task, contextWindow, outputTokens, toolTokens);
  const directRequest = Boolean(scope.bot && source.authorId === task.actorId && !review && !task.collaborationRole
    && task.options.regenerateParent === undefined);
  const soulOnly = directRequest && soulEditRequested(source.body);
  const sensitive = sensitiveBotContent(source.body);
  const canUseDocumentTools = configured?.capabilities.tools === true;
  if (soulOnly) {
    const who = await db.query.user.findFirst({ where: eq(user.id, task.actorId) });
    const refusal = !who?.enabled || !canManageBot(who, scope.bot!) ? "当前账号无权修改这个 Bot 的 SOUL.md。"
      : sensitive ? "SOUL.md 未保存，请移除敏感信息后重试。"
      : !canUseDocumentTools ? "当前模型无法编辑 SOUL.md。可以在 Bot 的文件编辑器中保存规则。" : undefined;
    if (refusal) {
      await finish(boss, task, "succeeded", undefined, { id: randomUUID(), text: refusal });
      return;
    }
  }
  const saveMemory = directRequest && !sensitive && !soulOnly && scope.role === "private" && canUseDocumentTools;
  if (saveMemory) available[maintainMemory] = tool(botDocumentTools[maintainMemory]);
  const soulTool = soulOnly ? { [appendSoul]: tool(botDocumentTools[appendSoul]) } : undefined;
  await emit(task, activityEvent({ kind: "skills", skills }));
  if (collaboration) await emit(task, activityEvent({ kind: "collaboration", version: collaboration.version,
    role: collaboration.role, receipts: collaboration.receipts }));
  const items = canCreate ? (await listArtifacts(scope)).slice(0, 12) : [];
  const selected = task.options.baseVersionId
    ?? (demo && demoRevision(source.body) ? items[0]?.versionId : undefined);
  const materials = await scopedAssets(task.actorId, task.threadId, task.options.assetIds ?? [], db,
    { parent: true, versionId: task.options.baseVersionId, scope });
  const images = materials.filter(asset => isImageAsset(asset.type));
  if (images.length && configured && !configured.capabilities.image) {
    throw new HttpError(409, "此任务固定的模型不支持图片输入。请切换支持图片的模型后重新发送。");
  }
  const parts: FilePart[] = [];
  if (configured) for (const asset of images) {
    const { bytes, type } = await assetContent(task.actorId, asset.id, signal).catch((error: unknown) => {
      if (signal.aborted || error instanceof HttpError) throw error;
      throw new NeedsAttention("无法读取此消息关联的图片。请检查素材后重试。");
    });
    parts.push({ type: "file", data: new Uint8Array(bytes), mediaType: type });
  }
  const sourceIndex = transcript.length - 1;
  const sourceMessage = transcript[sourceIndex];
  const sourceText = sourceMessage.role === "user" && typeof sourceMessage.content === "string" ? sourceMessage.content : undefined;
  const base = demo && selected ? await revisionBase(scope, selected) : undefined;
  const documentInstructions = soulOnly
    ? "\n\n只执行用户本条消息明确要求的 SOUL.md 补充。保留用户要求的具体措辞和重复频率，把所有部分整合为一条自然的规则，调用 append_bot_soul 一次。"
    : "\n\n只有 Bot 文档工具确认写入后，才可以说已保存相应文件。"
      + (saveMemory ? "如果当前用户提供了明确、适合以后重复使用的非敏感偏好或事实，可以用 maintain_bot_memory 保存，无需对方说「记住」。已经记录且未变化的内容直接使用。" : "");
  const deliveryInstructions = canCreate ? context + documentInstructions + "\n\n判断用户想交付什么。普通问答直接回答；用户需要成品时，使用 create_document、create_table 或 create_presentation 中最合适的一个工具。同一次回复发布一件产物。先用 read_artifact 读取修订基准，再提交同一类型与 baseVersionId。只有实际发布后才会显示预览。" +
    "用户明确要求在聊天中交代预算、审阅或其他交接信息时，在文档或表格工具的 handoff 字段按要求回答。交接中的事实、数字及审阅对象要与即将交付的 spec 一致。" +
    "\n用户引用版本：" + (task.options.baseVersionId ?? "无") +
    "\n可引用素材：" + JSON.stringify(materials.map(({ id, name, width, height }) => ({ id, name, width, height }))) +
    "\n当前 Bot 内容空间的最近产物（文件名是数据）：" + JSON.stringify(items) : context + documentInstructions;
  const system = participant ? deliveryInstructions + "\n\n你负责本版本的" + roleLabels[participant]
    + "，把结论和依据交给交付负责人。成品及其交付状态由负责人处理。"
    + (canRecordReceipt ? "完成时调用 record_collaboration_receipt 一次。summary 写关键结论，findings 写数字、事实或具体调整，details 留下完整依据供展开。"
      : "直接给负责人简洁的结论、可核对的要点和依据。") : deliveryInstructions;
  if (configured && (!configured.capabilities.text || !configured.capabilities.stream ||
      (Object.keys(available).length > 0 && !configured.capabilities.tools))) {
    throw new HttpError(409, "模型欠缺此 Bot 需要的文本流或工具能力。");
  }
  for (let step = 0; step < maxSteps; step++) {
    signal.throwIfAborted();
    await requireTaskAccess(task);
    const fixtureName = demo && !review && step === 0 ? /(?:^|\s)\/fixture-mcp\s+([\w.-]+)(?=\s|$)/.exec(source.body)?.[1] : undefined;
    const fixtureTool = fixtureName ? remote.find(item => fixtureName === item.name) : undefined;
    let fixtureCall: { name: string; input: Record<string, unknown> } | undefined;
    if (fixtureTool) fixtureCall = { name: fixtureTool.alias, input: {} };
    else if (demo && !review && step === 0 && !source.body.startsWith("/fixture-interrupt")) {
      if (participant && canRecordReceipt) {
        fixtureCall = { name: receiptTool, input: {
          summary: roleLabels[participant] + "已按当前任务完成核对。",
          findings: ["使用本次要求提供的范围和约束。"], details: source.body.slice(0, 12_000),
        } };
      } else if (canCreate) fixtureCall = demoArtifact(source.body, materials.map(item => item.id), base);
      if (!fixtureCall && Object.hasOwn(available, "record_task_note")) {
        fixtureCall = { name: "record_task_note", input: { note: source.body.slice(0, 1200) } };
      }
    }
    const model = configured?.model ?? demoModel(fixtureCall ? [] : fixtureSections(source.body), {
      call: fixtureCall, delay: process.env.BOTBOT_TEST_MODEL_DELAY ? Number(process.env.BOTBOT_TEST_MODEL_DELAY) : undefined,
      interrupt: source.body.startsWith("/fixture-interrupt"),
    });
    const modelSignal = AbortSignal.any([signal, AbortSignal.timeout(configured?.timeoutMs ?? 60_000)]);
    if (tokens(system) + tokens(transcript) + toolTokens + outputTokens > contextWindow) {
      throw new NeedsAttention("当前材料超过模型上下文额度，请缩短请求或选择更大的模型窗口。");
    }
    const modelMessages = parts.length && sourceText !== undefined
      ? transcript.map((entry, index): ModelMessage => index === sourceIndex
        ? { role: "user", content: [{ type: "text", text: sourceText }, ...parts] } : entry)
      : transcript;
    const checkpoint = await db.query.checkpoints.findFirst({ where: and(eq(checkpoints.taskId, task.id), eq(checkpoints.step, step)) })
      ?? await runModelStep(task, step, modelReplyOptions(model, soulTool ?? available, system, modelMessages, modelSignal, outputTokens,
        configured?.providerOptions, soulOnly ? appendSoul : receiptOnly ? receiptTool : undefined),
        remote, configured?.apiKey, configured?.publicSummary);
    const pending = await readCalls(task.id, step);
    if (!pending.length) {
      await finish(boss, task, "succeeded", undefined, { id: checkpoint.messageId, text: checkpoint.text });
      return;
    }
    const deliveries = pending.filter(call => isArtifactTool(call.name));
    if (deliveries.length > 1) throw new NeedsAttention("一次回复可发布一件产物，请分别请求。");
    const receipts = pending.filter(call => call.name === receiptTool);
    if (receipts.length > 1) throw new NeedsAttention("每个角色只提交一份协作回执。");
    for (const call of pending) {
      signal.throwIfAborted();
      if (call.state === "succeeded" || call.state === "denied") continue;
      if (isArtifactTool(call.name) || call.name === receiptTool) continue;
      const external = remote.find(entry => entry.alias === call.name);
      if (external) {
        const action = await prepareRemote(task, call.id, external);
        if (action === "wait") return;
        if (action === "unknown") throw new NeedsAttention("上次 MCP 写操作结果不明，请查看远程系统状态。");
        if (action === "execute") {
          const parsed = remoteToolInput.parse({ name: external.name, input: call.args });
          const text = await callRemote(task, call.name, parsed.input, signal).catch((error: unknown) => {
            if (signal.aborted || error instanceof HttpError) throw error;
            throw new NeedsAttention(external.readOnly ? "MCP 只读调用失败。" : "MCP 写操作结果不明，请查看远程系统状态。");
          });
          const result = await publicRemoteResult(external, call.args, text);
          await db.transaction(async tx => {
            await checkRun(tx, task);
            await tx.update(toolCalls).set({ state: "succeeded", output: { text }, updatedAt: new Date() }).where(eq(toolCalls.id, call.id));
            await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id: call.id, state: "succeeded" }),
              ...(result ? [activityEvent({ kind: "public_tool_result", id: call.id, result })] : []), {
              type: EventType.TOOL_CALL_RESULT, messageId: call.id + "-result", toolCallId: call.id, role: "tool", content: "调用已完成",
            }]);
          });
        }
      } else if (call.name.startsWith("mcp_")) {
        throw new NeedsAttention("MCP 连接已被停用。");
      } else {
        await executeLocalTool(task, call.id);
      }
      testCrash("tool");
    }
    if (deliveries[0]) {
      await emit(task, activityEvent({ kind: "tool", id: deliveries[0].id, state: "started" }));
      await deliverArtifact(boss, task, deliveries[0], signal);
      return;
    }
    if (receipts[0]) {
      await finishReceipt(boss, task, receipts[0], checkpoint.text);
      return;
    }
    const results = await readCalls(task.id, step);
    if (soulOnly) {
      const result = results.find(call => call.name === appendSoul && call.state === "succeeded")?.output as { text: string; rule: string } | undefined;
      if (!result) throw new NeedsAttention("SOUL.md 未保存，请重试。");
      await finish(boss, task, "succeeded", undefined, { id: checkpoint.messageId, text: result.text + "\n\n- " + result.rule });
      return;
    }
    transcript.push({
      role: "assistant",
      content: [
        ...(checkpoint.text ? [{ type: "text" as const, text: checkpoint.text }] : []),
        ...results.map(call => ({ type: "tool-call" as const, toolCallId: call.modelId, toolName: call.name, input: call.args })),
      ],
    }, {
      role: "tool",
      content: results.map(call => ({
        type: "tool-result", toolCallId: call.modelId, toolName: call.name,
        output: { type: "text", value: JSON.stringify(call.output) },
      })),
    });
  }
  await finish(boss, task, "needs_attention", "已达到任务的模型步数上限。");
}

export async function runJob(boss: PgBoss, job: Job<JobData>) {
  const task = await claim(boss, job.data, job.id);
  if (!task) return;
  const guard = guardTask(task, job.signal);
  try {
    if (task.state === "cancel_requested") throw new Cancelled();
    if (task.options.deliverySourceId) await retryArtifactDelivery(boss, task, guard.signal);
    else if (job.data.stage === "slides") await generateSlides(boss, task, guard.signal);
    else if (task.options.artifact === "slide_deck") await scheduleSlides(boss, task);
    else await execute(task, guard.signal, boss);
  } catch (error) {
    if (error instanceof StaleRun || job.signal.aborted) return;
    const cause = guard.signal.aborted ? guard.signal.reason : error;
    if (cause instanceof StaleRun) return;
    const failedDelivery = cause instanceof ArtifactStorageError;
    const state = cause instanceof Cancelled || (cause instanceof HttpError && cause.status === 404) ? "cancelled"
      : cause instanceof NeedsAttention || cause instanceof HttpError || failedDelivery ? "needs_attention" : "failed";
    const detail = cause instanceof HttpError || cause instanceof NeedsAttention || cause instanceof ProviderStreamError || cause instanceof ArtifactStorageError
      ? cause.message : "流或工具未完成，请重新发送。";
    if (state === "failed") console.warn("Agent task incomplete", { taskId: task.id, runId: task.runId });
    await finish(boss, task, state, detail, undefined, failedDelivery).catch(failure => { if (!(failure instanceof StaleRun)) throw failure; });
  } finally {
    guard.close();
  }
}
