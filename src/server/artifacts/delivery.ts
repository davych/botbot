import type { PgBoss } from "pg-boss";
import { toolCalls } from "../db/schema";
import { checkRun, NeedsAttention, type RunningTask } from "../agent/state";
import { publishArtifact, revisionBase } from "../services/artifacts";
import { artifactTools, isArtifactTool } from "@/shared/contracts/artifacts";
import { scheduleSlides } from "./generate";
import { finishDelivery } from "./ready";

export async function deliverArtifact(boss: PgBoss, task: RunningTask, call: typeof toolCalls.$inferSelect, signal: AbortSignal) {
  if (!isArtifactTool(call.name)) throw new Error("Unknown artifact tool");
  const input = call.name === "create_document" ? { kind: "document" as const, ...artifactTools.create_document.inputSchema.parse(call.args) }
    : call.name === "create_table" ? { kind: "table" as const, ...artifactTools.create_table.inputSchema.parse(call.args) }
    : { kind: "slide_deck" as const, ...artifactTools.create_presentation.inputSchema.parse(call.args) };
  const baseId = input.baseVersionId ?? task.options.baseVersionId;
  if (task.options.baseVersionId && baseId !== task.options.baseVersionId) {
    throw new NeedsAttention("请基于消息中引用的版本继续修订。");
  }
  if (baseId) await revisionBase(task.actorId, task.threadId, baseId);
  if (input.kind === "slide_deck") {
    await scheduleSlides(boss, task, { ...task.options, baseVersionId: baseId, requirements: input.requirements });
    return;
  }
  await publishArtifact({
    actorId: task.actorId, threadId: task.threadId, taskId: task.id, baseId, expectedCurrentId: task.options.baseCurrentId,
    storageId: task.storageVersionId ?? undefined,
    content: input, signal, guard: async tx => { await checkRun(tx, task); },
    committed: (tx, publication) => finishDelivery(tx, boss, task, publication, call.id, input.handoff),
  });
}
