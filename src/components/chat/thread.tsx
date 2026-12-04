"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ContextType, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { ActionBarPrimitive, AssistantRuntimeProvider, AuiIf, BranchPickerPrimitive, ComposerPrimitive, groupPartByType, MessagePrimitive,
  SelectionToolbarPrimitive, ThreadPrimitive, WebSpeechDictationAdapter, WebSpeechSynthesisAdapter,
  useAui, useAuiState, useExternalStoreRuntime, type ThreadMessage } from "@assistant-ui/react";
import { ArrowDownIcon, BotIcon, FileTextIcon, HashIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, MessageSquareReplyIcon, PencilIcon, QuoteIcon, RotateCcwIcon, SquareIcon,
  ThumbsDownIcon, ThumbsUpIcon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { ReasoningContent, ReasoningRoot, ReasoningText, ReasoningTrigger } from "@/components/assistant-ui/elements/reasoning";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ChannelBot, ChannelMember } from "../channels";
import { isImageAsset, type ChatAsset, type MessageQuote } from "@/shared/contracts/chat";
import type { ChannelPacket } from "@/shared/contracts/channel-rtc";
import { findBotMentions, type ReplyThread } from "@/shared/contracts/channels";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Execution, TaskState } from "@/shared/contracts/activity";
import { roleLabels, type CollaborationRole } from "@/shared/contracts/collaboration";
import { ApiError, message, post } from "../api";
import { chatErrorText } from "./chat-error";
import { ModelSwitcher } from "./model-switcher";
import { sendMessage, type ChatSubmission } from "./send-message";
import { artifactTypes } from "@/components/artifacts/links";
import type { Publication } from "@/shared/contracts/artifacts";
import { assistantMessages, toolStatus, type History } from "./assistant-messages";
import { useLiveTask } from "./live-task";
import { acceptsImage, Attachments, MessageAsset, uploadMaterial, useDraftMaterials } from "./attachments";
import { editDraftText, markChatRead, submissionId, useModelPreference, type useConversationDraft } from "./conversation-inputs";
import { mentionedBots, messageModels } from "./message-models";
import { ComposerInput } from "./composer-input";
import { DeliveryReceipt, OutboxMessage, useOutbox, type PendingMessage } from "./delivery";
import { readingPositionKey, useThreadReading } from "./reading-position";
import { MessageAvatar, type ChatIdentity } from "./message-avatar";
export type { History } from "./assistant-messages";
export type Active = { id: string; state: string; actorId: string; detail?: string };
export type ReplyTarget = { messageId: string; replyId?: string; trigger: HTMLButtonElement };

const activityLabels: Record<string, string> = {
  queued: "正在连接…", running: "Bot 正在回复…", waiting_approval: "等待工具确认",
  waiting_tool: "正在准备文件…", cancel_requested: "正在停止…",
};
const EditActionContext = createContext<((id: string, body: string) => Promise<string | undefined>) | undefined>(undefined);
const MessageDisplay = createContext<{
  actor: ChatIdentity; members?: ChannelMember[]; botName: string; botId?: string; botAvatarUrl?: string | null;
  bots: ChannelBot[]; archived?: boolean; channel: boolean; speech: boolean; selectedReply?: string;
  onOpenReply?: (target: ReplyTarget) => Promise<void>;
  onOpenArtifact?: (botId: string, item: Publication, trigger: HTMLButtonElement) => void;
} | null>(null);
const messageComponents = { UserMessage, EditComposer, AssistantMessage };
const groupBy = groupPartByType({ reasoning: ["group-reasoning"] });
const scrollingKeys = new Set([" ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);
const messageTime = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function observeConnectivity(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

function ComposerStatus({ id, label }: { id: string; label?: string }) {
  return <p id={id} role="status" className={label ? "flex min-w-0 items-center gap-2 px-2 pt-0.5 text-xs text-primary" : "sr-only"}>
    {label && <><span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />{label}</>}
  </p>;
}

export function Thread({ id, history, origin, variants, archived, hasEarlier, onLoadEarlier, executions, active, recent, actor, members,
  botName, botId, botAvatarUrl, bots, channel, onPacket, onOpenReply, selectedReply, onOpenArtifact, messageLabel = "会话消息", composerPlaceholder,
  startBotId, onStarted, unavailableBot, focusMessage, focusRequest, onViewLatest,
  models, unavailableModels = [], defaultModelId, demo, reload, refreshModels, draft,
  composer }: {
  id: string; history: History[]; origin?: History; active: Active[]; recent: Active[]; actor: ChatIdentity;
  members?: ChannelMember[]; bots: ChannelBot[]; channel: boolean;
  variants?: History[]; archived?: boolean; hasEarlier?: boolean; onLoadEarlier?: () => Promise<boolean>;
  executions?: Execution[];
  startBotId?: string; onStarted?: () => Promise<void>; unavailableBot?: boolean;
  focusMessage?: string; focusRequest?: number; onViewLatest?: () => void;
  models: ChatModel[]; unavailableModels?: UnavailableModel[]; defaultModelId?: string | null; demo: boolean;
  botName: string; botId?: string; botAvatarUrl?: string | null; reload: () => Promise<void>; refreshModels: () => void;
  onPacket?: (packet: ChannelPacket) => void;
  onOpenReply?: (target: ReplyTarget) => Promise<void>;
  selectedReply?: string;
  onOpenArtifact?: (botId: string, item: Publication, trigger: HTMLButtonElement) => void;
  messageLabel?: string;
  composerPlaceholder?: string;
  draft: ReturnType<typeof useConversationDraft>;
  composer: Ref<HTMLTextAreaElement>;
}) {
  const { id: actorId, name: actorName } = actor;
  const activeTask = active.find(task => task.state !== "queued") ?? active[0];
  const composerStatusId = useId();
  const [error, setError] = useState("");
  const [submittedTask, setSubmittedTask] = useState<{ id: string; state: TaskState }>();
  const [sending, setSending] = useState(false);
  const sendInFlight = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [failedUploads, setFailedUploads] = useState<{ file: File; id: string; error: string; retry: boolean }[]>([]);
  const uploadInFlight = useRef(false);
  const { viewport, reading, loadingEarlier, loadEarlier, noteScroll, handleScroll, latest, newMessages } =
    useThreadReading({ key: readingPositionKey(actorId, id), history, focus: focusMessage, focusRequest, hasEarlier, fetchEarlier: onLoadEarlier });
  const followLatest = !focusMessage && !reading;
  const newestSequence = history.at(-1)?.seq ?? 0;
  const online = useSyncExternalStore(observeConnectivity, () => navigator.onLine, () => true);
  useEffect(() => {
    if (channel || startBotId || !followLatest || !newestSequence) return;
    const observe = () => { if (!document.hidden) markChatRead(actorId, id, newestSequence); };
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => document.removeEventListener("visibilitychange", observe);
  }, [actorId, channel, followLatest, id, newestSequence, startBotId]);
  const { value, sent } = draft;
  const { assetIds, botIds, mentions, quote, reference, text } = value;
  const materials = useDraftMaterials(id, assetIds, reference?.versionId, startBotId);
  const preference = useModelPreference(actorId, id);
  const outbox = useOutbox(actorId, id);
  const { put: putOutbox, clear: clearOutbox } = outbox;
  const durableClientIds = useMemo(() => new Set(history.filter(row => row.authorId === actorId)
    .flatMap(row => row.clientId ? [row.clientId] : [])), [history, actorId]);
  const pendingMessages = outbox.rows.filter(row => !durableClientIds.has(row.submission.clientId));
  useEffect(() => {
    if (outbox.rows.some(row => durableClientIds.has(row.submission.clientId))) {
      queueMicrotask(() => clearOutbox(durableClientIds));
    }
  }, [outbox.rows, durableClientIds, clearOutbox]);
  const selectedIds = [...new Set([...botIds, ...(mentions ?? []).map(item => item.id)])];
  const selectedBots = channel ? mentionedBots(bots, botIds, text, mentions) : [];
  const routing = messageModels({ models, unavailable: unavailableModels, preference: preference.choice, demo,
    targets: channel ? selectedBots : [{ id: botId ?? null, name: botName, modelId: defaultModelId }],
  });
  const invalidBot = channel && selectedIds.some(id => !bots.some(bot => bot.id === id));
  const blockedImage = !routing.canSelectImages && materials.assets.some(asset => isImageAsset(asset.type));
  const blockedMaterial = materials.failed || materials.unavailable.length > 0 || materials.referenceAvailable === false;
  const blocked = Boolean(archived || unavailableBot || uploading || routing.blocker || invalidBot || blockedImage || blockedMaterial || materials.checking || selectedBots.length > 8);
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  useEffect(() => {
    if (value.id && history.some(row => row.authorId === actorId && row.clientId === value.id)) {
      // A refresh can arrive after the server accepted a draft but before its response reached the sender.
      queueMicrotask(() => sent(value.id));
    }
  }, [actorId, history, sent, value.id]);
  const refreshed = useCallback(() => reloadRef.current(), []);
  const changed = useCallback(() => { void refreshed().catch(() => {}); }, [refreshed]);
  const runningExecution = executions?.find(execution => execution.id === activeTask?.id);
  const live = useLiveTask(id, runningExecution, changed);
  const visibleExecutions = useMemo(() => (executions ?? []).map(execution => execution === runningExecution && live.progress
    ? { ...execution, progress: live.progress } : execution), [executions, runningExecution, live.progress]);
  const transcript = useMemo(() => origin && !history.some(row => row.id === origin.id)
    ? [origin, ...history] : history, [history, origin]);
  const messages = useMemo(() => assistantMessages(transcript, visibleExecutions), [transcript, visibleExecutions]);
  const repository = useMemo(() => makeRepository(messages, transcript, variants ?? [], visibleExecutions),
    [messages, transcript, variants, visibleExecutions]);
  const current = activeTask ?? (submittedTask && !executions?.some(task => task.id === submittedTask.id)
    && !recent.some(task => task.id === submittedTask.id) ? submittedTask : undefined);
  const activity = current && (activityLabels[current.state] ?? "Bot 正在回复…");
  const owner = activeTask ? activeTask.actorId : actorId;
  const voice = typeof window !== "undefined" && window.isSecureContext && WebSpeechDictationAdapter.isSupported();
  const speech = typeof window !== "undefined" && "speechSynthesis" in window;
  const adapters = useMemo(() => ({
    speech: speech ? new WebSpeechSynthesisAdapter() : undefined,
    dictation: voice ? new WebSpeechDictationAdapter({
      language: navigator.languages.find(language => /^zh|^en/i.test(language)) ?? "zh-CN", interimResults: true,
    }) : undefined,
    feedback: { submit: ({ message: row, type }: { message: ThreadMessage; type: "positive" | "negative" }) => {
      void post(`/api/threads/${id}/messages/actions`, { action: "feedback", messageId: row.id, rating: type })
        .then(refreshed).catch(error => setError(message(error)));
    } },
  }), [id, refreshed, speech, voice]);

  async function dispatch(body: string, submission: ChatSubmission) {
    const pending: PendingMessage | undefined = submission.editMessageId ? undefined : {
      text: body, submission, name: actorName, state: "sending",
    };
    if (pending) putOutbox(pending);
    try {
      const { tasks, packet, replyThreadId } = await sendMessage(id, body, submission);
      if (pending) putOutbox({ ...pending, state: "confirmed" });
      if (packet) onPacket?.(packet);
      if (!replyThreadId) setSubmittedTask(tasks[0]);
      if (!submission.editMessageId) sent(submission.clientId);
      if (submission.startBotId) await onStarted?.().catch(error => setError(message(error)));
    } catch (error) {
      if (submission.editMessageId) return message(error);
      if (pending) putOutbox({ ...pending, state: error instanceof ApiError ? "failed" : "unknown", error: chatErrorText(message(error)) });
      else setError(message(error));
      if (error instanceof ApiError) { refreshModels(); materials.refresh(); }
    } finally {
      await refreshed().catch(() => {});
      sendInFlight.current = false;
      setSending(false);
    }
  }

  function recover(entry: PendingMessage, retry: boolean) {
    if (sendInFlight.current) return;
    if (retry) {
      sendInFlight.current = true;
      setSending(true);
      void dispatch(entry.text, entry.submission);
      return;
    }
    draft.edit(current => editDraftText({
      ...current, quote: entry.submission.options?.quote, assetIds: entry.submission.options?.assetIds ?? [], botIds: entry.submission.botIds,
    }, entry.text), entry.submission.clientId);
    clearOutbox(new Set([entry.submission.clientId]));
    requestAnimationFrame(() => { if (composer && typeof composer !== "function") composer.current?.focus(); });
  }

  async function saveEdit(sourceId: string, body: string) {
    const targets = channel ? mentionedBots(bots, [], body) : [];
    setError("");
    setSending(true);
    return dispatch(body, { clientId: submissionId(), editMessageId: sourceId, botIds: targets.map(bot => bot.id),
      providerSelection: routing.selected && (!channel || targets.length) ? {
        providerId: routing.selected.providerId, modelProfileId: routing.selected.id,
      } : undefined });
  }

  const runtime = useExternalStoreRuntime<ThreadMessage>({ messages, messageRepository: repository, setMessages: () => {},
    isRunning: Boolean(current || sending), isDisabled: archived || unavailableBot, hasEarlier, onLoadEarlier: loadEarlier, adapters,
    async onNew(input) {
      const submission = input.runConfig?.custom?.submission as ChatSubmission | undefined;
      const body = input.content.find(part => part.type === "text")?.text;
      if (submission && body) await dispatch(body, submission);
    },
    async onEdit(input) {
      const body = input.content.find(part => part.type === "text")?.text.trim();
      if (!body || !input.sourceId) return;
      const error = await saveEdit(input.sourceId, body);
      if (error) setError(error);
    },
    unstable_onBranchChange({ headId }) {
      if (!headId) return;
      void post(`/api/threads/${id}/messages/actions`, { action: "branch", headId })
        .then(refreshed).catch(error => { setError(message(error)); void refreshed(); });
    },
    onCancel: current && owner === actorId ? async () => {
      if (current.state === "cancel_requested") return;
      try {
        await post("/api/ag-ui", { threadId: id, runId: current.id, state: {}, tools: [], messages: [], context: [],
          forwardedProps: { operation: "cancel", taskId: current.id } });
        await refreshed();
      }
      catch (error) { setError(message(error)); }
    } : undefined,
    async onReload(_parentId, config) {
      const execution = visibleExecutions.find(item => (item.id === config.sourceId && (item.canRetry || item.canRetryDelivery))
        || (item.replyId === config.sourceId && item.canRegenerate));
      if (!execution) return;
      try {
        const mode = execution.canRetryDelivery ? "?mode=delivery" : execution.canRegenerate ? "?mode=regenerate" : "";
        const task = await post<{ id: string; state: TaskState }>(`/api/tasks/${execution.id}/retry${mode}`, {});
        setSubmittedTask(task);
        await refreshed();
      } catch (error) { setError(message(error)); }
    },
    async onRespondToToolApproval({ approvalId, approved }) {
      const task = visibleExecutions.find(item => item.actorId === actorId && item.progress.state === "waiting_approval"
        && item.progress.tools.some(tool => tool.state === "waiting_approval" && tool.decision?.id === approvalId));
      if (!task) throw new Error("该审批已处理。");
      try {
        await post("/api/ag-ui", { threadId: id, runId: submissionId(), state: {}, tools: [], messages: [], context: [],
          resume: [{ interruptId: approvalId, status: "resolved", payload: { approved } }] });
      }
      finally { await refreshed(); }
    },
  });
  const stopAction = current && owner === actorId && <ComposerPrimitive.Cancel asChild>
    <Button type="button" variant="default" size="icon" className="size-11" aria-label="停止生成" title="停止生成"
      disabled={current.state === "cancel_requested"}>
      <SquareIcon />
    </Button>
  </ComposerPrimitive.Cancel>;
  function sendDraft() {
    const { isRunning, isLoading, isSendDisabled, isDisabled } = runtime.thread.getState();
    if (blocked || current || isRunning || isLoading || isSendDisabled || isDisabled || sendInFlight.current) return;
    const submitted = draft.forSend();
    if (!submitted?.text.trim() || submitted.id !== value.id) return;
    const choice = routing.selected;
    const targetIds = selectedBots.map(bot => bot.id);
    const typed = new Set(findBotMentions(submitted.text, bots, targetIds).map(bot => bot.id));
    const chat: ChatSubmission = {
      clientId: submitted.id, options: { assetIds: submitted.assetIds, baseVersionId: submitted.reference?.versionId, quote: submitted.quote },
      botIds: targetIds, mentions: selectedBots.filter(bot => !typed.has(bot.id)).map(bot => "@" + bot.name),
      startBotId, selectedMentions: channel,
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

  async function attach(files: File[], retryId?: string) {
    if (uploadInFlight.current || archived || unavailableBot) return;
    if (!routing.canSelectImages) { setError(routing.imageHint); return; }
    let remaining = 8 - assetIds.length;
    uploadInFlight.current = true;
    setUploading(true);
    setError("");
    if (retryId) setFailedUploads(items => items.filter(item => item.id !== retryId));
    try {
      for (const file of files) {
        const failureId = submissionId();
        const invalid = !acceptsImage(file) ? "请选择 PNG、JPEG 或 WebP 图片。"
          : file.size > 5 * 1024 * 1024 ? "图片超过 5 MB。" : !remaining ? "每条消息最多可添加 8 项素材。" : "";
        if (invalid) {
          setFailedUploads(items => [...items, { file, id: failureId, error: invalid, retry: false }]);
          continue;
        }
        try {
          const asset = await uploadMaterial(id, file, startBotId);
          draft.edit(value => ({ ...value, assetIds: [...new Set([...value.assetIds, asset.id])].slice(0, 8) }));
          remaining--;
        } catch (error) {
          setFailedUploads(items => [...items, { file, id: failureId, error: message(error),
            retry: !(error instanceof ApiError) || error.status >= 500 || error.status === 429 }]);
        }
      }
    } finally { uploadInFlight.current = false; setUploading(false); }
  }

  const uploadErrors = failedUploads.length > 0 && <ul className="space-y-1 text-xs text-destructive" aria-label="未上传的素材">
    {failedUploads.map(item => <li key={item.id} className="flex flex-wrap items-center gap-x-1">
      <span role="alert" className="min-w-0 wrap-anywhere">{item.file.name} · {item.error}</span>
      {item.retry && <Button type="button" size="xs" variant="ghost" disabled={uploading}
        aria-label={"重试上传 " + item.file.name} onClick={() => void attach([item.file], item.id)}>重试</Button>}
      <Button type="button" size="xs" variant="ghost" aria-label={"移除未上传的 " + item.file.name}
        onClick={() => setFailedUploads(items => items.filter(row => row.id !== item.id))}>移除</Button>
    </li>)}
  </ul>;
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root data-slot="botbot-thread" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport ref={viewport} role="region" aria-label={messageLabel} tabIndex={0}
          autoScroll={followLatest} scrollToBottomOnInitialize={followLatest}
          scrollToBottomOnThreadSwitch={followLatest} scrollToBottomOnRunStart={followLatest}
          onScroll={event => handleScroll(event.currentTarget)}
          onWheelCapture={event => { if (event.deltaY && !event.ctrlKey) noteScroll(); }}
          onTouchMoveCapture={() => noteScroll(1600)}
          onPointerDownCapture={event => { if (event.target === event.currentTarget) noteScroll(1600); }}
          onPointerMoveCapture={event => { if (event.buttons === 1 && event.target === event.currentTarget) noteScroll(); }}
          onKeyDownCapture={event => {
            if (scrollingKeys.has(event.key) && !(event.target as Element).closest("input, textarea, select, [contenteditable]")) noteScroll();
          }}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2">
          <div className="chat-transcript mx-auto flex min-h-full w-full max-w-4xl flex-col px-3 sm:px-5">
            {hasEarlier && <Button type="button" className="self-center" variant="outline" size="sm" disabled={loadingEarlier}
              onClick={() => void loadEarlier()}>{loadingEarlier ? "正在加载…" : "加载更早的消息"}</Button>}
            {!pendingMessages.length && <AuiIf condition={state => state.thread.isEmpty}>
              <div className="my-auto grid justify-items-center gap-3 py-7 text-center">
                <span className={channel ? "channel-mark size-12" : "chat-welcome-mark"}>
                  {channel ? <HashIcon aria-hidden="true" /> : <BotIcon aria-hidden="true" />}
                </span>
                <h2 className="text-xl font-semibold tracking-tight">{channel ? "开始频道讨论" : `与 ${botName} 对话`}</h2>
                <p className="max-w-64 text-sm leading-relaxed text-muted-foreground">{channel
                  ? bots.length ? "发送消息，或输入 @ 选择要回复你的 Bot。" : "发送一条消息开始。"
                  : "发一条消息即可开始。"}</p>
              </div>
            </AuiIf>}
            <MessageDisplay.Provider value={{ actor, members, botName, botId, botAvatarUrl, bots, archived, channel, speech,
              onOpenReply, selectedReply, onOpenArtifact }}>
              <EditActionContext.Provider value={saveEdit}>
                <ThreadPrimitive.Messages components={messageComponents} />
              </EditActionContext.Provider>
            </MessageDisplay.Provider>
            {pendingMessages.map(row => <OutboxMessage key={row.submission.clientId} row={row} actor={actor} retrying={sending}
              onRetry={() => recover(row, true)} onRestore={() => recover(row, false)} />)}
          </div>
        </ThreadPrimitive.Viewport>
        {!archived && <SelectionToolbarPrimitive.Root className="z-50 rounded-md border bg-popover p-1 shadow-md">
          <SelectionToolbarPrimitive.Quote asChild><Button type="button" size="sm" variant="ghost"><QuoteIcon />引用选中内容</Button></SelectionToolbarPrimitive.Quote>
        </SelectionToolbarPrimitive.Root>}
        <footer className="chat-footer mx-auto grid w-full max-w-4xl shrink-0 gap-2 px-3 pt-2 sm:px-5">
          {(focusMessage || reading) && <Button type="button" variant="outline" size="sm" className="justify-self-end max-md:min-h-11"
            onClick={() => latest(onViewLatest)}><ArrowDownIcon />回到最新{newMessages > 0 && <span> · {newMessages} 条新消息</span>}</Button>}
          {!online && <p className="text-xs text-muted-foreground" role="status">
            已离线。{draft.saved ? "草稿保存在此浏览器。" : "保持此页打开可保留草稿。"}
          </p>}
          {live.reconnecting && <p className="text-xs text-muted-foreground" role="status">正在重新连接…</p>}
          {error && <Alert variant="destructive"><AlertDescription>{chatErrorText(error)}</AlertDescription></Alert>}
          {archived || unavailableBot ? <p className="rounded-md border p-3 text-sm text-muted-foreground">{archived
            ? "此会话已归档。恢复后可继续发送。" : "这个 Bot 已不可用，仍可查看之前的消息。请从侧栏选择其他 Bot。"}</p> :
          <ComposerInput composer={composer} channel={channel} bots={bots} text={text} mentions={mentions} quote={quote}
            placeholder={composerPlaceholder} statusId={composerStatusId}
            onQuote={quote => draft.edit(value => ({ ...value, quote }))} dictation={voice}
            pending={sending} paused={Boolean(current)} blocked={blocked}
            stopAction={stopAction}
            onFiles={files => void attach(files)} onSend={sendDraft}
            onEdit={(text, choice) => draft.edit(value => editDraftText(value, text, choice))}
            status={<>
              <ComposerStatus id={composerStatusId}
                label={activity ?? (uploading ? "正在上传素材…" : sending ? "正在发送…": undefined)} />
              {!draft.saved && (text || assetIds.length || reference) && <p className="text-xs text-destructive" role="status">浏览器未保存草稿。</p>}
            </>} toolbar={<>
              <Attachments threadId={id} draftBotId={startBotId} ids={assetIds} reference={reference} canSelectImages={routing.canSelectImages}
                imageHint={routing.imageHint} status={materials} toggle={(id, checked) => draft.edit(value => ({ ...value,
                  assetIds: checked ? [...new Set([...value.assetIds, id])].slice(0, 8) : value.assetIds.filter(other => other !== id),
                }))} clearReference={() => draft.edit(value => ({ ...value, reference: undefined }))}
                onFiles={attach} uploading={uploading} uploadErrors={uploadErrors} />
              {models.length > 0 && (!channel || selectedBots.length > 0) && <ModelSwitcher models={models} defaultModelName={routing.defaultName}
                choice={preference.choice} channel={channel} onOpen={refreshModels} onChange={choice => {
                  setError("");
                  preference.select(choice);
                }} />}
            </>}>
            {uploadErrors}
            {routing.fallback && (!channel || selectedBots.length > 0) && <p className="text-xs text-muted-foreground wrap-anywhere" role="status">{routing.fallback}</p>}
            {preference.unsaved && <p className="text-xs text-destructive" role="status">模型选择仅保存在当前页面。</p>}
            {routing.blocker && <p className="text-xs text-destructive wrap-anywhere" role="status">{routing.blocker}</p>}
            {invalidBot && <div className="flex flex-wrap items-center gap-x-2 text-xs text-destructive" role="status">
              草稿中的 Bot 已不可用。
              <Button type="button" variant="ghost" size="xs" onClick={() => draft.edit(value => ({ ...value,
                botIds: value.botIds.filter(id => bots.some(bot => bot.id === id)),
                mentions: value.mentions?.filter(item => bots.some(bot => bot.id === item.id)),
              }))}>移除不可用的 Bot</Button>
            </div>}
            {selectedBots.length > 8 && <p className="text-xs text-destructive" role="status">每条消息最多调用 8 个 Bot。</p>}
            {blockedImage && !routing.blocker && <p role="status" className="text-xs text-destructive wrap-anywhere">
              {routing.imageHint} 请切换支持图片的模型，或移除已选图片后发送。
            </p>}
            {materials.checking && <p className="text-xs text-muted-foreground" role="status">正在核对草稿素材…</p>}
            {blockedMaterial && <div className="flex flex-wrap items-center gap-x-2 text-xs text-destructive" role="status">
              {materials.failed ? "暂时无法核对草稿素材。" : "部分草稿素材不存在或已失去访问权限。可以移除后重新选择。"}
              <Button type="button" variant="ghost" size="xs" onClick={materials.refresh}>重新检查</Button>
            </div>}
          </ComposerInput>}
        </footer>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function makeRepository(active: ThreadMessage[], history: History[], variants: History[], executions: Execution[]) {
  const listed = new Set(active.map(row => row.id));
  const alternatives = variants.filter(row => !listed.has(row.id)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const rendered = new Map(assistantMessages(alternatives, executions.filter(row => row.replyId)).map(row => [row.id, row]));
  const messages: { message: ThreadMessage; parentId: string | null }[] =
    active.map((message, index) => ({ message, parentId: index ? active[index - 1].id : null }));
  for (const row of alternatives) {
    if (row.parentId && !listed.has(row.parentId)) continue;
    const message = rendered.get(row.id);
    if (message) {
      messages.push({ message, parentId: row.parentId ?? null });
      listed.add(row.id);
    }
  }
  const headId = active.at(-1)?.id ?? null;
  if (!alternatives.length) return { headId, messages };

  // Assistant UI numbers siblings in insertion order. Seed every branch with
  // the same order even when the selected branch supplied the active messages.
  const positions = new Map([...history, ...variants].map(row => [row.id, row.seq]));
  const siblingsByParent = new Map<string | null, typeof messages>();
  for (const entry of messages) {
    const siblings = siblingsByParent.get(entry.parentId);
    if (siblings) siblings.push(entry);
    else siblingsByParent.set(entry.parentId, [entry]);
  }
  const ordered: typeof messages = [];
  const position = (entry: (typeof messages)[number]) => positions.get(entry.message.id) ?? Number.MAX_SAFE_INTEGER;
  function append(parentId: string | null) {
    const siblings = siblingsByParent.get(parentId);
    if (!siblings) return;
    for (const entry of siblings.sort((a, b) => position(a) - position(b))) {
      ordered.push(entry);
      append(entry.message.id);
    }
  }
  append(null);
  return { headId, messages: ordered };
}

function EditComposer() {
  const aui = useAui();
  const id = useAuiState(state => state.message.id);
  const body = useAuiState(state => state.composer.text);
  const save = useContext(EditActionContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const source = useRef<HTMLDivElement>(null);
  return <div ref={source}>
    <Dialog open onOpenChange={open => { if (!open && !pending.current) aui.composer().cancel(); }}>
      <DialogContent showClose={!busy} onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus(); }}
        onEscapeKeyDown={event => { if (pending.current) event.preventDefault(); }}
        onPointerDownOutside={event => { if (pending.current) event.preventDefault(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const thread = source.current?.closest('[data-slot="botbot-thread"]');
          requestAnimationFrame(() => {
            (thread?.querySelector<HTMLElement>(`[data-message-id="${id}"] [aria-label="编辑消息"]`)
              ?? thread?.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息"]'))?.focus();
          });
        }}>
        <DialogHeader><DialogTitle>编辑消息</DialogTitle><DialogDescription>保存后更新当前对话。</DialogDescription></DialogHeader>
        <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault();
          if (pending.current || !body.trim() || !save) return;
          pending.current = true;
          setBusy(true);
          setError("");
          const failure = await save(id, body.trim());
          pending.current = false;
          if (failure) { setError(failure); setBusy(false); }
          else aui.composer().cancel();
        }}>
          <ComposerPrimitive.Input asChild submitMode="none"><Textarea ref={field} aria-label="编辑消息"
            className="min-h-28" maxLength={16000} readOnly={busy} /></ComposerPrimitive.Input>
          {error && <p role="alert" className="error">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <ComposerPrimitive.Cancel asChild><Button type="button" variant="ghost" disabled={busy}>取消</Button></ComposerPrimitive.Cancel>
            <Button type="submit" disabled={busy || !body.trim()}>{busy ? "正在保存…" : "保存并发送"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}

function BranchPicker({ disabled }: { disabled?: boolean }) {
  return <BranchPickerPrimitive.Root hideWhenSingleBranch aria-label="消息分支" className="flex items-center gap-1 text-xs tabular-nums">
    <BranchPickerPrimitive.Previous asChild><Button disabled={disabled} type="button" variant="ghost" size="icon-sm"
      className="max-md:size-10" aria-label="上一分支"><ChevronLeftIcon /></Button></BranchPickerPrimitive.Previous>
    <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
    <BranchPickerPrimitive.Next asChild><Button disabled={disabled} type="button" variant="ghost" size="icon-sm"
      className="max-md:size-10" aria-label="下一分支"><ChevronRightIcon /></Button></BranchPickerPrimitive.Next>
  </BranchPickerPrimitive.Root>;
}

function CopyMessage() {
  const content = useAuiState(state => state.message.content);
  const [copied, setCopied] = useState(false);
  const text = content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
  const control = <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10"
    aria-label={copied ? "已复制消息" : "复制消息"} title={copied ? "已复制" : "复制消息"} disabled={!text}><CopyIcon /></Button>;
  if (typeof navigator !== "undefined" && navigator.clipboard) return <ActionBarPrimitive.Copy asChild>{control}</ActionBarPrimitive.Copy>;
  return <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10"
    aria-label={copied ? "已复制消息" : "复制消息"} disabled={!text} onClick={event => {
      const button = event.currentTarget;
      const field = document.createElement("textarea");
      field.value = text;
      field.className = "sr-only";
      document.body.append(field);
      field.select();
      setCopied(document.execCommand("copy"));
      field.remove();
      button.focus();
    }}><CopyIcon /></Button>;
}

function MessageByline({ name, receipt, children }: { name: string; receipt?: boolean; children?: ReactNode }) {
  const createdAt = useAuiState(state => state.message.createdAt);
  const dated = useAuiState(state => state.message.metadata.custom?.dated === true);
  return <div className="chat-byline">
    <strong>{name}</strong>
    {dated && createdAt && Number.isFinite(createdAt.valueOf()) && <time dateTime={createdAt.toISOString()} title={createdAt.toLocaleString("zh-CN")}>
      {messageTime.format(createdAt)}
    </time>}
    {receipt && <DeliveryReceipt />}
    {children}
  </div>;
}

function avatarFor(display: NonNullable<ContextType<typeof MessageDisplay>>, id: string | null | undefined, bot: boolean) {
  if (bot) return display.bots.find(person => person.id === id)?.avatarUrl
    ?? (id === display.botId ? display.botAvatarUrl : undefined);
  return id === display.actor.id ? display.actor.avatarUrl : display.members?.find(person => person.id === id)?.avatarUrl;
}

function ReplyButton({ reply }: { reply?: ReplyThread }) {
  const display = useContext(MessageDisplay)!;
  const id = useAuiState(state => state.message.id);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  if (!display.onOpenReply || (!reply && display.archived)) return null;
  const active = Boolean(reply && reply.id === display.selectedReply);
  const participants = reply?.participants ?? [];
  return <>
    <Button type="button" size="sm" variant="ghost" data-reply-for={id} data-reply-id={reply?.id}
      aria-label={reply?.replies ? undefined : "在回复线程中回复"} title={reply?.replies
        ? participants.map(person => person.name).join("、") || undefined : "在回复线程中回复"}
      aria-controls={active ? "reply-thread" : undefined} aria-expanded={active} disabled={opening}
      className={reply ? "chat-reply-summary w-fit max-w-full" : "chat-reply-quick"}
      onClick={async event => {
        setOpening(true);
        setError("");
        try { await display.onOpenReply?.({ messageId: id, replyId: reply?.id, trigger: event.currentTarget }); }
        catch (error) { setError(message(error)); }
        finally { setOpening(false); }
      }}>
      {participants.length ? <span className="reply-participants" aria-hidden="true">
        {participants.map(person => <MessageAvatar key={person.role + ":" + (person.id ?? person.name)} small {...person}
          bot={person.role === "assistant"} avatarUrl={avatarFor(display, person.id, person.role === "assistant")} />)}
      </span> : <MessageSquareReplyIcon aria-hidden="true" />}
      {reply && <span>{reply.replies ? `${reply.replies} 条回复` : "打开回复线程"}</span>}
      {Boolean(reply?.replies) && <ChevronRightIcon aria-hidden="true" />}
    </Button>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </>;
}

function UserMessage() {
  const display = useContext(MessageDisplay)!;
  const id = useAuiState(state => state.message.id);
  const authorId = useAuiState(state => state.message.metadata.custom?.authorId) as History["authorId"];
  const authorName = useAuiState(state => state.message.metadata.custom?.authorName);
  const assets = useAuiState(state => state.message.metadata.custom?.attachments) as ChatAsset[] | undefined;
  const reply = useAuiState(state => state.message.metadata.custom?.reply) as ReplyThread | undefined;
  const quote = useAuiState(state => state.message.metadata.custom?.quote) as MessageQuote | undefined;
  const editable = useAuiState(state => state.message.metadata.custom?.editable !== false);
  const origin = useAuiState(state => state.message.metadata.custom?.origin === true);
  const own = authorId === display.actor.id;
  const name = typeof authorName === "string" && authorName ? authorName : own ? display.actor.name : "频道成员";
  return <>
    {origin && <div className="chat-origin-label">原消息</div>}
    <MessagePrimitive.Root data-message-id={id} data-own={own} data-reply-origin={origin || undefined} tabIndex={-1} className="chat-message">
      <MessageAvatar name={name} id={authorId} avatarUrl={avatarFor(display, authorId, false)} />
      <div className="chat-message-body">
        <MessageByline name={name} receipt={display.channel && own && !origin}>
          {!reply && <ReplyButton />}
        </MessageByline>
        <div className="chat-bubble">
          {quote && <blockquote className="border-l-2 border-muted-foreground/40 pl-2 text-xs text-muted-foreground">{quote.text}</blockquote>}
          <MessagePrimitive.Parts>{({ part }) => part.type === "text" ? <MessageMarkdown text={part.text} /> : null}</MessagePrimitive.Parts>
          {assets?.length ? <ul className="grid min-w-0 gap-2 pt-1" aria-label="消息素材">
            {assets.map(asset => <li key={asset.id} className="min-w-0"><MessageAsset asset={asset} /></li>)}
          </ul> : null}
        </div>
        {reply && <ReplyButton reply={reply} />}
        <ActionBarPrimitive.Root hideWhenRunning className="chat-action-bar flex flex-wrap items-center gap-0.5">
          <CopyMessage />
          {own && editable && !display.archived && <AuiIf condition={state => !state.thread.isRunning}>
            <ActionBarPrimitive.Edit asChild><Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10"
              aria-label="编辑消息" title="编辑消息"><PencilIcon /></Button></ActionBarPrimitive.Edit>
          </AuiIf>}
          <BranchPicker disabled={display.archived} />
        </ActionBarPrimitive.Root>
      </div>
    </MessagePrimitive.Root>
    {origin && <div className="chat-replies-label">回复</div>}
  </>;
}

function MessageMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  return <div data-aui-quote-selectable data-streamed-reply={streaming || undefined} className="message-markdown min-w-0 max-w-full whitespace-normal wrap-anywhere">
    <Markdown text={text} />
  </div>;
}

function CollaborationReceiptDetails({ role, summary, approvalPending, children }: {
  role?: CollaborationRole | null; summary?: string; approvalPending?: boolean; children: ReactNode;
}) {
  if (!role || role === "lead") return children;
  return <div className="grid w-full min-w-0 gap-1.5" data-collaboration-receipt={role}>
    {summary && <p className="text-sm" data-receipt-summary>{summary}</p>}
    <details className="rounded-md border px-3" open={approvalPending || undefined}>
      <summary className="min-h-9 cursor-pointer content-center text-xs font-medium focus-visible:outline-2 max-md:min-h-11">
        查看{roleLabels[role]}回执全文
      </summary>
      <div className="grid min-w-0 gap-1.5 pb-2">{children}</div>
    </details>
  </div>;
}

function AssistantMessage() {
  const display = useContext(MessageDisplay)!;
  const id = useAuiState(state => state.message.id);
  const execution = useAuiState(state => state.message.metadata.custom?.execution) as Execution | undefined;
  const author = useAuiState(state => state.message.metadata.custom?.authorName);
  const key = useAuiState(state => state.message.metadata.custom?.authorBotId);
  const reply = useAuiState(state => state.message.metadata.custom?.reply) as ReplyThread | undefined;
  const origin = useAuiState(state => state.message.metadata.custom?.origin === true);
  const name = typeof author === "string" && author ? author : display.channel ? "Bot" : display.botName;
  const botId = typeof key === "string" ? key : display.botId;
  const { archived, speech } = display;
  return <>
    {origin && <div className="chat-origin-label">原消息</div>}
    <MessagePrimitive.Root id={execution && `task-${execution.id}`} tabIndex={-1}
      data-task-id={execution?.id} data-message-id={id} data-own="false" data-bot="true" data-reply-origin={origin || undefined} className="chat-message">
      <MessageAvatar name={name} id={botId} avatarUrl={avatarFor(display, botId, true)} bot />
      <div className="chat-message-body" data-slot="aui_assistant-message-content">
        <MessageByline name={name}>{!reply && (!execution || execution.replyId) && <ReplyButton />}</MessageByline>
        <div className="chat-bubble">
          <CollaborationReceiptDetails role={execution?.collaborationRole}
            summary={execution?.progress.receiptSummary} approvalPending={execution?.progress.state === "waiting_approval"}>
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
                    if (part.name === "botbot-artifact") {
                      const item = part.data as Publication;
                      const kind = item.kind && artifactTypes[item.kind];
                      const Icon = kind ? kind.Icon : FileTextIcon;
                      const source = item.source?.botId ?? botId;
                      const contents = <>
                        <span className="bot-avatar grid size-8 shrink-0 place-items-center rounded-md"><Icon className="size-4" aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1"><span className="block font-medium wrap-anywhere">{item.title}</span>
                          <span className="block text-xs text-muted-foreground">{kind?.label ?? "文件"} · 第 {item.version} 版</span></span>
                        <ChevronRightIcon aria-hidden="true" />
                      </>;
                      const className = "h-auto w-fit max-w-full min-w-0 justify-start gap-2.5 rounded-lg bg-card px-2.5 py-2 text-left whitespace-normal";
                      return <div data-testid="artifact-card" className="min-w-0">
                        {source && display.onOpenArtifact ? <Button type="button" variant="outline" className={className} aria-label={"预览 " + item.title}
                          onClick={event => display.onOpenArtifact?.(source, item, event.currentTarget)}>{contents}</Button> :
                          <Button asChild variant="outline" className={className}><Link aria-label={"预览 " + item.title}
                            href={`/artifacts/${item.id}?version=${item.versionId}`}>{contents}</Link></Button>}
                      </div>;
                    }
                    if (part.name === "botbot-skills" || part.name === "botbot-model") return null;
                    return part.dataRendererUI;
                  }
                  case "indicator": return <span role="status" aria-label="模型正在生成回复"
                    className="my-1.5 size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none" />;
                  default: return null;
                }
              }}
            </MessagePrimitive.GroupedParts>
          </CollaborationReceiptDetails>
          {execution?.progress.delivery === "uploading" && <p role="status" className="text-xs text-muted-foreground">正在保存文件…</p>}
          {execution?.progress.state === "cancelled" && <p role="status" className="text-xs text-muted-foreground">已停止生成</p>}
          {execution?.detail && execution.progress.state !== "cancelled" && <p role="status" className="text-xs text-muted-foreground">
            {chatErrorText(execution.detail)}
          </p>}
          {execution?.remoteOutcomeUnknown && ["failed", "cancelled", "needs_attention"].includes(execution.progress.state)
            && <p role="status" className="text-xs text-muted-foreground">远程工具结果待确认。请在连接的系统查看执行回执。</p>}
        </div>
        {reply && <ReplyButton reply={reply} />}
        <ActionBarPrimitive.Root hideWhenRunning className="chat-action-bar flex flex-wrap items-center gap-0.5">
          {!archived && execution?.canRetryDelivery && <ActionBarPrimitive.Reload asChild>
            <Button type="button" variant="outline" size="sm" className="max-md:min-h-11">
              <RotateCcwIcon aria-hidden="true" />重试保存文件
            </Button>
          </ActionBarPrimitive.Reload>}
          {execution?.replyId && <><CopyMessage />
            {speech && <>
              <ActionBarPrimitive.Speak asChild><Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="朗读回复" title="朗读回复"><Volume2Icon /></Button></ActionBarPrimitive.Speak>
              <AuiIf condition={state => state.message.speech != null}><ActionBarPrimitive.StopSpeaking asChild>
                <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="停止朗读"><VolumeXIcon /></Button>
              </ActionBarPrimitive.StopSpeaking></AuiIf>
            </>}
            <ActionBarPrimitive.FeedbackPositive asChild><Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10 aria-pressed:bg-muted"
              aria-label="回复有帮助" title="回复有帮助"><ThumbsUpIcon /></Button></ActionBarPrimitive.FeedbackPositive>
            <ActionBarPrimitive.FeedbackNegative asChild><Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10 aria-pressed:bg-muted"
              aria-label="回复没有帮助" title="回复没有帮助"><ThumbsDownIcon /></Button></ActionBarPrimitive.FeedbackNegative>
          </>}
          {!archived && execution?.canRegenerate && <ActionBarPrimitive.Reload asChild>
            <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="重新生成回复" title="重新生成回复"><RotateCcwIcon /></Button>
          </ActionBarPrimitive.Reload>}
          {!archived && execution?.canRetry && <ActionBarPrimitive.Reload asChild><Button type="button" variant="outline" size="sm" className="max-md:min-h-11">
            <RotateCcwIcon aria-hidden="true" />重试回复
          </Button></ActionBarPrimitive.Reload>}
          <BranchPicker disabled={archived} />
        </ActionBarPrimitive.Root>
      </div>
    </MessagePrimitive.Root>
    {origin && <div className="chat-replies-label">回复</div>}
  </>;
}
