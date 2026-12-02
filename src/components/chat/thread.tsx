"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, fromThreadMessageLike, MessagePrimitive, ThreadPrimitive, useAuiState,
  type AssistantRuntime } from "@assistant-ui/react";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import Link from "next/link";
import type { ChannelBot } from "../channels";
import type { TaskOptions } from "@/shared/contracts/chat";
import { PlatformAgUiAgent } from "./platform-agent";

type Publication = { id: string; title: string; versionId: string; version: number };
export type History = {
  id: string; role: "assistant" | "user"; body: string; authorName: string; createdAt?: string;
  publication?: Publication; toolSummaries?: { id: string; name: string; text: string }[];
};
export type Active = { id: string; state: string; actorId: string; detail?: string; afterSeq?: number };

function repository(history: readonly History[], resume = false) {
  return {
    headId: history.at(-1)?.id ?? null,
    messages: history.map((row, index) => ({
      parentId: history[index - 1]?.id ?? null,
      message: fromThreadMessageLike({
        id: row.id, role: row.role, content: [
          ...(row.toolSummaries ?? []).map(tool => ({ type: "tool-call" as const, toolCallId: tool.id, toolName: tool.name, args: {}, argsText: "{}", result: tool.text })),
          { type: "text", text: row.body },
        ], createdAt: row.createdAt ? new Date(row.createdAt) : undefined,
        metadata: { custom: { authorName: row.authorName, publication: row.publication } },
      }, row.id, { type: "complete", reason: "stop" }),
    })),
    unstable_resume: resume,
  };
}

function SyncHistory({ runtime, initial, history }: { runtime: AssistantRuntime; initial: History[]; history: History[] }) {
  const last = useRef(initial);
  const busy = useAuiState(state => state.thread.isRunning);
  useEffect(() => {
    if (busy || last.current === history) return;
    last.current = history;
    runtime.thread.import(repository(history));
  }, [busy, history, runtime]);
  return null;
}

export function Thread({ id, history, active, actorId, bots, channel, reload, options, onSubmitted }: {
  id: string; history: History[]; active: Active[]; actorId: string; bots: ChannelBot[]; channel: boolean;
  reload: () => void; options?: TaskOptions; onSubmitted: () => void;
}) {
  const [initial] = useState(() => ({ history, active: active[0] }));
  const [error, setError] = useState("");
  const [running, setRunning] = useState<{ id: string; state: string } | undefined>(initial.active);
  const [mentions, setMentions] = useState<string[]>([]);
  const details = useRef({ reload, bots, mentions, options, onSubmitted });
  useEffect(() => { details.current = { reload, bots, mentions, options, onSubmitted }; }, [reload, bots, mentions, options, onSubmitted]);

  const agent = useMemo(() => {
    const agent = new PlatformAgUiAgent({ threadId: id });
    agent.activeTask = initial.active?.state === "waiting_approval" ? undefined : initial.active?.id;
    agent.resumeAfter = initial.active?.afterSeq ?? 0;
    agent.onActivity = setRunning;
    agent.onSettled = () => details.current.reload();
    agent.onSubmitted = () => { setMentions([]); details.current.onSubmitted(); };
    agent.submission = text => {
      const { options, bots, mentions } = details.current;
      const selected = bots.filter(bot => {
        const mention = "@" + bot.name;
        return mentions.includes(bot.id) || text.split(mention).slice(1).some(suffix => !suffix || /^[\s.,，。:：！!？?]/.test(suffix));
      });
      return { options, botIds: selected.map(bot => bot.id), mentions: selected.map(bot => "@" + bot.name) };
    };
    return agent;
  }, [id, initial]);
  const adapter = useMemo(() => ({ load: async () => repository(initial.history, Boolean(agent.activeTask)), append: async () => {} }), [agent, initial]);
  const runtime = useAgUiRuntime({ agent, adapters: { history: adapter }, showThinking: false,
    onError: error => setError(error.message || "连接或任务未完成，打开会话查看状态。"),
  });
  const current = running ?? active[0];
  const owner = active.find(task => task.id === current?.id)?.actorId ?? (initial.active?.id === current?.id ? initial.active?.actorId : undefined);
  const canStop = current && (owner ? owner === actorId : Boolean(running));
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SyncHistory runtime={runtime} initial={initial.history} history={history} />
      <ThreadPrimitive.Root className="thread">
        <ThreadPrimitive.Viewport className="messages">
          <ThreadPrimitive.Empty><div className="empty">
            <h3>{channel ? "开始频道讨论" : "开始对话"}</h3>
            <p>{channel ? "发送消息给成员。选择一个 @Bot 即可调用它。" : "输入一个需求，或让 Bot 从现有资料开始。"}</p>
          </div></ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
        </ThreadPrimitive.Viewport>
        {error && <p role="alert" className="thread-error error">{error}</p>}
        {current && <div className="run-actions">
          <span role="status">{current.state === "waiting_approval" ? "等待调用审批" : current.state === "cancel_requested" ? "正在停止…"
            : current.state === "queued" ? "任务排队中" : "Bot 正在运行"}</span>
          {canStop && <button type="button" className="quiet" disabled={current.state === "cancel_requested"}
            onClick={() => { void agent.cancel(current.id).catch(() => setError("无法停止任务。")); }}>停止任务</button>}
        </div>}
        {channel && bots.length > 0 && <div className="mention-row" role="group" aria-label="选择要调用的 Bot">
          {bots.map(bot => <button type="button" className="mention" key={bot.id} aria-pressed={mentions.includes(bot.id)}
            onClick={() => setMentions(values => values.includes(bot.id) ? values.filter(id => id !== bot.id) : [...values, bot.id])}>@{bot.name}</button>)}
        </div>}
        <ComposerPrimitive.Root className="composer">
          <ComposerPrimitive.Input aria-label="消息" placeholder={channel ? "输入消息，或选择 @Bot…" : "输入消息…"} rows={2} />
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
  const id = useAuiState(state => state.message.id);
  return <MessagePrimitive.Root data-message-id={id} className="message user"><Author fallback="你" /><MessagePrimitive.Parts /></MessagePrimitive.Root>;
}

function AssistantMessage() {
  const id = useAuiState(state => state.message.id);
  const item = useAuiState(state => state.message.metadata.custom?.publication) as Publication | undefined;
  return <MessagePrimitive.Root data-message-id={id} className="message assistant"><Author fallback="Bot" /><MessagePrimitive.Parts components={{
    tools: { Fallback: ({ toolName, result, status }) => <div className="tool" role="status">{toolName} · {result ? String(result) : status.type === "running" ? "执行中" : "等待结果"}</div> },
  }} />{item && <Link className="message-artifact" href={"/artifacts/" + item.id + "?version=" + item.versionId}>
    <strong>{item.title}</strong><span>网页预览 · 第 {item.version} 版</span>
  </Link>}</MessagePrimitive.Root>;
}
