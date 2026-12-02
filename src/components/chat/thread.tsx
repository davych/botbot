"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, fromThreadMessageLike, MessagePrimitive, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import { PlatformAgUiAgent } from "./platform-agent";

export type History = { id: string; role: "assistant" | "user"; body: string; authorName: string };
export type Active = { id: string; state: string; actorId: string; detail?: string };

export function Thread({ id, history, active, actorId, reload }: {
  id: string; history: History[]; active: Active[]; actorId: string; reload: () => void;
}) {
  const [error, setError] = useState("");
  const [running, setRunning] = useState<{ id: string; state: string } | undefined>(active[0]);
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  const agent = useMemo(() => {
    const agent = new PlatformAgUiAgent({
      threadId: id,
      initialMessages: history.map(message => ({ id: message.id, role: message.role, content: message.body, name: message.authorName })),
    });
    agent.activeTask = active[0]?.id;
    agent.onActivity = setRunning;
    agent.onRecovered = () => reloadRef.current();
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
    onError: error => setError(error.message === "任务已停止。" ? error.message : "连接或任务未完成，打开会话查看状态。"),
  });
  const canStop = running && (!active[0] || active[0].actorId === actorId);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="thread">
        <ThreadPrimitive.Viewport className="messages">
          <ThreadPrimitive.Empty><p className="empty">发一条消息，开始和 Bot 对话。</p></ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
        </ThreadPrimitive.Viewport>
        {error && <p role="alert" className="error">{error}</p>}
        {running && <div className="run-actions"><span role="status">{running.state === "cancel_requested" ? "正在停止…" : running.state === "queued" ? "任务排队中" : "Bot 正在运行"}</span>
          {canStop && <button type="button" className="quiet" disabled={running.state === "cancel_requested"}
            onClick={() => { void agent.cancel().catch(() => setError("无法停止任务。")); }}>停止任务</button>}</div>}
        <ComposerPrimitive.Root className="composer">
          <ComposerPrimitive.Input aria-label="消息" placeholder="输入消息…" rows={2} />
          <ComposerPrimitive.Send className="primary" onClick={() => setError("")}>发送</ComposerPrimitive.Send>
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
