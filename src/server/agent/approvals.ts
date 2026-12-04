import { EventType } from "@ag-ui/core";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { agentRuns, auditEvents, toolApprovals, toolCalls, tasks } from "../db/schema";
import { HttpError } from "../dal";
import { webQueue } from "../queue";
import { channelEvent } from "../services/channel-events";
import { checkRun, lockThread, nextTask, requireTaskAccess, saveEvents, type RunningTask } from "./state";
import { activityEvent } from "@/shared/contracts/activity";
import { mcpApprovalPreview } from "@/shared/contracts/mcp";
import { callPreview, type ScopedTool } from "../mcp/config";

export async function prepareRemote(task: RunningTask, callId: string, tool: ScopedTool) {
  return db.transaction(async tx => {
    await checkRun(tx, task);
    const call = await tx.query.toolCalls.findFirst({ where: eq(toolCalls.id, callId) });
    if (!call || call.taskId !== task.id || call.name !== tool.alias || ["succeeded", "denied"].includes(call.state)) return "done" as const;
    if (tool.readOnly) {
      await tx.update(toolCalls).set({ state: "started", updatedAt: new Date() }).where(eq(toolCalls.id, callId));
      await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id: callId, state: "started" }),
        activityEvent({ kind: "approval_preview", id: callId, preview: await callPreview(tool, call.args) })]);
      return "execute" as const;
    }
    if (call.state === "started") return "unknown" as const;
    const existing = await tx.query.toolApprovals.findFirst({ where: eq(toolApprovals.callId, call.id) });
    if (existing?.state === "approved") {
      await tx.update(toolCalls).set({ state: "started", updatedAt: new Date() }).where(eq(toolCalls.id, callId));
      await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id: callId, state: "started" })]);
      return "execute" as const;
    }
    if (existing?.state === "denied") return "done" as const;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
    const approval = existing ?? (await tx.insert(toolApprovals).values({ taskId: task.id, callId: call.id, expiresAt,
      preview: mcpApprovalPreview.parse(await callPreview(tool, call.args)),
    }).returning())[0];
    const preview = mcpApprovalPreview.safeParse(approval.preview).data;
    await tx.update(toolCalls).set({ state: "waiting_approval", updatedAt: new Date() }).where(eq(toolCalls.id, call.id));
    await tx.update(tasks).set({ state: "waiting_approval", updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await tx.update(agentRuns).set({ state: "waiting_approval", updatedAt: new Date() }).where(eq(agentRuns.id, task.runId));
    await saveEvents(tx, task.id, [
      activityEvent({ kind: "tool", id: callId, state: "waiting_approval" }),
      ...(preview ? [activityEvent({ kind: "approval_preview", id: callId, preview })] : []),
      { type: EventType.STATE_SNAPSHOT, snapshot: { taskId: task.id, state: "waiting_approval" } },
      {
        type: EventType.RUN_FINISHED, threadId: task.threadId, runId: task.runId,
        outcome: { type: "interrupt", interrupts: [{
          id: approval.id, reason: "tool_call", message: "确认执行 " + tool.name, toolCallId: call.id, expiresAt: approval.expiresAt.toISOString(),
        }] },
      },
    ]);
    await channelEvent(tx, task.threadId, { kind: "task", id: task.id, state: "waiting_approval" });
    return "wait" as const;
  });
}

async function actorTask(actorId: string, taskId: string) {
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.actorId, actorId)) });
  if (!task) throw new HttpError(404, "找不到可审批的任务。");
  await requireTaskAccess(task);
  return task;
}

export async function approvals(actorId: string, taskId: string) {
  const task = await actorTask(actorId, taskId);
  if (task.state !== "waiting_approval") return [];
  const rows = await db.select({
    id: toolApprovals.id, expiresAt: toolApprovals.expiresAt, name: toolCalls.name, preview: toolApprovals.preview,
  }).from(toolApprovals).innerJoin(toolCalls, eq(toolApprovals.callId, toolCalls.id))
    .where(and(eq(toolApprovals.taskId, taskId), eq(toolApprovals.state, "pending")));
  return rows.map(({ preview: stored, ...row }) => {
    const preview = mcpApprovalPreview.safeParse(stored).data;
    return { ...row, name: preview?.operation ?? row.name.replace(/^mcp_[0-9a-f]{16}_/, ""), preview };
  });
}

export async function respond(actorId: string, taskId: string, approvalId: string, approved: boolean, idempotent = false) {
  const task = await actorTask(actorId, taskId);
  const boss = await webQueue();
  return db.transaction(async tx => {
    await lockThread(tx, task.threadId);
    await requireTaskAccess(task, tx);
    const [current] = await tx.select().from(tasks).where(eq(tasks.id, task.id)).for("update");
    const [approval] = await tx.select().from(toolApprovals).where(and(
      eq(toolApprovals.id, approvalId), eq(toolApprovals.taskId, task.id),
    )).for("update");
    const state = approved ? "approved" : "denied";
    if (approval && idempotent && approval.state === state) return { state: current.state };
    if (!approval || current.state !== "waiting_approval" || approval.state !== "pending") throw new HttpError(409, "该审批已处理。");
    if (Date.now() >= approval.expiresAt.getTime() && approved) throw new HttpError(409, "审批已过期，可以拒绝或停止任务。");
    await tx.update(toolApprovals).set({ state, updatedAt: new Date() }).where(eq(toolApprovals.id, approval.id));
    const denied = { text: "任务发起人拒绝了此工具操作。" };
    await tx.update(toolCalls).set({ state: approved ? "pending" : "denied", output: approved ? undefined : denied, updatedAt: new Date() })
      .where(eq(toolCalls.id, approval.callId));
    await saveEvents(tx, task.id, [activityEvent({ kind: "tool", id: approval.callId, state }),
      { type: EventType.STATE_SNAPSHOT, snapshot: { taskId: task.id, state: "queued" } }]);
    if (!approved) await saveEvents(tx, task.id, [{
      type: EventType.TOOL_CALL_RESULT, messageId: approval.callId + "-result", toolCallId: approval.callId, role: "tool", content: denied.text,
    }]);
    await tx.update(tasks).set({ state: "queued", jobId: null, startedAt: null, updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await tx.insert(auditEvents).values({ actorId, action: "tool." + state, subjectId: approval.id });
    await channelEvent(tx, task.threadId, { kind: "task", id: task.id, state: "queued" });
    await nextTask(boss, tx, task.threadId);
    return { state: "queued" };
  });
}
