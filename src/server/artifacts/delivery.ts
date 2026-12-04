import { and, desc, eq, isNotNull } from "drizzle-orm";
import { EventType } from "@ag-ui/core";
import type { PgBoss } from "pg-boss";
import { db } from "../db";
import { slideDrafts, toolCalls } from "../db/schema";
import { checkRun, emit, NeedsAttention, type RunningTask } from "../agent/state";
import { publishArtifact, publishSpec, revisionBase } from "../services/artifacts";
import { resolveBotScope } from "../services/bot-scope";
import { artifactTools, isArtifactTool } from "@/shared/contracts/artifacts";
import { scheduleSlides } from "./generate";
import { finishDelivery, markArtifactUpload } from "./ready";

export async function deliverArtifact(boss: PgBoss, task: RunningTask, call: typeof toolCalls.$inferSelect, signal: AbortSignal) {
  if (!isArtifactTool(call.name)) throw new Error("Unknown artifact tool");
  const input = call.name === "create_document" ? { kind: "document" as const, ...artifactTools.create_document.inputSchema.parse(call.args) }
    : call.name === "create_table" ? { kind: "table" as const, ...artifactTools.create_table.inputSchema.parse(call.args) }
    : { kind: "slide_deck" as const, ...artifactTools.create_presentation.inputSchema.parse(call.args) };
  const baseId = input.baseVersionId ?? task.options.baseVersionId;
  if (task.options.baseVersionId && baseId !== task.options.baseVersionId) {
    throw new NeedsAttention("请基于消息中引用的版本继续修订。");
  }
  if (baseId) await revisionBase(await resolveBotScope(task.actorId, task.threadId, task.botId), baseId);
  if (input.kind === "slide_deck") {
    await scheduleSlides(boss, task, { ...task.options, baseVersionId: baseId, requirements: input.requirements });
    return;
  }
  await markArtifactUpload(task);
  await publishArtifact({
    actorId: task.actorId, threadId: task.threadId, taskId: task.id, baseId, expectedCurrentId: task.options.baseCurrentId,
    storageId: task.storageVersionId ?? undefined,
    content: input, signal, guard: async tx => { await checkRun(tx, task); },
    committed: (tx, publication) => finishDelivery(tx, boss, task, publication, call.id, input.handoff),
  });
}

export async function retryArtifactDelivery(boss: PgBoss, task: RunningTask, signal: AbortSignal) {
  if (!task.options.deliverySourceId) throw new NeedsAttention("找不到已生成的文件。");
  const [draft, call] = await Promise.all([
    db.query.slideDrafts.findFirst({ where: and(eq(slideDrafts.taskId, task.options.deliverySourceId), isNotNull(slideDrafts.spec),
      isNotNull(slideDrafts.screenshotHash)), orderBy: desc(slideDrafts.attempt) }),
    db.query.toolCalls.findFirst({ where: eq(toolCalls.taskId, task.id) }),
  ]);
  if (call && isArtifactTool(call.name)) {
    await emit(task, { type: EventType.TOOL_CALL_START, toolCallId: call.id, toolCallName: artifactTools[call.name].label },
      { type: EventType.TOOL_CALL_END, toolCallId: call.id });
  }
  if (draft?.spec) {
    await markArtifactUpload(task);
    await publishSpec({
      actorId: task.actorId, threadId: task.threadId, taskId: task.id, spec: draft.spec, signal,
      baseId: task.options.baseVersionId, expectedCurrentId: task.options.baseCurrentId,
      guard: async tx => { await checkRun(tx, task); },
      committed: (tx, publication) => finishDelivery(tx, boss, task, publication, call?.id),
    });
    return;
  }
  if (!call || !isArtifactTool(call.name) || call.name === "create_presentation") throw new NeedsAttention("找不到可以保存的文件内容。");
  await deliverArtifact(boss, task, call, signal);
}
