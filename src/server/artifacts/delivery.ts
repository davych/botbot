import type { PgBoss } from "pg-boss";
import { toolCalls } from "../db/schema";
import { checkRun, NeedsAttention, type RunningTask } from "../agent/state";
import { publishArtifact, revisionBase } from "../services/artifacts";
import { artifactTools, isArtifactTool, type ArtifactContent } from "@/shared/contracts/artifacts";
import { scheduleSlides } from "./generate";
import { finishDelivery } from "./ready";

export async function deliverArtifact(boss: PgBoss, task: RunningTask, call: typeof toolCalls.$inferSelect, signal: AbortSignal) {
  if (!isArtifactTool(call.name)) throw new Error("Unknown artifact tool");
  const baseId = artifactTools[call.name].inputSchema.parse(call.args).baseVersionId ?? task.options.baseVersionId;
  if (task.options.baseVersionId && baseId !== task.options.baseVersionId) {
    throw new NeedsAttention("请基于消息中引用的版本继续修订。");
  }
  if (baseId) await revisionBase(task.actorId, task.threadId, baseId);
  if (call.name === "create_presentation") {
    const { requirements } = artifactTools.create_presentation.inputSchema.parse(call.args);
    await scheduleSlides(boss, task, { ...task.options, baseVersionId: baseId, requirements });
    return;
  }
  const content: ArtifactContent = call.name === "create_document"
    ? { kind: "document", spec: artifactTools.create_document.inputSchema.parse(call.args).spec }
    : { kind: "table", spec: artifactTools.create_table.inputSchema.parse(call.args).spec };
  await publishArtifact({
    actorId: task.actorId, threadId: task.threadId, taskId: task.id, baseId, expectedCurrentId: task.options.baseCurrentId,
    storageId: task.storageVersionId ?? undefined,
    content, signal, guard: async tx => { await checkRun(tx, task); },
    committed: (tx, publication) => finishDelivery(tx, boss, task, publication, call.id),
  });
}
