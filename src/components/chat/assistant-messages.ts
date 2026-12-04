import { fromThreadMessageLike, type ThreadMessage, type ThreadMessageLike, type ToolCallMessagePartStatus } from "@assistant-ui/react";
import { terminalTask, type Execution, type ProgressTool, type TaskProgress } from "@/shared/contracts/activity";
import type { ChatAsset, MessageQuote } from "@/shared/contracts/chat";
import type { Publication } from "@/shared/contracts/artifacts";
import type { ReplyThread } from "@/shared/contracts/channels";

export type History = {
  id: string; role: "assistant" | "user"; body: string; authorName: string; authorId?: string | null; authorBotId?: string | null; createdAt?: string;
  publication?: Publication; clientId?: string | null; attachments?: ChatAsset[]; seq?: number;
  parentId?: string | null; feedback?: "positive" | "negative"; reply?: ReplyThread; editable?: boolean; quote?: MessageQuote | null;
};

export function toolStatus(tool: ProgressTool, state: TaskProgress["state"]): ToolCallMessagePartStatus {
  if (tool.state === "succeeded") return { type: "complete" };
  if (tool.state === "denied") return { type: "incomplete", reason: "other", error: "已拒绝，工具未执行。" };
  if (tool.state === "cancelled" || state === "cancelled") return { type: "incomplete", reason: "cancelled" };
  if (tool.state === "failed" || terminalTask(state)) return { type: "incomplete", reason: "error", error: "工具调用未完成。" };
  if (tool.state === "waiting_approval" && state === "waiting_approval") return { type: "requires-action", reason: "interrupt" };
  return { type: "running" };
}

type AssistantPart = Exclude<ThreadMessageLike["content"], string>[number];

function toolPart(tool: ProgressTool, progress: TaskProgress): AssistantPart {
  const preview = tool.preview;
  const target = preview && preview.kind !== "unavailable" ? `目标  合成记录 ${preview.target.recordId}` : undefined;
  const connection = preview?.connection && `连接  ${preview.connection.name}`;
  const fieldChange = preview?.kind === "round1_mark_checked" ? "字段变化  marked → true（标为已核对）" : undefined;
  const unavailable = preview?.kind === "unavailable" ? "此操作没有可展示的目标和字段变化。"
    : tool.approval && !preview ? "此任务未记录可展示的连接、目标和字段变化。" : undefined;
  const decision = tool.decision;
  const closed = decision?.state === "pending" && terminalTask(progress.state);
  const approval = decision && {
    id: decision.id, prompt: "批准后将执行此远程操作。",
    approved: decision.state === "pending" ? undefined : decision.state === "approved",
    resolution: closed ? (progress.state !== "cancelled" && Date.parse(decision.expiresAt) <= Date.now()
      ? "expired" as const : "cancelled" as const) : undefined,
  };
  // The fallback gets only the server's public projection. Raw inputs and results stay in the worker.
  return { type: "tool-call", toolCallId: tool.id, toolName: preview?.operation ?? tool.name, args: {},
    argsText: [connection, target, fieldChange, unavailable].filter(Boolean).join("\n"), approval,
    result: tool.result ?? (tool.state === "succeeded" ? tool.name === "整理需求" ? "需求已读取。" : "调用已完成。" : undefined),
    isError: tool.state === "failed" || tool.state === "denied",
  };
}

function assistant(execution: Execution, showEmptySkills: boolean, row?: History): ThreadMessage {
  const { progress, model } = execution;
  const id = row?.id ?? execution.id;
  const { skills, summaries, tools, text, state } = progress;
  const status = state === "succeeded" ? { type: "complete", reason: "stop" } as const
    : state === "cancelled" ? { type: "incomplete", reason: "cancelled" } as const
    : terminalTask(state) ? { type: "incomplete", reason: "error", error: execution.detail ?? "任务未完成。" } as const
    : state === "waiting_approval" ? { type: "requires-action", reason: "interrupt" } as const
    : { type: "running" } as const;
  const content: AssistantPart[] = [];
  if (model || progress.model) content.push({ type: "data", name: "botbot-model", data: { model, entered: progress.model } });
  if (skills && (skills.length || showEmptySkills)) content.push({ type: "data", name: "botbot-skills", data: skills });
  for (const summary of summaries) content.push({ type: "reasoning", text: summary.text });
  for (const tool of tools) content.push(toolPart(tool, progress));
  const body = row?.body ?? text?.body;
  if (body) content.push({ type: "text", text: body });
  if (row?.publication) content.push({ type: "data", name: "botbot-artifact", data: row.publication });
  return fromThreadMessageLike({ role: "assistant", id, status, content, createdAt: row?.createdAt ? new Date(row.createdAt) : undefined,
    metadata: { custom: { authorName: row?.authorName ?? execution.botName, authorBotId: row?.authorBotId ?? execution.botId,
      origin: row?.clientId?.startsWith("origin:"), dated: Boolean(row?.createdAt), reply: row?.reply, execution },
      submittedFeedback: row?.feedback ? { type: row.feedback } : undefined },
  }, id, status);
}

export function assistantMessages(history: History[], executions: Execution[]) {
  const output: ThreadMessage[] = [];
  const byMessage = new Map<string, Execution[]>();
  const byReply = new Map<string, Execution>();
  const botsWithSkills = new Set(executions.filter(row => row.progress.skills?.length).map(row => row.botId));
  for (const execution of executions) {
    if (execution.replyId) byReply.set(execution.replyId, execution);
    else {
      const group = byMessage.get(execution.messageId);
      if (group) group.push(execution);
      else byMessage.set(execution.messageId, [execution]);
    }
  }
  for (const row of history) {
    const execution = byReply.get(row.id);
    if (execution) output.push(assistant(execution, botsWithSkills.has(execution.botId), row));
    else output.push(fromThreadMessageLike({ id: row.id, role: row.role, createdAt: row.createdAt ? new Date(row.createdAt) : undefined,
      content: [{ type: "text", text: row.body }, ...(row.publication ? [{ type: "data" as const, name: "botbot-artifact", data: row.publication }] : [])],
      metadata: { custom: { authorName: row.authorName, authorId: row.authorId, authorBotId: row.authorBotId, attachments: row.attachments,
        origin: row.clientId?.startsWith("origin:"), dated: Boolean(row.createdAt),
        reply: row.reply, editable: row.editable, quote: row.quote ?? undefined },
        ...(row.role === "assistant" && row.feedback ? { submittedFeedback: { type: row.feedback } } : {}),
      },
    }, row.id, { type: "complete", reason: "stop" }));
    for (const execution of byMessage.get(row.id) ?? []) output.push(assistant(execution, botsWithSkills.has(execution.botId)));
  }
  return output;
}
