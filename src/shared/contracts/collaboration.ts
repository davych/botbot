import { z } from "zod";
import type { TaskState } from "./activity";

export const roles = ["proposal", "budget", "review", "lead"] as const;
export type CollaborationRole = typeof roles[number];
export const roleLabels: Record<CollaborationRole, string> = { proposal: "方案", budget: "预算", review: "审阅", lead: "交付负责人" };
export const receiptTool = "record_collaboration_receipt";
export const collaborationReceipt = z.object({
  summary: z.string().trim().min(1).max(240),
  findings: z.array(z.string().trim().min(1).max(500)).max(8),
  details: z.string().trim().max(12_000),
}).strict();
export const assignment = z.object({ botId: z.uuid(), role: z.enum(roles) });
export const collaborationInput = z.object({
  brief: z.string().trim().min(1).max(14_000), assignments: z.array(assignment).min(1).max(4),
}).superRefine(({ assignments }, context) => {
  if (new Set(assignments.map(item => item.botId)).size !== assignments.length) {
    context.addIssue({ code: "custom", path: ["assignments"], message: "每个 Bot 只能承担一个角色。" });
  }
  if (new Set(assignments.map(item => item.role)).size !== assignments.length || !assignments.some(item => item.role === "lead")) {
    context.addIssue({ code: "custom", path: ["assignments"], message: "每个角色只分配一次，并选择一位交付负责人。" });
  }
});
export type CollaborationInput = z.infer<typeof collaborationInput>;
export const collaborationAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("revise"), version: z.number().int().positive(), requestId: z.uuid(), brief: z.string().trim().min(1).max(14_000) }),
  z.object({ action: z.literal("reassign"), version: z.number().int().positive(), taskId: z.uuid(), botId: z.uuid() }),
  z.object({ action: z.literal("decide"), version: z.number().int().positive(), decision: z.enum(["accepted", "needs_changes"]) }),
]);

export type CollaborationStep = {
  id: string; botId: string; botName: string; role: CollaborationRole; state: TaskState; replacementOf: string | null;
  detail: string | null; messageId: string | null; result: string | null; updatedAt: string;
  model: string | null;
  receiptSummary?: string | null;
};
export type CollaborationSnapshot = {
  id: string; threadId: string; sourceId: string; canManage: boolean; version: number;
  revisions: { version: number; brief: string; requestMessageId: string; decision: "accepted" | "needs_changes" | null;
    createdAt: string; steps: CollaborationStep[] }[];
};
