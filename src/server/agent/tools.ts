import { EventType } from "@ag-ui/core";
import { jsonSchema, tool, type ToolSet } from "ai";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { botTools, taskNotes, toolCalls } from "../db/schema";
import { checkRun, saveEvents, type RunningTask } from "./state";
import type { ScopedTool } from "../mcp/config";

const noteInput = z.object({ note: z.string().trim().min(1).max(1500) }).strict();
export const builtInTools = {
  record_task_note: { label: "整理需求", description: "把这个任务的明确要求或已作决定记入当前会话。", inputSchema: noteInput },
} as const;

export async function toolsFor(task: RunningTask, demo: boolean, remote: ScopedTool[]): Promise<ToolSet> {
  const ids = task.botVersionId ? await db.select({ id: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, task.botVersionId)) : [];
  const allow = new Set(ids.map(row => row.id));
  if (demo) allow.add("record_task_note");
  const declared: ToolSet = {};
  for (const [id, definition] of Object.entries(builtInTools)) {
    if (allow.has(id)) declared[id] = tool({ description: definition.description, inputSchema: definition.inputSchema });
  }
  for (const entry of remote) {
    declared[entry.alias] = tool({ description: entry.description, inputSchema: jsonSchema(entry.inputSchema) });
  }
  return declared;
}

export async function readCalls(taskId: string, step: number) {
  return db.select().from(toolCalls).where(and(eq(toolCalls.taskId, taskId), eq(toolCalls.step, step))).orderBy(asc(toolCalls.position));
}

export async function executeLocalTool(task: RunningTask, id: string) {
  await db.transaction(async tx => {
    await checkRun(tx, task);
    const call = await tx.query.toolCalls.findFirst({ where: eq(toolCalls.id, id) });
    if (!call || call.taskId !== task.id || !["pending", "started"].includes(call.state)) return;
    if (call.name !== "record_task_note") throw new Error("Tool was not registered");
    const { note } = noteInput.parse(call.args);
    await tx.insert(taskNotes).values({ callId: call.id, threadId: task.threadId, note }).onConflictDoNothing();
    const output = { text: "需求已读取", note };
    await tx.update(toolCalls).set({ state: "succeeded", output, updatedAt: new Date() }).where(eq(toolCalls.id, call.id));
    await saveEvents(tx, task.id, [{
      type: EventType.TOOL_CALL_RESULT, messageId: call.id + "-result", toolCallId: call.id,
      role: "tool", content: output.text,
    }]);
  });
}
