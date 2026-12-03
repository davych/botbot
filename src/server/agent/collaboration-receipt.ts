import { randomUUID } from "node:crypto";
import { EventType } from "@ag-ui/core";
import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { activityEvent } from "@/shared/contracts/activity";
import { collaborationReceipt, receiptTool } from "@/shared/contracts/collaboration";
import { db } from "../db";
import { toolCalls } from "../db/schema";
import { checkRun, finishInTransaction, NeedsAttention, saveEvents, type RunningTask } from "./state";

export async function finishReceipt(boss: PgBoss, task: RunningTask, call: typeof toolCalls.$inferSelect, preamble: string) {
  const result = collaborationReceipt.safeParse(call.args);
  if (!result.success || !task.collaborationRole || task.collaborationRole === "lead" || call.name !== receiptTool) {
    throw new NeedsAttention("无法记录这一步的协作回执，请更改指派后重试。");
  }
  const receipt = result.data;
  const id = randomUUID();
  const findings = receipt.findings.map(point => "- " + point).join("\n");
  const text = [receipt.summary, findings, receipt.details, preamble.trim()].filter(Boolean).join("\n\n");
  await db.transaction(async tx => {
    await checkRun(tx, task);
    await tx.update(toolCalls).set({ state: "succeeded", output: { receipt }, updatedAt: new Date() })
      .where(and(eq(toolCalls.id, call.id), eq(toolCalls.taskId, task.id)));
    await saveEvents(tx, task.id, [
      activityEvent({ kind: "tool", id: call.id, state: "succeeded" }),
      activityEvent({ kind: "collaboration_receipt", summary: receipt.summary }),
      { type: EventType.TOOL_CALL_RESULT, messageId: call.id + "-result", toolCallId: call.id, role: "tool", content: "协作回执已记录" },
      { type: EventType.TEXT_MESSAGE_START, messageId: id, role: "assistant" },
      { type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: text },
      { type: EventType.TEXT_MESSAGE_END, messageId: id },
    ]);
    await finishInTransaction(tx, boss, task, "succeeded", undefined, { id, text });
  });
}
