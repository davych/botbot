import { randomUUID } from "node:crypto";
import { EventType } from "@ag-ui/core";
import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Transaction } from "../db";
import { db } from "../db";
import { slideDrafts, tasks, toolCalls } from "../db/schema";
import { checkRun, finishInTransaction, saveEvents, type RunningTask } from "../agent/state";
import type { Publication } from "@/shared/contracts/artifacts";
import { activityEvent } from "@/shared/contracts/activity";

export async function markArtifactUpload(task: RunningTask, validated?: { id: string; screenshotHash: string }) {
  await db.transaction(async tx => {
    const current = await checkRun(tx, task);
    if (validated) await tx.update(slideDrafts).set({ screenshotHash: validated.screenshotHash, checks: [] }).where(eq(slideDrafts.id, validated.id));
    if (current.deliveryStatus === "uploading") return;
    await tx.update(tasks).set({ deliveryStatus: "uploading", updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await saveEvents(tx, task.id, [activityEvent({ kind: "delivery", state: "uploading" })]);
  });
}

export async function finishDelivery(tx: Transaction, boss: PgBoss, task: RunningTask, publication: Publication, callId?: string, handoff?: string) {
  const id = randomUUID();
  const text = "《" + publication.title + "》已就绪。" + (handoff ? "\n\n" + handoff : "");
  if (callId) {
    await tx.update(toolCalls).set({ state: "succeeded", output: { publication }, updatedAt: new Date() }).where(eq(toolCalls.id, callId));
    await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id: callId, state: "succeeded" }), {
      type: EventType.TOOL_CALL_RESULT, messageId: callId + "-result", toolCallId: callId, role: "tool", content: "产物已就绪",
    }]);
  }
  await saveEvents(tx, task.id, [
    { type: EventType.TEXT_MESSAGE_START, messageId: id, role: "assistant" },
    { type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: text },
    { type: EventType.TEXT_MESSAGE_END, messageId: id },
    { type: EventType.CUSTOM, name: "botbot.artifact.ready.v1", value: {
      artifactId: publication.id, artifactVersionId: publication.versionId, title: publication.title, status: "ready",
    } },
  ]);
  await finishInTransaction(tx, boss, task, "succeeded", undefined, { id, text });
}
