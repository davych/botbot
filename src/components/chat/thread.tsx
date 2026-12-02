"use client";

import { useMemo, useState } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, fromThreadMessageLike, MessagePrimitive, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import { PlatformAgUiAgent } from "./platform-agent";

export type History = { id: string; role: "assistant" | "user"; body: string; authorName: string };
export type Active = { id: string; state: string };

export function Thread({ id, history, active }: { id: string; history: History[]; active: Active[] }) {
  const [error, setError] = useState("");
  const agent = useMemo(() => {
    const agent = new PlatformAgUiAgent({
      threadId: id,
      initialMessages: history.map(message => ({ id: message.id, role: message.role, content: message.body, name: message.authorName })),
    });
    agent.activeTask = active[0]?.id;
    return agent;
  }, [id, history, active]);
  const adapter = useMemo(() => ({
    load: async () => ({
      headId: history.at(-1)?.id ?? null,
      messages: history.map((row, index) => ({
        parentId: history[index - 1]?.id ?? null,
        message: fromThreadMessageLike({
          id: row.id, role: row.role, content: row.body, metadata: { custom: { authorName: row.authorName } },
        }, row.id, { type: "complete", reason: "stop" }),
      })),
      unstable_resume: Boolean(agent.activeTask),
    }),
    append: async () => {},
  }), [history, agent]);
  const runtime = useAgUiRuntime({ agent, adapters: { history: adapter }, showThinking: false,
    onError: () => setError("连接或任务出现问题，请重新打开会话查看状态。"),
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="thread">
        <ThreadPrimitive.Viewport className="messages">
          <ThreadPrimitive.Empty><p className="empty">发一条消息，开始和 Bot 对话。</p></ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
        </ThreadPrimitive.Viewport>
        {error && <p role="alert" className="error">{error}</p>}
        <ComposerPrimitive.Root className="composer">
          <ComposerPrimitive.Input aria-label="消息" placeholder="输入消息…" rows={2} />
          <ComposerPrimitive.Send className="primary">发送</ComposerPrimitive.Send>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function Author({ fallback }: { fallback: string }) {
  const name = useAuiState(state => state.message.metadata.custom?.authorName);
  return <strong>{typeof name === "string" ? name : fallback}</strong>;
}

function UserMessage() {
  return <MessagePrimitive.Root className="message user"><Author fallback="你" /><MessagePrimitive.Parts /></MessagePrimitive.Root>;
}

function AssistantMessage() {
  return <MessagePrimitive.Root className="message assistant"><Author fallback="Bot" /><MessagePrimitive.Parts components={{
    tools: { Fallback: ({ toolName, result, status }) => <div className="tool" role="status">{toolName} · {result ? String(result) : status.type === "running" ? "执行中" : "等待结果"}</div> },
  }} /></MessagePrimitive.Root>;
}
