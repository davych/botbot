import { EventType } from "@ag-ui/core";
import { jsonSchema, tool, type ToolSet } from "ai";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { botTools, taskNotes, toolCalls } from "../db/schema";
import { checkRun, emit, saveEvents, type RunningTask } from "./state";
import { activityEvent } from "@/shared/contracts/activity";
import type { ScopedTool } from "../mcp/config";
import { artifactTools } from "@/shared/contracts/artifacts";
import { collaborationReceipt, receiptTool } from "@/shared/contracts/collaboration";
import { revisionBase } from "../services/artifacts";
import { resolveBotScope } from "../services/bot-scope";

const noteInput = z.object({ note: z.string().trim().min(1).max(1500) }).strict();
export const builtInTools = {
  record_task_note: { label: "整理需求", description: "把这个任务的明确要求或已作决定记入当前会话。", inputSchema: noteInput },
} as const;

const readArtifactInput = z.object({ versionId: z.uuid() }).strict();

export async function toolsFor(task: RunningTask, demo: boolean, remote: ScopedTool[], canCreate: boolean, canRecordReceipt: boolean): Promise<ToolSet> {
  const ids = task.botVersionId ? await db.select({ id: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, task.botVersionId)) : [];
  const allow = new Set(ids.map(row => row.id));
  if (demo && !task.botId) allow.add("record_task_note");
  const declared: ToolSet = {};
  for (const [id, definition] of Object.entries(builtInTools)) {
    if (allow.has(id)) declared[id] = tool({ description: definition.description, inputSchema: definition.inputSchema });
  }
  for (const entry of remote) {
    declared[entry.alias] = tool({ description: entry.description, inputSchema: jsonSchema(entry.inputSchema) });
  }
  if (canRecordReceipt) declared[receiptTool] = tool({
    description: "把本角色的简短结论、可核对的要点和完整依据交给协作负责人。记录回执后结束本步骤。",
    inputSchema: collaborationReceipt,
  });
  if (canCreate) {
    for (const [name, definition] of Object.entries(artifactTools)) {
      declared[name] = tool({ description: definition.description, inputSchema: definition.inputSchema as z.ZodType<unknown> });
    }
    declared.read_artifact = tool({ description: "读取当前会话的指定产物版本，供回答和修订使用。", inputSchema: readArtifactInput });
  }
  return declared;
}

export async function readCalls(taskId: string, step: number) {
  return db.select().from(toolCalls).where(and(eq(toolCalls.taskId, taskId), eq(toolCalls.step, step))).orderBy(asc(toolCalls.position));
}

export async function executeLocalTool(task: RunningTask, id: string) {
  const pending = await db.query.toolCalls.findFirst({ where: and(eq(toolCalls.id, id), eq(toolCalls.taskId, task.id)) });
  if (!pending || !["pending", "started"].includes(pending.state)) return;
  await emit(task, activityEvent({ kind: "tool", id, state: "started" }));
  const reference = pending?.name === "read_artifact"
    ? await revisionBase(await resolveBotScope(task.actorId, task.threadId, task.botId), readArtifactInput.parse(pending.args).versionId) : undefined;
  await db.transaction(async tx => {
    await checkRun(tx, task);
    const call = await tx.query.toolCalls.findFirst({ where: eq(toolCalls.id, id) });
    if (!call || call.taskId !== task.id || !["pending", "started"].includes(call.state)) return;
    let output: { text: string; note?: string; reference?: unknown };
    if (reference) {
      output = { text: "已读取引用版本", reference: { kind: reference.kind, spec: reference.spec, versionId: reference.versionId } };
    } else {
      if (call.name !== "record_task_note") throw new Error("Tool was not registered");
      const { note } = noteInput.parse(call.args);
      await tx.insert(taskNotes).values({ callId: call.id, threadId: task.threadId, note }).onConflictDoNothing();
      output = { text: "需求已读取", note };
    }
    await tx.update(toolCalls).set({ state: "succeeded", output, updatedAt: new Date() }).where(eq(toolCalls.id, call.id));
    await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id, state: "succeeded" }), {
      type: EventType.TOOL_CALL_RESULT, messageId: call.id + "-result", toolCallId: call.id,
      role: "tool", content: output.text,
    }]);
  });
}
