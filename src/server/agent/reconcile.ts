import { EventType } from "@ag-ui/core";
import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { db } from "../db";
import { agentRuns, toolApprovals, tasks } from "../db/schema";
import { queueName } from "../queue";
import { channelEvent } from "../services/channel-events";
import { lockThread, nextTask, saveEvents } from "./state";

export async function reconcile(boss: PgBoss) {
  const outdated = await db.select().from(tasks).where(and(
    inArray(tasks.state, ["running", "waiting_tool", "cancel_requested", "queued"]),
    isNotNull(tasks.jobId), lt(tasks.updatedAt, new Date(Date.now() - 30_000)),
  )).orderBy(tasks.updatedAt).limit(24);
  for (const row of outdated) {
    const job = await boss.getJobById(queueName, row.jobId!);
    if (job && !["failed", "cancelled", "completed"].includes(job.state)) continue;
    await db.transaction(async tx => {
      await lockThread(tx, row.threadId);
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, row.id)).for("update");
      if (row.jobId !== current.jobId || row.state !== current.state) return;
      const state = current.state === "cancel_requested" ? "cancelled" : "failed";
      const detail = state === "cancelled" ? "任务已停止。" : "Worker 作业未完成，请重新发送。";
      await tx.update(tasks).set({ state, detail, updatedAt: new Date() }).where(eq(tasks.id, row.id));
      if (current.runId) await tx.update(agentRuns).set({ state, updatedAt: new Date() }).where(eq(agentRuns.id, current.runId));
      await saveEvents(tx, row.id, [{ type: EventType.RUN_ERROR, code: state, message: detail }]);
      await channelEvent(tx, row.threadId, { kind: "task", id: row.id, state });
      await nextTask(boss, tx, row.threadId);
    });
  }

  const expired = await db.select({ approvalId: toolApprovals.id, taskId: tasks.id, threadId: tasks.threadId }).from(toolApprovals)
    .innerJoin(tasks, eq(toolApprovals.taskId, tasks.id)).where(and(eq(tasks.state, "waiting_approval"),
      eq(toolApprovals.state, "pending"), lt(toolApprovals.expiresAt, new Date()))).limit(24);
  for (const row of expired) {
    await db.transaction(async tx => {
      await lockThread(tx, row.threadId);
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, row.taskId)).for("update");
      if (current.state !== "waiting_approval") return;
      const [approval] = await tx.update(toolApprovals).set({ state: "denied", updatedAt: new Date() })
        .where(and(eq(toolApprovals.id, row.approvalId), eq(toolApprovals.state, "pending"))).returning();
      if (!approval) return;
      const detail = "工具审批已过期。";
      await tx.update(tasks).set({ state: "needs_attention", detail, updatedAt: new Date() }).where(eq(tasks.id, row.taskId));
      await saveEvents(tx, row.taskId, [{ type: EventType.RUN_ERROR, code: "approval_expired", message: detail }]);
      await channelEvent(tx, row.threadId, { kind: "task", id: row.taskId, state: "needs_attention" });
      await nextTask(boss, tx, row.threadId);
    });
  }
}
