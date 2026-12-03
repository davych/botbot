"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { ActionBarPrimitive, AssistantRuntimeProvider, AuiIf, ComposerPrimitive, groupPartByType, MessagePrimitive,
  ThreadPrimitive, useAuiState, useExternalStoreRuntime } from "@assistant-ui/react";
import { ActivityIcon, BotIcon, CornerDownLeftIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { ReasoningContent, ReasoningRoot, ReasoningText, ReasoningTrigger } from "@/components/assistant-ui/elements/reasoning";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import type { ReviewAction } from "@/components/artifacts/review-button";
import type { ChannelBot } from "../channels";
import { isImageAsset, type ChatAsset } from "@/shared/contracts/chat";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Execution, TaskState } from "@/shared/contracts/activity";
import { ApiError, message, post } from "../api";
import { chatErrorText } from "./chat-error";
import { ModelSwitcher } from "./model-switcher";
import { sendMessage, type ChatSubmission } from "./send-message";
import { PreviewLink, TaskBadge, type Publication } from "./details";
import { ReviewComposer, type ReviewDraft } from "./review-composer";
import { assistantMessages, toolStatus, type History } from "./assistant-messages";
import { useLiveTask } from "./live-task";
import { Attachments, MessageAsset, useDraftMaterials } from "./attachments";
import { useModelPreference, type useConversationDraft } from "./conversation-inputs";
import { mentionedBots, messageModels } from "./message-models";
export type { History } from "./assistant-messages";
export type Active = { id: string; state: string; actorId: string; detail?: string };

const activityLabels: Record<string, string> = {
  queued: "任务排队中", running: "Bot 正在运行", waiting_approval: "等待调用审批",
  waiting_tool: "正在检查预览", cancel_requested: "正在停止…",
};
const ReviewActionContext = createContext<ReviewAction | undefined>(undefined);
const groupBy = groupPartByType({ reasoning: ["group-reasoning"] });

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

function MessageComposer({ children, composer, channel, hidden, activity, stopAction, text, stored, hasDraft, pending, blocked, onEdit, onSend }: {
  children: ReactNode; composer: Ref<HTMLTextAreaElement>; channel: boolean; hidden: boolean;
  activity?: string; stopAction?: ReactNode; text: string; stored: boolean; hasDraft: boolean; pending: boolean; blocked: boolean;
  onEdit: (text: string) => void; onSend: () => void;
}) {
  const statusId = useId();
  const runtimeBusy = useAuiState(state => state.thread.isRunning || state.thread.isLoading || state.thread.isSendDisabled || state.thread.isDisabled);
  const busy = Boolean(activity) || pending || runtimeBusy;
  const canSend = Boolean(text.trim()) && !blocked;
  const label = activity ?? (pending ? "正在发送消息…" : runtimeBusy ? "正在处理消息…" : hasDraft && stored ? "可以手动发送草稿。" : undefined);
  const describedBy = label ? statusId : undefined;

  return <form hidden={hidden} className={hidden ? "hidden" : "grid min-w-0 gap-2 rounded-lg border bg-background p-2.5 focus-within:border-ring"}
    onSubmit={event => {
      event.preventDefault();
      if (!hidden && !busy && canSend) onSend();
    }}>
    <ComposerStatus id={statusId} label={label} hint={activity && stored ? "草稿会保留，任务结束后可手动发送。" : undefined} action={stopAction} />
    {!stored && hasDraft && <p className="text-xs text-destructive" role="status">浏览器未保存草稿。请在离开或刷新前复制草稿内容。</p>}
    {children}
    <div className="flex min-w-0 items-end gap-2">
      <Textarea ref={composer} aria-label="消息" aria-describedby={describedBy} className="max-h-[min(10rem,30dvh)] min-h-12 min-w-0 resize-none overflow-y-auto border-0 shadow-none focus-visible:ring-1"
        placeholder={channel ? "发送消息给频道…" : "输入消息…"} rows={2} maxLength={16000} value={text} onChange={event => onEdit(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!busy && canSend && !event.repeat) event.currentTarget.form?.requestSubmit();
        }} />
      <Button type="submit" className="min-h-11 min-w-16 shrink-0" disabled={busy || !canSend} aria-describedby={describedBy}>
        <CornerDownLeftIcon className="hidden sm:block" />发送
      </Button>
    </div>
  </form>;
}

export function Thread({ id, history, executions, active, recent, actorId, actorName, botName, botId, bots, channel, canManageBots, onAddBot,
  models, unavailableModels = [], defaultModelId, demo, reload, refreshModels, draft,
  composer, onPreview, onReference, review, reviewAction, onCloseReview }: {
  id: string; history: History[]; active: Active[]; recent: Active[]; actorId: string; bots: ChannelBot[]; channel: boolean;
  executions?: Execution[];
  canManageBots: boolean; onAddBot?: (trigger: HTMLButtonElement) => void;
  models: ChatModel[]; unavailableModels?: UnavailableModel[]; defaultModelId?: string | null; demo: boolean;
  actorName: string; botName: string; botId?: string; reload: () => Promise<void>; refreshModels: () => void;
  draft: ReturnType<typeof useConversationDraft>;
  composer: Ref<HTMLTextAreaElement>; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void;
  onReference: (item: Publication) => void;
  review?: ReviewDraft; reviewAction?: ReviewAction; onCloseReview: (submitted: boolean) => void;
}) {
  const activeTask = active.find(task => task.state !== "queued") ?? active[0];
  const [error, setError] = useState("");
  const [submittedTask, setSubmittedTask] = useState<{ id: string; state: TaskState }>();
  const [sending, setSending] = useState(false);
  const sendInFlight = useRef(false);
  const [sendingReview, setSendingReview] = useState(false);
  const reviewInFlight = useRef(false);
  const { value, sent } = draft;
  const { assetIds, botIds, reference, text } = value;
  const materials = useDraftMaterials(id, assetIds, reference?.versionId);
  const preference = useModelPreference(actorId, id);
  const selectedBots = channel ? mentionedBots(bots, botIds, text) : [];
  const routing = messageModels({ models, unavailable: unavailableModels, preference: preference.choice, demo,
    targets: channel ? selectedBots : [{ id: botId ?? null, name: botName, modelId: defaultModelId }],
  });
  const invalidBot = botIds.some(id => !bots.some(bot => bot.id === id));
  const blockedImage = !routing.canSelectImages && materials.assets.some(asset => isImageAsset(asset.type));
  const blockedMaterial = materials.failed || materials.unavailable.length > 0 || materials.referenceAvailable === false;
  const blocked = Boolean(routing.blocker || invalidBot || blockedImage || blockedMaterial || materials.checking || selectedBots.length > 8);
  const details = useRef({ reload, onPreview, onReference });
  useEffect(() => {
    details.current = { reload, onPreview, onReference };
  }, [reload, onPreview, onReference]);
  useEffect(() => {
    if (value.id && history.some(row => row.authorId === actorId && row.clientId === value.id)) {
      // A refresh can arrive after the server accepted a draft but before its response reached the sender.
      queueMicrotask(() => sent(value.id));
    }
  }, [actorId, history, sent, value.id]);
  const refreshed = useCallback(() => details.current.reload(), []);
  const changed = useCallback(() => { void refreshed().catch(() => {}); }, [refreshed]);
  const runningExecution = executions?.find(execution => execution.id === activeTask?.id);
  const live = useLiveTask(runningExecution, changed);
  const visibleExecutions = useMemo(() => (executions ?? []).map(execution => execution === runningExecution && live.progress
    ? { ...execution, progress: live.progress } : execution), [executions, runningExecution, live.progress]);
  const messages = useMemo(() => assistantMessages(history, visibleExecutions), [history, visibleExecutions]);
  const current = activeTask ?? (submittedTask && !executions?.some(task => task.id === submittedTask.id)
    && !recent.some(task => task.id === submittedTask.id) ? submittedTask : undefined);
  const activity = current && (activityLabels[current.state] ?? "当前任务尚未结束");
  const owner = activeTask ? activeTask.actorId : actorId;
  const runtime = useExternalStoreRuntime({ messages, isRunning: Boolean(current || sending || sendingReview),
    async onNew(input) {
      const submission = input.runConfig?.custom?.submission as ChatSubmission | undefined;
      const review = input.runConfig?.custom?.review === true;
      const body = input.content.find(part => part.type === "text")?.text;
      try {
        if (!submission || !body) throw new Error("请输入消息。");
        const { tasks } = await sendMessage(id, body, submission);
        setSubmittedTask(tasks[0]);
        if (review) onCloseReview(true);
        else sent(submission.clientId);
      } catch (error) {
        setError(message(error));
        if (error instanceof ApiError) { refreshModels(); materials.refresh(); }
      } finally {
        await refreshed();
        sendInFlight.current = false;
        reviewInFlight.current = false;
        setSending(false);
        setSendingReview(false);
      }
    },
    onCancel: current && owner === actorId ? async () => {
      if (current.state === "cancel_requested") return;
      try { await post(`/api/tasks/${current.id}/cancel`, {}); await refreshed(); }
      catch (error) { setError(message(error)); }
    } : undefined,
    async onReload(_parentId, config) {
      const execution = visibleExecutions.find(item => item.id === config.sourceId && item.canRetry);
      if (!execution) return;
      try {
        const task = await post<{ id: string; state: TaskState }>(`/api/tasks/${execution.id}/retry`, {});
        setSubmittedTask(task);
        await refreshed();
      } catch (error) { setError(message(error)); }
    },
    async onRespondToToolApproval({ approvalId, approved }) {
      const task = visibleExecutions.find(item => item.actorId === actorId && item.progress.state === "waiting_approval"
        && item.progress.tools.some(tool => tool.state === "waiting_approval" && tool.decision?.id === approvalId));
      if (!task) throw new Error("该审批已处理。");
      try { await post(`/api/tasks/${task.id}/approvals`, { id: approvalId, approved }); }
      finally { await refreshed(); }
    },
  });
  const stopAction = current && owner === actorId && <ComposerPrimitive.Cancel asChild>
    <Button type="button" variant="outline" size="sm" className="shrink-0 max-md:min-h-11" disabled={current.state === "cancel_requested"}>
      <SquareIcon />停止任务
    </Button>
  </ComposerPrimitive.Cancel>;
  const messageComponents = useMemo(() => ({
    UserMessage: () => <UserMessage fallback={actorName} actorId={actorId} />,
    AssistantMessage: () => <AssistantMessage fallback={channel ? "Bot" : botName}
      onPreview={(item, trigger) => details.current.onPreview(item, trigger)} onReference={item => details.current.onReference(item)} />,
  }), [actorId, actorName, botName, channel]);

  function sendDraft() {
    const { isRunning, isLoading, isSendDisabled, isDisabled } = runtime.thread.getState();
    if (review || current || blocked || isRunning || isLoading || isSendDisabled || isDisabled || sendInFlight.current) return;
    const submitted = draft.forSend();
    if (!submitted?.text.trim() || submitted.id !== value.id) return;
    const choice = routing.selected;
    const chat: ChatSubmission = {
      clientId: submitted.id, options: { assetIds: submitted.assetIds, baseVersionId: submitted.reference?.versionId },
      botIds: selectedBots.map(bot => bot.id), mentions: selectedBots.map(bot => "@" + bot.name),
      providerSelection: choice && routing.routes.length ? { providerId: choice.providerId, modelProfileId: choice.id } : undefined,
      modelRoutes: routing.routes.map(({ target, model }) => ({
        botId: target.id, modelVersionId: model?.modelVersionId ?? null, providerVersionId: model?.providerVersionId ?? null,
      })),
    };
    setError("");
    sendInFlight.current = true;
    setSending(true);
    runtime.thread.append({ content: [{ type: "text", text: submitted.text }], runConfig: { custom: { submission: chat } } });
  }

  function sendReview(bot: ChannelBot, instruction: string) {
    const { isRunning, isLoading, isSendDisabled } = runtime.thread.getState();
    if (!review || current || isRunning || isLoading || isSendDisabled || reviewInFlight.current) return;
    reviewInFlight.current = true;
    setSendingReview(true);
    setError("");
    const { item, clientId } = review;
    runtime.thread.append({
      content: [{ type: "text", text: `@${bot.name} 审阅《${item.title}》第 ${item.version} 版\n${instruction}` }],
      runConfig: { custom: { review: true, submission: { clientId, options: { reviewVersionId: item.versionId }, botIds: [bot.id] } } },
    });
  }
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport role="region" aria-label="会话消息" tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-5 sm:px-6 sm:py-7">
            <ThreadPrimitive.Empty><div className="my-auto grid gap-2 py-8 text-center">
              <h2 className="text-xl font-semibold tracking-tight">{channel ? "开始频道讨论" : "开始对话"}</h2>
              {channel && !bots.length ? <ChannelBotSetup empty canManage={canManageBots} onAdd={onAddBot} />
                : <p className="text-sm text-muted-foreground">{channel ? "发消息给成员，或在输入区选择 @Bot。" : "写下你的需求，Bot 会在这里回复。"}</p>}
            </div></ThreadPrimitive.Empty>
            <ReviewActionContext.Provider value={reviewAction}>
              <ThreadPrimitive.Messages components={messageComponents} />
            </ReviewActionContext.Provider>
          </div>
        </ThreadPrimitive.Viewport>
        <footer className="mx-auto grid w-full max-w-3xl shrink-0 gap-2 px-4 pt-2 pb-4 sm:px-6 sm:pb-5">
          {live.reconnecting && <p className="text-xs text-muted-foreground" role="status">正在重新连接…</p>}
          {error && <Alert variant="destructive"><AlertDescription>{chatErrorText(error)}</AlertDescription></Alert>}
          {review && <>
            {activity && <div className="rounded-lg border bg-muted/45 px-2.5 py-1.5"><ComposerStatus label={activity} action={stopAction} /></div>}
            <ReviewComposer key={review.clientId} item={review.item} bots={bots} busy={Boolean(current)} pending={sendingReview}
              onCancel={() => { if (!reviewInFlight.current) onCloseReview(false); }} onSend={sendReview} />
          </>}
          <MessageComposer composer={composer} channel={channel} hidden={Boolean(review)} activity={activity} stopAction={stopAction}
            stored={draft.saved} hasDraft={!!(text || assetIds.length || reference)} pending={sending} blocked={blocked} text={text}
            onEdit={text => draft.edit(value => ({ ...value, text }))} onSend={sendDraft}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <Attachments threadId={id} ids={assetIds} reference={reference} canSelectImages={routing.canSelectImages}
                imageHint={routing.imageHint} status={materials} toggle={(id, checked) => draft.edit(value => ({ ...value,
                  assetIds: checked ? [...new Set([...value.assetIds, id])].slice(0, 8) : value.assetIds.filter(other => other !== id),
                }))} clearReference={() => draft.edit(value => ({ ...value, reference: undefined }))} />
              {channel && !bots.length && <AuiIf condition={state => !state.thread.isEmpty}>
                <ChannelBotSetup canManage={canManageBots} onAdd={onAddBot} />
              </AuiIf>}
              {(!channel || bots.length > 0) && <ModelSwitcher models={models} defaultModelName={routing.defaultName}
                choice={preference.choice} channel={channel} onOpen={refreshModels} onChange={choice => {
                  setError("");
                  preference.select(choice);
                }} />}
            </div>
            {channel && bots.length > 0 && <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto p-1" role="group" aria-label="选择要调用的 Bot">
              {bots.map(bot => <Toggle type="button" variant="outline" size="sm" className="max-w-full max-md:min-h-10"
                key={bot.id} pressed={botIds.includes(bot.id)} disabled={botIds.length >= 8 && !botIds.includes(bot.id)}
                onPressedChange={pressed => draft.edit(value => ({ ...value,
                  botIds: pressed ? [...new Set([...value.botIds, bot.id])].slice(0, 8) : value.botIds.filter(id => id !== bot.id),
                }))}>
                <span className="truncate" title={"@" + bot.name}>@{bot.name}</span>
              </Toggle>)}
            </div>}
            {routing.fallback && <p className="text-xs text-muted-foreground wrap-anywhere" role="status">{routing.fallback}</p>}
            {preference.unsaved && <p className="text-xs text-destructive" role="status">模型选择仅保存在当前页面。</p>}
            {routing.blocker && <p className="text-xs text-destructive wrap-anywhere" role="status">{routing.blocker}</p>}
            {invalidBot && <div className="flex flex-wrap items-center gap-x-2 text-xs text-destructive" role="status">
              草稿中的 Bot 已不可用。
              <Button type="button" variant="ghost" size="xs" onClick={() => draft.edit(value => ({ ...value,
                botIds: value.botIds.filter(id => bots.some(bot => bot.id === id)),
              }))}>移除不可用的 Bot</Button>
            </div>}
            {selectedBots.length > 8 && <p className="text-xs text-destructive" role="status">每条消息最多调用 8 个 Bot。</p>}
            {(!channel || selectedBots.length > 0) && !routing.blocker && <p role="status"
              className={`text-xs wrap-anywhere ${blockedImage ? "text-destructive" : "text-muted-foreground"}`}>
              {routing.imageHint}{blockedImage && "请切换支持图片的模型，或移除已选图片后发送。"}
            </p>}
            {materials.checking && <p className="text-xs text-muted-foreground" role="status">正在核对草稿素材…</p>}
            {blockedMaterial && <div className="flex flex-wrap items-center gap-x-2 text-xs text-destructive" role="status">
              {materials.failed ? "暂时无法核对草稿素材。" : "部分草稿素材不存在或已失去访问权限。可以移除后重新选择。"}
              <Button type="button" variant="ghost" size="xs" onClick={materials.refresh}>重新检查</Button>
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
  const assets = useAuiState(state => state.message.metadata.custom?.attachments) as ChatAsset[] | undefined;
  return <MessagePrimitive.Root data-message-id={id} data-own={!authorId || authorId === actorId}
      className="grid max-w-[min(100%,37rem)] gap-1 justify-self-start rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere data-[own=true]:justify-self-end data-[own=true]:border-transparent data-[own=true]:bg-muted">
      <Author fallback={fallback} /><MessagePrimitive.Parts />
      {assets?.length ? <ul className="grid min-w-0 gap-2 pt-1" aria-label="消息素材">
        {assets.map(asset => <li key={asset.id} className="min-w-0"><MessageAsset asset={asset} /></li>)}
      </ul> : null}
  </MessagePrimitive.Root>;
}

function MessageMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  return <div data-streamed-reply={streaming || undefined} className="message-markdown min-w-0 max-w-full whitespace-normal wrap-anywhere">
    <Markdown text={text} />
  </div>;
}

function BotAvatar() {
  return <span className="grid size-7 place-items-center rounded-md bg-muted text-muted-foreground" aria-hidden="true"><BotIcon className="size-4" /></span>;
}

function AssistantMessage({ fallback, onPreview, onReference }: {
  fallback: string; onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void; onReference: (item: Publication) => void;
}) {
  const id = useAuiState(state => state.message.id);
  const review = useContext(ReviewActionContext);
  const execution = useAuiState(state => state.message.metadata.custom?.execution) as Execution | undefined;
  return <MessagePrimitive.Root id={execution && `task-${execution.id}`} tabIndex={execution ? -1 : undefined}
    data-task-id={execution?.id}
    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2.5 text-sm leading-relaxed wrap-anywhere focus-visible:outline-2">
    <BotAvatar />
    <div className="grid min-w-0 justify-items-start gap-1.5" data-slot="aui_assistant-message-content">
      <div className="flex flex-wrap items-center gap-2"><Author fallback={fallback} />
        {execution && execution.progress.state !== "succeeded" && <TaskBadge state={execution.progress.state} />}
      </div>
      {execution?.retryOf && <p className="text-xs text-muted-foreground">重试同一请求</p>}
      <MessagePrimitive.GroupedParts groupBy={groupBy}>
        {({ part, children }) => {
          switch (part.type) {
            case "group-reasoning": {
              const running = part.status.type === "running";
              return <ReasoningRoot streaming={running} className="w-full min-w-0">
                <ReasoningTrigger active={running} label="公开推理摘要" className="max-md:min-h-11" />
                <ReasoningContent aria-busy={running}><ReasoningText>{children}</ReasoningText></ReasoningContent>
              </ReasoningRoot>;
            }
            case "text": return <MessageMarkdown text={part.text} streaming={part.status.type === "running"
              || Boolean(execution?.progress.text && execution.id === id)} />;
            case "reasoning": return <Markdown text={part.text} />;
            case "tool-call": {
              const tool = execution?.progress.tools.find(tool => tool.id === part.toolCallId);
              const status = tool && execution ? toolStatus(tool, execution.progress.state) : part.status;
              const statusLabel = tool?.state === "denied" ? "已拒绝"
                : status?.type === "running" && tool?.state === "approved" ? "已批准，等待执行"
                : status?.type === "running" && tool?.state === "pending" ? "等待执行" : undefined;
              return part.toolUI ?? <ToolFallback {...part} status={status} statusLabel={statusLabel} />;
            }
            case "data": {
              if (part.name === "botbot-artifact") return <PreviewLink item={part.data as Publication}
                onPreview={onPreview} onReference={onReference} review={review} />;
              if (part.name === "botbot-skills") {
                const skills = part.data as NonNullable<Execution["progress"]["skills"]>;
                if (!skills.length) return <p className="text-xs text-muted-foreground">本次未加载 Skill</p>;
                return <p className="text-xs text-muted-foreground">已加载 Skill{skills.map(skill =>
                  <span key={skill.id} className="ml-2 inline-block">{skill.name} · v{skill.version}</span>)}</p>;
              }
              if (part.name === "botbot-model") {
                const { model, entered } = part.data as { model?: Execution["model"]; entered: boolean };
                const label = entered || model?.used ? "执行模型" : "任务模型";
                if (model) return <p className="text-xs text-muted-foreground wrap-anywhere">
                  {label} {model.name}（{model.modelId} · v{model.modelVersion}） · {model.provider} v{model.providerVersion}
                </p>;
                return entered ? <p className="text-xs text-muted-foreground">已进入模型生成阶段</p> : null;
              }
              return part.dataRendererUI;
            }
            case "indicator": return <span role="status" aria-label="模型正在生成回复"
              className="my-1.5 size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none" />;
            default: return null;
          }
        }}
      </MessagePrimitive.GroupedParts>
      {execution?.detail && execution.progress.state !== "cancelled" && <p role="status" className="text-xs text-muted-foreground">
        {chatErrorText(execution.detail)}
      </p>}
      {execution?.canRetry && <ActionBarPrimitive.Root className="flex">
        <ActionBarPrimitive.Reload asChild><Button type="button" variant="outline" size="sm" className="max-md:min-h-11">
          <RotateCcwIcon aria-hidden="true" />重试同一请求
        </Button></ActionBarPrimitive.Reload>
      </ActionBarPrimitive.Root>}
    </div>
  </MessagePrimitive.Root>;
}
