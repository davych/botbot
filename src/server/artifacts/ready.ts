import { randomUUID } from "node:crypto";
import { EventType } from "@ag-ui/core";
import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Transaction } from "../db";
import { toolCalls } from "../db/schema";
import { finishInTransaction, saveEvents, type RunningTask } from "../agent/state";
import type { Publication } from "@/shared/contracts/artifacts";
import { activityEvent } from "@/shared/contracts/activity";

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
