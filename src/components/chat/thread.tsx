"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { AssistantRuntimeProvider, AuiIf, ComposerPrimitive, fromThreadMessageLike, MessagePrimitive, ThreadPrimitive, useAui, useAuiState,
  type AssistantRuntime } from "@assistant-ui/react";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import { ActivityIcon, BotIcon, CornerDownLeftIcon, SquareIcon } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import type { ReviewAction } from "@/components/artifacts/review-button";
import type { ChannelBot } from "../channels";
import type { TaskOptions } from "@/shared/contracts/chat";
import type { ModelChoice } from "@/shared/contracts/config";
import type { Execution, TaskState } from "@/shared/contracts/activity";
import { post } from "../api";
import { chatErrorText } from "./chat-error";
import { ModelSwitcher } from "./model-switcher";
import { PlatformAgUiAgent } from "./platform-agent";
import { PreviewLink, type Publication } from "./details";
import { ReviewComposer, type ReviewDraft } from "./review-composer";
import { ExecutionProgress } from "./execution-progress";
export type History = {
  id: string; role: "assistant" | "user"; body: string; authorName: string; authorId?: string | null; createdAt?: string;
  publication?: Publication;
};
export type Active = { id: string; state: string; actorId: string; detail?: string };

const activityLabels: Record<string, string> = {
  queued: "任务排队中", running: "Bot 正在运行", waiting_approval: "等待调用审批",
  waiting_tool: "正在检查预览", cancel_requested: "正在停止…",
};
const taskFinished = ["succeeded", "failed", "cancelled", "needs_attention"];
const ReviewActionContext = createContext<ReviewAction | undefined>(undefined);
const ExecutionContext = createContext<{
  byMessage: Map<string, Execution[]>; byReply: Map<string, Execution>; activeId?: string; changed: () => void; refreshed: () => Promise<void>;
} | undefined>(undefined);

function ChannelBotSetup({ empty, canManage, onAdd }: {
  empty?: boolean; canManage: boolean; onAdd?: (trigger: HTMLButtonElement) => void;
}) {
  const action = onAdd ? <Button type="button" variant={empty ? "outline" : "ghost"} size="sm" className="max-md:min-h-11"
    onClick={event => onAdd(event.currentTarget)}><BotIcon aria-hidden="true" />添加 Bot</Button>
    : canManage && <Button asChild variant={empty ? "outline" : "link"} size="sm" className="max-md:min-h-11">
      <Link href="/?view=bots&new=1">创建 Bot</Link>
    </Button>;
  if (empty) return <>
    <p className="text-sm text-muted-foreground">
      {onAdd ? "发消息给成员，或添加 Bot 一起讨论。"
        : canManage ? "暂无可加入的 Bot。你可以先发消息给成员。"
          : "你可以给成员发消息。需要 Bot 时，请联系频道创建者。"}
    </p>
    {action && <div className="mt-2">{action}</div>}
  </>;
  return <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-1">
    {!onAdd && <span className="text-xs text-muted-foreground">
      {canManage ? "暂无可加入的 Bot" : "尚未绑定 Bot，可联系频道创建者。"}
    </span>}
    {action}
  </div>;
}

function ComposerStatus({ id, label, hint, action }: { id?: string; label?: string; hint?: string; action?: ReactNode }) {
  return <div className={label ? "flex min-w-0 items-start justify-between gap-2" : "sr-only"}>
    <div id={id} role="status" className="flex min-w-0 gap-2 text-sm leading-snug">
      {label && <>
        <ActivityIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div>
          <p className="font-medium">{label}</p>
          {hint && <p className="mt-0.5 text-xs leading-normal text-muted-foreground">{hint}</p>}
        </div>
      </>}
    </div>
    {action}
  </div>;
}

function MessageComposer({ children, composer, channel, hidden, activity, stopAction, finished, onSend }: {
  children: ReactNode; composer: Ref<HTMLTextAreaElement>; channel: boolean; hidden: boolean;
  activity?: string; stopAction?: ReactNode; finished: boolean; onSend: () => void;
}) {
  const aui = useAui();
  const statusId = useId();
  const runtimeBusy = useAuiState(state => state.thread.isRunning || state.thread.isLoading || state.thread.isSendDisabled);
  const canSend = useAuiState(state => !state.thread.isDisabled && state.composer.canSend);
  const busy = Boolean(activity) || runtimeBusy;
  const label = activity ?? (runtimeBusy ? "正在处理消息…" : finished && canSend ? "可以手动发送草稿。" : undefined);
  const describedBy = label ? statusId : undefined;

  return <ComposerPrimitive.Root hidden={hidden} className={hidden ? "hidden" : "grid min-w-0 gap-2 rounded-lg border bg-background p-2.5 focus-within:border-ring"}
    onSubmit={event => {
      const state = aui.thread.getState();
      if (hidden || activity || state.isRunning || state.isLoading || state.isSendDisabled || state.isDisabled || !aui.composer.getState().canSend) {
        event.preventDefault();
        return;
      }
      onSend();
    }}>
    <ComposerStatus id={statusId} label={label} hint={activity ? "草稿会保留，任务结束后可手动发送。" : undefined} action={stopAction} />
    {children}
    <div className="flex min-w-0 items-end gap-2">
      <ComposerPrimitive.Input asChild aria-label="消息" aria-describedby={describedBy}
        placeholder={channel ? "发送消息给频道…" : "输入消息…"} rows={2}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
            && (busy || event.repeat)) event.preventDefault();
        }}>
        <Textarea ref={composer} className="max-h-[min(10rem,30dvh)] min-h-12 min-w-0 resize-none overflow-y-auto border-0 shadow-none focus-visible:ring-1" />
      </ComposerPrimitive.Input>
      <Button type="submit" className="min-h-11 min-w-16 shrink-0" disabled={busy || !canSend} aria-describedby={describedBy}>
        <CornerDownLeftIcon className="hidden sm:block" />发送
      </Button>
    </div>
  </ComposerPrimitive.Root>;
}

function repository(history: readonly History[]) {
  return {
    headId: history.at(-1)?.id ?? null,
    messages: history.map((row, index) => ({
      parentId: history[index - 1]?.id ?? null,
      message: fromThreadMessageLike({
        id: row.id, role: row.role, content: [{ type: "text", text: row.body }], createdAt: row.createdAt ? new Date(row.createdAt) : undefined,
        metadata: { custom: { authorName: row.authorName, authorId: row.authorId, publication: row.publication } },
      }, row.id, { type: "complete", reason: "stop" }),
    })),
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

export function Thread({ id, history, executions, active, recent, actorId, actorName, botName, bots, channel, canManageBots, onAddBot,
  models, defaultModelName, modelChoice, onModelChoice, reload, options,
  onSubmitted, extras, composer, onPreview, onReference, review, reviewAction, onCloseReview }: {
  id: string; history: History[]; active: Active[]; recent: Active[]; actorId: string; bots: ChannelBot[]; channel: boolean;
  executions?: Execution[];
  canManageBots: boolean; onAddBot?: (trigger: HTMLButtonElement) => void;
  models: ModelChoice[]; defaultModelName?: string; modelChoice?: ModelChoice; onModelChoice: (choice?: ModelChoice) => void;
  actorName: string; botName: string; reload: () => Promise<void>; options?: TaskOptions; onSubmitted: () => void; extras?: ReactNode;
  composer: Ref<HTMLTextAreaElement>; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void;
  onReference: (item: Publication) => void;
  review?: ReviewDraft; reviewAction?: ReviewAction; onCloseReview: (submitted: boolean) => void;
}) {
  const activeTask = active.find(task => task.state !== "queued") ?? active[0];
  const [initial] = useState(history);
  const [error, setError] = useState("");
  const [submittedTask, setSubmittedTask] = useState<{ id: string; state: TaskState }>();
  const [mentions, setMentions] = useState<string[]>([]);
  const [sendingReview, setSendingReview] = useState(false);
  const reviewInFlight = useRef(false);
  const runtimeRef = useRef<AssistantRuntime>(null);
  const details = useRef({ reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference, onCloseReview });
  useEffect(() => { details.current = { reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference, onCloseReview }; },
    [reload, bots, mentions, options, modelChoice, onSubmitted, onPreview, onReference, onCloseReview]);
  const refreshed = useCallback(() => details.current.reload(), []);
  const changed = useCallback(() => { void refreshed().catch(() => {}); }, [refreshed]);
  const activityIndex = useMemo(() => {
    const byMessage = new Map<string, Execution[]>();
    const byReply = new Map<string, Execution>();
    for (const execution of executions ?? []) {
      if (execution.replyId) byReply.set(execution.replyId, execution);
      else {
        const group = byMessage.get(execution.messageId);
        if (group) group.push(execution);
        else byMessage.set(execution.messageId, [execution]);
      }
    }
    return { byMessage, byReply, activeId: activeTask?.id, changed, refreshed };
  }, [activeTask?.id, changed, executions, refreshed]);

  const agent = useMemo(() => {
    const agent = new PlatformAgUiAgent({ threadId: id });
    agent.onSettled = changed;
    agent.onSubmitted = (task, botIds, review) => {
      setSubmittedTask(task);
      if (review) {
        reviewInFlight.current = false;
        setSendingReview(false);
        details.current.onCloseReview(true);
        return;
      }
      if (botIds.length) setMentions(values => values.filter(id => !botIds.includes(id)));
      details.current.onSubmitted();
    };
    agent.onRejected = (text, reason, review) => {
      setError(reason);
      if (!review) {
        runtimeRef.current?.thread.composer.setText(text);
        changed();
      }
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
  }, [id, channel, changed]);
  const adapter = useMemo(() => ({ load: async () => repository(initial), append: async () => {} }), [initial]);
  const runtime = useAgUiRuntime({ agent, adapters: { history: adapter }, showThinking: false,
    onError: error => {
      setError(error.message || "连接或任务未完成，打开会话查看状态。");
      if (reviewInFlight.current) {
        reviewInFlight.current = false;
        setSendingReview(false);
        changed();
      }
    },
  });
  useEffect(() => {
    runtimeRef.current = runtime;
    return () => { runtimeRef.current = null; };
  }, [runtime]);
  const current = activeTask ?? (submittedTask && !executions?.some(task => task.id === submittedTask.id)
    && !recent.some(task => task.id === submittedTask.id) ? submittedTask : undefined);
  const activity = current && (activityLabels[current.state] ?? "当前任务尚未结束");
  const owner = activeTask ? activeTask.actorId : actorId;
  const stopAction = current && owner === actorId && <Button type="button" variant="outline" size="sm"
    className="shrink-0 max-md:min-h-11" disabled={current.state === "cancel_requested"}
    onClick={() => { void post(`/api/tasks/${current.id}/cancel`, {}).then(refreshed).catch(() => setError("无法停止任务。")); }}><SquareIcon />停止任务</Button>;
  const messageComponents = useMemo(() => ({
    UserMessage: () => <UserMessage fallback={actorName} actorId={actorId} />,
    AssistantMessage: () => <AssistantMessage fallback={channel ? "Bot" : botName}
      onPreview={(item, trigger) => details.current.onPreview(item, trigger)} onReference={item => details.current.onReference(item)} />,
  }), [actorId, actorName, botName, channel]);

  function sendReview(bot: ChannelBot, instruction: string) {
    const { isRunning, isLoading, isSendDisabled } = runtime.thread.getState();
    if (!review || current || isRunning || isLoading || isSendDisabled || reviewInFlight.current) return;
    reviewInFlight.current = true;
    setSendingReview(true);
    setError("");
    const { item, clientId } = review;
    runtime.thread.append({
      content: [{ type: "text", text: `@${bot.name} 审阅《${item.title}》第 ${item.version} 版\n${instruction}` }],
      runConfig: { custom: { review: { versionId: item.versionId, botId: bot.id, clientId } } },
    });
  }
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SyncHistory runtime={runtime} initial={initial} history={history} />
      <ThreadPrimitive.Root className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport role="region" aria-label="会话消息" tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-5 sm:px-6 sm:py-7">
            <ThreadPrimitive.Empty><div className="my-auto grid gap-2 py-8 text-center">
              <h2 className="text-xl font-semibold tracking-tight">{channel ? "开始频道讨论" : "开始对话"}</h2>
              {channel && !bots.length ? <ChannelBotSetup empty canManage={canManageBots} onAdd={onAddBot} />
                : <p className="text-sm text-muted-foreground">{channel ? "发消息给成员，或在输入区选择 @Bot。" : "写下你的需求，Bot 会在这里回复。"}</p>}
            </div></ThreadPrimitive.Empty>
            <ExecutionContext.Provider value={activityIndex}>
              <ReviewActionContext.Provider value={reviewAction}>
                <ThreadPrimitive.Messages components={messageComponents} />
              </ReviewActionContext.Provider>
            </ExecutionContext.Provider>
          </div>
        </ThreadPrimitive.Viewport>
        <footer className="mx-auto grid w-full max-w-3xl shrink-0 gap-2 px-4 pt-2 pb-4 sm:px-6 sm:pb-5">
          {error && <Alert variant="destructive"><AlertDescription>{chatErrorText(error)}</AlertDescription></Alert>}
          {review && <>
            {activity && <div className="rounded-lg border bg-muted/45 px-2.5 py-1.5"><ComposerStatus label={activity} action={stopAction} /></div>}
            <ReviewComposer key={review.clientId} item={review.item} bots={bots} busy={Boolean(current)} pending={sendingReview}
              onCancel={() => { if (!reviewInFlight.current) onCloseReview(false); }} onSend={sendReview} />
          </>}
          <MessageComposer composer={composer} channel={channel} hidden={Boolean(review)} activity={activity} stopAction={stopAction}
            finished={taskFinished.includes(recent[0]?.state)} onSend={() => setError("")}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {extras}
              {channel && !bots.length && <AuiIf condition={state => !state.thread.isEmpty}>
                <ChannelBotSetup canManage={canManageBots} onAdd={onAddBot} />
              </AuiIf>}
              {(!channel || bots.length > 0) && <ModelSwitcher models={models} defaultModelName={defaultModelName}
                choice={modelChoice} channel={channel} onChange={choice => {
                  setError("");
                  onModelChoice(choice);
                }} />}
            </div>
            {channel && bots.length > 0 && <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto p-1" role="group" aria-label="选择要调用的 Bot">
              {bots.map(bot => <Toggle type="button" variant="outline" size="sm" className="max-w-full max-md:min-h-10"
                key={bot.id} pressed={mentions.includes(bot.id)}
                onPressedChange={pressed => setMentions(values => pressed ? [...values, bot.id] : values.filter(id => id !== bot.id))}>
                <span className="truncate" title={"@" + bot.name}>@{bot.name}</span>
              </Toggle>)}
            </div>}
          </MessageComposer>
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
  const index = useContext(ExecutionContext);
  return <div className="grid min-w-0 gap-4">
    <MessagePrimitive.Root data-message-id={id} data-own={!authorId || authorId === actorId}
      className="grid max-w-[min(100%,37rem)] gap-1 justify-self-start rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere data-[own=true]:justify-self-end data-[own=true]:border-transparent data-[own=true]:bg-muted">
      <Author fallback={fallback} /><MessagePrimitive.Parts />
    </MessagePrimitive.Root>
    {index?.byMessage.get(id)?.map(execution => <div key={execution.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2.5">
      <BotAvatar />
      <ExecutionProgress execution={execution} follow={index.activeId === execution.id} onChanged={index.changed} onRetry={index.refreshed} />
    </div>)}
  </div>;
}

function MessageMarkdown({ text }: { text: string }) {
  return <div className="message-markdown min-w-0 max-w-full whitespace-normal wrap-anywhere"><Markdown text={text} /></div>;
}

function BotAvatar() {
  return <span className="grid size-7 place-items-center rounded-md bg-muted text-muted-foreground" aria-hidden="true"><BotIcon className="size-4" /></span>;
}

function AssistantMessage({ fallback, onPreview, onReference }: {
  fallback: string; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void; onReference: (item: Publication) => void;
}) {
  const id = useAuiState(state => state.message.id);
  const review = useContext(ReviewActionContext);
  const item = useAuiState(state => state.message.metadata.custom?.publication) as Publication | undefined;
  const author = useAuiState(state => state.message.metadata.custom?.authorName);
  const index = useContext(ExecutionContext);
  const execution = index?.byReply.get(id);
  if (!author) return null;
  return <MessagePrimitive.Root data-message-id={id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
    <BotAvatar />
    <div className="grid min-w-0 justify-items-start gap-1.5">
      <Author fallback={fallback} />
      {execution && index && <ExecutionProgress execution={execution} reply onChanged={index.changed} onRetry={index.refreshed} />}
      <MessagePrimitive.Parts components={{ Text: MessageMarkdown }} />
      {item && <PreviewLink item={item} onPreview={onPreview} onReference={onReference} review={review} />}
    </div>
  </MessagePrimitive.Root>;
}
