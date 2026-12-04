import { EventType, type BaseEvent } from "@ag-ui/core";
import { z } from "zod";
import { mcpApprovalPreview, mcpPublicResult, type McpApprovalPreview, type McpPublicResult } from "./mcp";
import { roles, type CollaborationRole } from "./collaboration";

export const taskStates = ["queued", "running", "waiting_approval", "waiting_tool", "cancel_requested",
  "succeeded", "failed", "cancelled", "needs_attention"] as const;
export type TaskState = typeof taskStates[number];
export const terminalTask = (state: TaskState) => ["succeeded", "failed", "cancelled", "needs_attention"].includes(state);

const activityName = "botbot.task.activity.v1";
const toolStatus = z.enum(["pending", "started", "waiting_approval", "approved", "succeeded", "denied", "failed", "cancelled"]);
const skill = z.object({ id: z.uuid(), name: z.string().max(80), version: z.number().int().positive() });
const activity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("model"), step: z.number().int().nonnegative().optional() }),
  z.object({ kind: z.literal("collaboration"), version: z.number().int().positive(), role: z.enum(roles),
    receipts: z.array(z.uuid()).max(4) }),
  z.object({ kind: z.literal("collaboration_receipt"), summary: z.string().max(240) }),
  z.object({ kind: z.literal("delivery"), state: z.enum(["uploading", "failed", "ready"]) }),
  z.object({ kind: z.literal("skills"), skills: z.array(skill).max(10) }),
  z.object({ kind: z.literal("summary"), id: z.string().max(200), delta: z.string().max(2000) }),
  z.object({ kind: z.literal("tool"), id: z.string(), state: toolStatus }),
  z.object({ kind: z.literal("approval_preview"), id: z.uuid(), preview: mcpApprovalPreview }),
  z.object({ kind: z.literal("public_tool_result"), id: z.uuid(), result: mcpPublicResult }),
]);

export type ProgressTool = { id: string; name: string; state: z.infer<typeof toolStatus>; approval?: boolean; preview?: McpApprovalPreview;
  result?: McpPublicResult; decision?: { id: string; state: "pending" | "approved" | "denied"; expiresAt: string } };
export type TaskProgress = {
  seq: number;
  state: TaskState;
  model: boolean;
  modelStep?: number;
  collaboration?: { version: number; role: CollaborationRole; receipts: string[] };
  receiptSummary?: string;
  delivery?: "uploading" | "failed" | "ready";
  skills?: z.infer<typeof skill>[];
  summaries: { id: string; text: string; step?: number }[];
  tools: ProgressTool[];
  text?: { id: string; body: string };
};
export type Execution = {
  id: string; messageId: string; actorId: string; botId?: string | null; botName?: string | null;
  replyId?: string; retryOf?: string | null; canRetry: boolean; canRegenerate?: boolean; regenerated?: boolean; detail?: string | null;
  remoteOutcomeUnknown?: boolean;
  collaborationRole?: CollaborationRole | null;
  deliveryRetry?: boolean;
  canRetryDelivery?: boolean;
  usage?: TokenUsage;
  model?: { name: string; modelId: string; provider: string; modelVersion: number; providerVersion: number; used: boolean };
  progress: TaskProgress;
};

export type TokenAmount = { reported: number | null; estimated: number | null; missing: number };
export type TokenUsage = { input: TokenAmount; output: TokenAmount };

export function activityEvent(value: z.infer<typeof activity>): BaseEvent {
  return { type: EventType.CUSTOM, name: activityName, value: activity.parse(value) };
}

export function initialProgress(state: TaskState): TaskProgress {
  return { seq: 0, state, model: false, summaries: [], tools: [] };
}

export function applyTaskEvent(progress: TaskProgress, seq: number, base: BaseEvent): TaskProgress {
  if (seq <= progress.seq) return progress;
  // Only the fields belonging to the recognized event shape enter the reply projection.
  const event = base as BaseEvent & {
    messageId?: string; delta?: string; toolCallId?: string; toolCallName?: string; snapshot?: { state?: TaskState };
    code?: string; outcome?: { type?: string }; name?: string; value?: unknown;
  };
  const next = { ...progress, seq };
  switch (event.type) {
    case EventType.RUN_STARTED:
      next.text = undefined;
      next.model = false;
      break;
    case EventType.RUN_FINISHED:
      next.state = event.outcome?.type === "interrupt" ? "waiting_approval"
        : event.outcome?.type === "cancelled" ? "cancelled" : "succeeded";
      break;
    case EventType.RUN_ERROR:
      next.state = event.code === "cancelled" ? "cancelled"
        : event.code === "needs_attention" || event.code === "approval_expired" ? "needs_attention" : "failed";
      break;
    case EventType.STATE_SNAPSHOT:
      if (event.snapshot?.state && taskStates.includes(event.snapshot.state)) next.state = event.snapshot.state;
      break;
    case EventType.TEXT_MESSAGE_START:
      if (event.messageId) next.text = { id: event.messageId, body: "" };
      break;
    case EventType.TEXT_MESSAGE_CONTENT:
      if (next.text && next.text.id === event.messageId && event.delta) next.text = { ...next.text, body: next.text.body + event.delta };
      break;
    case EventType.REASONING_MESSAGE_CONTENT:
      if (event.messageId && event.delta) next.summaries = appendSummary(next.summaries, event.messageId, event.delta, next.modelStep);
      break;
    case EventType.TOOL_CALL_START:
      if (event.toolCallId && event.toolCallName && !next.tools.some(tool => tool.id === event.toolCallId)) {
        next.tools = [...next.tools, { id: event.toolCallId, name: event.toolCallName.slice(0, 100), state: "pending" }];
      }
      break;
    case EventType.TOOL_CALL_RESULT:
      // Older tasks predate the activity events. Their result text is private.
      next.tools = next.tools.map(tool => tool.id === event.toolCallId && tool.state === "pending" ? { ...tool, state: "succeeded" } : tool);
      break;
    case EventType.CUSTOM: {
      if (event.name !== activityName) break;
      const parsed = activity.safeParse(event.value);
      if (!parsed.success) break;
      const item = parsed.data;
      switch (item.kind) {
        case "model":
          next.model = true;
          next.modelStep = item.step;
          if (item.step === 0) next.summaries = [];
          else if (item.step !== undefined) next.summaries = next.summaries.filter(row => row.step !== item.step);
          break;
        case "collaboration":
          next.collaboration = { version: item.version, role: item.role, receipts: item.receipts };
          break;
        case "collaboration_receipt":
          next.receiptSummary = item.summary;
          break;
        case "delivery": next.delivery = item.state; break;
        case "skills": next.skills = item.skills; break;
        case "tool": next.tools = next.tools.map(tool => tool.id === item.id ? {
          ...tool, state: item.state, approval: tool.approval || item.state === "waiting_approval",
        } : tool); break;
        case "approval_preview": next.tools = next.tools.map(tool => tool.id === item.id ? { ...tool, preview: item.preview } : tool); break;
        case "public_tool_result": next.tools = next.tools.map(tool => tool.id === item.id ? { ...tool, result: item.result } : tool); break;
        case "summary": next.summaries = appendSummary(next.summaries, item.id, item.delta, next.modelStep); break;
      }
      break;
    }
  }
  return next;
}

function appendSummary(summaries: TaskProgress["summaries"], id: string, text: string, step?: number) {
  const remaining = 2000 - summaries.reduce((size, row) => size + row.text.length, 0);
  const delta = text.slice(0, Math.max(0, remaining));
  if (!delta) return summaries;
  return summaries.some(row => row.id === id)
    ? summaries.map(row => row.id === id ? { ...row, text: row.text + delta } : row)
    : [...summaries, { id, text: delta, step }];
}

export function publicToolEvent(event: BaseEvent): BaseEvent {
  if (event.type === EventType.TOOL_CALL_ARGS) {
    const { toolCallId } = event as BaseEvent & { toolCallId: string };
    return { type: event.type, toolCallId, delta: "{}" };
  }
  if (event.type === EventType.TOOL_CALL_RESULT) {
    const { toolCallId, messageId } = event as BaseEvent & { toolCallId: string; messageId: string };
    return { type: event.type, toolCallId, messageId, role: "tool", content: "调用已处理" };
  }
  if (event.type === EventType.CUSTOM) {
    const { name, value } = event as BaseEvent & { name: string; value: unknown };
    if (name === activityName) return { type: event.type, name, value: activity.safeParse(value).data ?? null };
  }
  return event;
}
