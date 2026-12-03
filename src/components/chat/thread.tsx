"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, fromThreadMessageLike, MessagePrimitive, ThreadPrimitive, useAuiState,
  type AssistantRuntime } from "@assistant-ui/react";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import { ActivityIcon, BotIcon, CornerDownLeftIcon, SquareIcon, WrenchIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import type { ChannelBot } from "../channels";
import type { TaskOptions } from "@/shared/contracts/chat";
import type { ModelChoice } from "@/shared/contracts/config";
import { PlatformAgUiAgent } from "./platform-agent";
import { PreviewLink, type Publication } from "./details";
export type History = {
  id: string; role: "assistant" | "user"; body: string; authorName: string; authorId?: string | null; createdAt?: string;
  publication?: Publication; toolSummaries?: { id: string; name: string; text: string }[];
};
export type Active = { id: string; state: string; actorId: string; detail?: string; afterSeq?: number };

const activityLabels: Record<string, string> = {
  queued: "任务排队中", running: "Bot 正在运行", waiting_approval: "等待调用审批",
  waiting_tool: "正在检查预览", cancel_requested: "正在停止…",
};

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
        metadata: { custom: { authorName: row.authorName, authorId: row.authorId, publication: row.publication } },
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

export function Thread({ id, history, active, actorId, actorName, botName, bots, channel, models, modelChoice, onModelChoice, reload, options,
  onSubmitted, extras, composer, onPreview, onReference }: {
  id: string; history: History[]; active: Active[]; actorId: string; bots: ChannelBot[]; channel: boolean;
  models: ModelChoice[]; modelChoice?: ModelChoice; onModelChoice: (choice?: ModelChoice) => void;
  actorName: string; botName: string; reload: () => void; options?: TaskOptions; onSubmitted: () => void; extras?: ReactNode;
  composer: Ref<HTMLTextAreaElement>; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void;
  onReference: (item: Publication) => void;
}) {
  const activeTask = active.find(task => task.state !== "queued") ?? active[0];
  const [initial] = useState(() => ({ history, active: activeTask }));
  const [error, setError] = useState("");
  const [running, setRunning] = useState<{ id: string; state: string }>();
  const [reconnecting, setReconnecting] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const runtimeRef = useRef<AssistantRuntime>(null);
  const details = useRef({ reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference });
  useEffect(() => { details.current = { reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference }; },
    [reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference]);

  const agent = useMemo(() => {
    const agent = new PlatformAgUiAgent({ threadId: id });
    agent.activeTask = initial.active?.state === "waiting_approval" ? undefined : initial.active?.id;
    agent.resumeAfter = initial.active?.afterSeq ?? 0;
    agent.onActivity = setRunning;
    agent.onConnection = setReconnecting;
    agent.onSettled = () => details.current.reload();
    agent.onSubmitted = botIds => {
      if (botIds.length) setMentions(values => values.filter(id => !botIds.includes(id)));
      details.current.onSubmitted();
    };
    agent.onRejected = (text, reason) => {
      setError(reason);
      runtimeRef.current?.thread.composer.setText(text);
      details.current.reload();
    };
    agent.submission = text => {
      const { options, bots, mentions, modelChoice } = details.current;
      const selected = bots.filter(bot => {
        const mention = "@" + bot.name;
        return mentions.includes(bot.id) || text.split(mention).slice(1).some(suffix => !suffix || /^[\s.,，。:：！!？?]/.test(suffix));
      });
      const providerSelection = modelChoice && (!channel || selected.length) ? { providerId: modelChoice.providerId, modelProfileId: modelChoice.id } : undefined;
      return { options, providerSelection, botIds: selected.map(bot => bot.id), mentions: selected.map(bot => "@" + bot.name) };
    };
    return agent;
  }, [id, initial, channel]);
  const adapter = useMemo(() => ({ load: async () => repository(initial.history, Boolean(agent.activeTask)), append: async () => {} }), [agent, initial]);
  const runtime = useAgUiRuntime({ agent, adapters: { history: adapter }, showThinking: false,
    onError: error => setError(error.message || "连接或任务未完成，打开会话查看状态。"),
  });
  useEffect(() => {
    runtimeRef.current = runtime;
    return () => { runtimeRef.current = null; };
  }, [runtime]);
  const current = running ?? activeTask;
  const activity = current && activityLabels[current.state];
  const owner = active.find(task => task.id === current?.id)?.actorId ?? (initial.active?.id === current?.id ? initial.active?.actorId : undefined);
  const canStop = current && (owner ? owner === actorId : Boolean(running));
  const messageComponents = useMemo(() => ({
    UserMessage: () => <UserMessage fallback={actorName} actorId={actorId} />,
    AssistantMessage: () => <AssistantMessage fallback={channel ? "Bot" : botName}
      onPreview={(item, trigger) => details.current.onPreview(item, trigger)} onReference={item => details.current.onReference(item)} />,
  }), [actorId, actorName, botName, channel]);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SyncHistory runtime={runtime} initial={initial.history} history={history} />
      <ThreadPrimitive.Root className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport role="region" aria-label="会话消息" tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-5 sm:px-6 sm:py-7">
            <ThreadPrimitive.Empty><div className="my-auto grid gap-2 py-8 text-center">
              <h2 className="text-xl font-semibold tracking-tight">{channel ? "开始频道讨论" : "开始对话"}</h2>
              <p className="text-sm text-muted-foreground">{channel ? "直接发消息给成员，或选择 @Bot 一起讨论。" : "写下你的需求，Bot 会在这里回复。"}</p>
            </div></ThreadPrimitive.Empty>
            <ThreadPrimitive.Messages components={messageComponents} />
          </div>
        </ThreadPrimitive.Viewport>
        <footer className="mx-auto grid w-full max-w-3xl shrink-0 gap-2 px-4 pt-2 pb-4 sm:px-6 sm:pb-5">
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {current && (activity || reconnecting) && <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/45 px-2.5 py-1.5 text-sm">
            <span role="status" className="flex items-center gap-2">
              <ActivityIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              {reconnecting ? "正在重新连接…" : activity}
            </span>
            {canStop && <Button type="button" variant="outline" size="sm" className="max-md:min-h-11"
              disabled={current.state === "cancel_requested"}
              onClick={() => { void agent.cancel(current.id).catch(() => setError("无法停止任务。")); }}><SquareIcon />停止任务</Button>}
          </div>}
          <ComposerPrimitive.Root className="grid min-w-0 gap-2 rounded-lg border bg-background p-2.5 focus-within:border-ring">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {extras}
              {(models.length > 0 || modelChoice) && (!channel || bots.length > 0) &&
                <Label className="ml-auto min-w-0 flex-1 justify-end text-xs text-muted-foreground [&>span]:min-w-0"
                  title={channel ? "此选择用于本频道发送的 @Bot 消息" : "为当前会话选择 Provider 和模型"}>
                  Provider
                  <NativeSelect size="sm" value={modelChoice?.id ?? ""} className="max-w-[min(16rem,61vw)] truncate max-md:h-11!"
                    onChange={event => {
                      setError("");
                      onModelChoice(models.find(model => model.id === event.target.value));
                    }}>
                    <option value="">Bot 默认</option>
                    {modelChoice && !models.some(model => model.id === modelChoice.id) && <option value={modelChoice.id} disabled>所选 Provider 已不可用</option>}
                    {models.map(model => <option key={model.id} value={model.id}>{model.provider} · {model.name}</option>)}
                  </NativeSelect>
                </Label>}
            </div>
            {channel && bots.length > 0 && <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto p-1" role="group" aria-label="选择要调用的 Bot">
              {bots.map(bot => <Toggle type="button" variant="outline" size="sm" className="max-w-full max-md:min-h-10"
                key={bot.id} pressed={mentions.includes(bot.id)}
                onPressedChange={pressed => setMentions(values => pressed ? [...values, bot.id] : values.filter(id => id !== bot.id))}>
                <span className="truncate" title={"@" + bot.name}>@{bot.name}</span>
              </Toggle>)}
            </div>}
            <div className="flex min-w-0 items-end gap-2">
              <ComposerPrimitive.Input asChild aria-label="消息" placeholder={channel ? "发送消息给频道…" : "输入消息…"} rows={2}>
                <Textarea ref={composer} className="max-h-[min(10rem,30dvh)] min-h-12 min-w-0 resize-none overflow-y-auto border-0 shadow-none focus-visible:ring-1" />
              </ComposerPrimitive.Input>
              <ComposerPrimitive.Send asChild onClick={() => setError("")}>
                <Button className="min-h-11 min-w-16 shrink-0"><CornerDownLeftIcon className="hidden sm:block" />发送</Button>
              </ComposerPrimitive.Send>
            </div>
          </ComposerPrimitive.Root>
        </footer>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function Author({ fallback }: { fallback: string }) {
  const name = useAuiState(state => state.message.metadata.custom?.authorName);
  return <strong className="block text-sm font-semibold">{typeof name === "string" ? name : fallback}</strong>;
}

function UserMessage({ fallback, actorId }: { fallback: string; actorId: string }) {
  const id = useAuiState(state => state.message.id);
  const authorId = useAuiState(state => state.message.metadata.custom?.authorId);
  return <MessagePrimitive.Root data-message-id={id} data-own={!authorId || authorId === actorId}
    className="grid max-w-[min(100%,37rem)] gap-1 self-start rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere data-[own=true]:self-end data-[own=true]:border-transparent data-[own=true]:bg-muted">
    <Author fallback={fallback} /><MessagePrimitive.Parts />
  </MessagePrimitive.Root>;
}

function AssistantMessage({ fallback, onPreview, onReference }: {
  fallback: string; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void; onReference: (item: Publication) => void;
}) {
  const id = useAuiState(state => state.message.id);
  const item = useAuiState(state => state.message.metadata.custom?.publication) as Publication | undefined;
  return <MessagePrimitive.Root data-message-id={id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
    <span className="grid size-7 place-items-center rounded-md bg-muted text-muted-foreground" aria-hidden="true"><BotIcon className="size-4" /></span>
    <div className="grid min-w-0 justify-items-start gap-1.5">
      <Author fallback={fallback} /><MessagePrimitive.Parts components={{
        tools: { Fallback: ({ toolName, result, status }) => <div className="flex max-w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs text-muted-foreground" role="status">
          <WrenchIcon className="mt-0.5 size-3.5 shrink-0" /><span className="min-w-0 wrap-anywhere">{toolName} · {result ? String(result) : status.type === "running" ? "执行中" : "等待结果"}</span>
        </div> },
      }} />{item && <PreviewLink item={item} onPreview={onPreview} onReference={onReference} />}
    </div>
  </MessagePrimitive.Root>;
}
