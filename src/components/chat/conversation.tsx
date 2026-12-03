"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { BotIcon, FilesIcon, HashIcon, ListTodoIcon, UserRoundIcon, UsersIcon } from "lucide-react";
import { ArtifactPane } from "@/components/artifacts/pane";
import { ArtifactCatalog } from "@/components/artifacts/catalog";
import { Preview } from "@/components/artifacts/preview";
import type { ReviewAction } from "@/components/artifacts/review-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ChannelSettings, InviteMember, type BindableBot, type ChannelBot, type ChannelMember } from "../channels";
import { BotAvatar } from "../bot-cards";
import { BotChatControls, type BotChats } from "./bot-chat-controls";
import { Memories } from "./memories";
import { ThreadDetails } from "./details";
import type { ReviewDraft } from "./review-composer";
import { Thread, type Active, type History } from "./thread";
import type { ArtifactListing, Publication } from "@/shared/contracts/artifacts";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Execution } from "@/shared/contracts/activity";
import { submissionId, useConversationDraft } from "./conversation-inputs";
import type { useChannelRtc } from "./channel-rtc";
import { useConversationHistory } from "./conversation-history";
import { ReplyThread } from "./reply-thread";
import { MessageSearch } from "./message-search";
import { CreateCollaboration } from "./collaboration";

export type ConversationSnapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string; botId?: string; archivedAt?: string | null;
    mainThreadId?: string | null; parentMessageId?: string | null };
  botName?: string;
  chatBot?: { id: string; name: string; avatarUrl?: string | null; available: boolean };
  focus?: string;
  collaboration?: { id: string; version: number };
  variants?: History[];
  hasEarlier?: boolean;
  defaultModelId?: string | null;
  history: History[]; active: Active[]; recent: Active[]; artifacts: ArtifactListing[];
  executions?: Execution[];
  channelCursor: number; bots: ChannelBot[]; members?: ChannelMember[];
};

type Panel = { kind: "list" } | { kind: "preview"; item: Publication; opening: number;
  replyId?: string; replyReference?: (item: Publication) => void; replyReview?: ReviewAction };

export function Conversation({ snapshot, actor, canManageChannel, bindable, models, unavailableModels, demo, heading, sidebarTrigger, notice,
  channelName, replyId, replyFocus, messageFocus, focusRequest, onOpenReply, onCloseReply, onOpenMessage, onViewLatest,
  realtime, syncLabel, draftChat, focusComposer, botChats, onStarted,
  onRefresh, onRefreshBindable, onReloadError, onLeave }: {
  snapshot: ConversationSnapshot; actor: { id: string; name: string }; canManageChannel: boolean; bindable: BindableBot[];
  models: ChatModel[]; unavailableModels: UnavailableModel[]; demo: boolean;
  heading: Ref<HTMLHeadingElement>; sidebarTrigger: Ref<HTMLButtonElement>; notice?: ReactNode;
  channelName?: string; replyId?: string; onOpenReply: (id: string) => void; onCloseReply: () => void;
  replyFocus?: string; messageFocus?: string; focusRequest?: number;
  onOpenMessage: (threadId: string, messageId: string, mainThreadId?: string) => void; onViewLatest: () => void;
  realtime?: ReturnType<typeof useChannelRtc>;
  syncLabel?: string;
  draftChat?: boolean; focusComposer?: boolean; botChats?: BotChats; onStarted?: () => Promise<void>;
  onRefresh: () => Promise<void>; onRefreshBindable: () => Promise<void>; onReloadError: (error: unknown) => void; onLeave: () => void;
}) {
  const { thread, active, recent, artifacts, bots } = snapshot;
  const draft = useConversationDraft(actor.id, thread.id);
  const [panel, setPanel] = useState<Panel>();
  const [review, setReview] = useState<ReviewDraft>();
  const [docked, setDocked] = useState(false);
  const history = useConversationHistory(snapshot, onReloadError);
  const previewOpenings = useRef(0);
  const savedAnchor = useRef<{ view: HTMLElement; id: string; offset: number }>(null);
  const body = useRef<HTMLDivElement>(null);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const replyOpener = useRef<HTMLButtonElement | null>(null);
  const closingReply = useRef<string | undefined>(undefined);
  const composer = useRef<HTMLTextAreaElement>(null);
  const channel = thread.kind === "channel";
  const main = channel && thread.id === thread.mainThreadId;
  const title = main ? thread.name : channelName ?? thread.name;
  const online = realtime?.state.online ?? [];
  const Icon = channel ? HashIcon : BotIcon;
  const settingsLabel = channel ? "频道设置" : "个人记忆";
  const previewReplyId = panel?.kind === "preview" ? panel.replyId : undefined;
  if (previewReplyId && previewReplyId !== replyId) setPanel(undefined);
  const replyPreview = Boolean(previewReplyId && previewReplyId === replyId);
  const dockedReply = docked && replyPreview;
  const compactHeader = Boolean(replyId || (panel && docked));
  const pendingApproval = active.find(task => task.state === "waiting_approval" && task.actorId === actor.id);

  useEffect(() => {
    if (focusComposer) composer.current?.focus({ preventScroll: true });
  }, [focusComposer]);

  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDocked(entry.contentRect.width >= 960));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const openReply = useCallback((id: string, trigger: HTMLButtonElement) => {
    replyOpener.current = trigger;
    onOpenReply(id);
  }, [onOpenReply]);

  useEffect(() => {
    if (replyId || !closingReply.current) return;
    const id = closingReply.current;
    closingReply.current = undefined;
    const trigger = replyOpener.current?.isConnected ? replyOpener.current
      : body.current?.querySelector<HTMLButtonElement>(`[data-reply-id="${CSS.escape(id)}"]`);
    (trigger ?? composer.current)?.focus({ preventScroll: true });
  }, [replyId]);

  function rememberReadingPosition(inReply = false) {
    if (!docked || (replyId && !inReply)) return;
    const view = body.current?.querySelector<HTMLElement>(inReply ? '[aria-label="回复线程消息"]' : '[aria-label="会话消息"]');
    if (!view?.clientHeight || view.scrollHeight - view.clientHeight - view.scrollTop < 40) return;
    const top = view.getBoundingClientRect().top;
    const item = [...view.querySelectorAll<HTMLElement>("[data-message-id]")].find(node => node.getBoundingClientRect().bottom > top);
    if (item?.dataset.messageId) savedAnchor.current = { view, id: item.dataset.messageId, offset: item.getBoundingClientRect().top - top };
  }

  useLayoutEffect(() => {
    const saved = savedAnchor.current;
    if (!saved) return;
    savedAnchor.current = null;
    const element = saved.view.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(saved.id)}"]`);
    if (element && saved.view.clientHeight) {
      const offset = Math.max(1 - element.offsetHeight, saved.offset);
      saved.view.scrollTop += element.getBoundingClientRect().top - saved.view.getBoundingClientRect().top - offset;
    }
  }, [panel]);

  function closePanel(focus = opener.current) {
    rememberReadingPosition(replyPreview);
    setPanel(undefined);
    requestAnimationFrame(() => {
      const fallback = replyPreview ? body.current?.querySelector<HTMLElement>('[aria-label="回复线程消息"]') : catalogButton.current;
      (focus?.isConnected ? focus : fallback)?.focus({ preventScroll: true });
    });
  }

  function openPreview(item: Publication, trigger: HTMLAnchorElement | null, replyReference?: (item: Publication) => void, replyReview?: ReviewAction) {
    const sourceReply = replyReference ? replyId : undefined;
    rememberReadingPosition(Boolean(sourceReply));
    opener.current = trigger?.closest("#thread-artifacts") ? catalogButton.current : trigger;
    setPanel({ kind: "preview", item, opening: ++previewOpenings.current, replyId: sourceReply, replyReference, replyReview });
  }

  function dismissReplyPreview() {
    if (dockedReply) rememberReadingPosition(true);
    setPanel(undefined);
  }

  function reference(item: Publication) {
    draft.edit(value => ({ ...value, reference: { versionId: item.versionId, title: `${item.title} · 第 ${item.version} 版` } }));
    if (panel) closePanel(composer.current);
    else composer.current?.focus({ preventScroll: true });
  }

  function openSource(threadId: string, messageId: string) {
    rememberReadingPosition(replyPreview);
    setPanel(undefined);
    onOpenMessage(threadId, messageId, main ? thread.id : undefined);
  }

  const reviewAction: ReviewAction | undefined = channel ? { disabled: Boolean(review), open: (item, trigger) => {
    if (review) return;
    reviewOpener.current = trigger.closest("#thread-artifacts") ? catalogButton.current : trigger;
    const clientId = submissionId();
    setPanel(undefined);
    setReview({ item, clientId });
  } } : undefined;

  function closeReview(submitted: boolean) {
    const trigger = reviewOpener.current;
    setReview(undefined);
    requestAnimationFrame(() => {
      (submitted || !trigger?.isConnected ? composer.current : trigger)?.focus({ preventScroll: true });
    });
  }

  return <div ref={body} data-chat-draft={draftChat || undefined} className="flex min-h-0 min-w-0 flex-1">
    <div className={`${dockedReply ? "hidden" : replyId ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-1 flex-col`}>
    <header className={`grid min-h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1 gap-y-1 border-b px-2 py-2 sm:gap-x-2 sm:px-4 ${compactHeader ? "" : "lg:flex"}`}>
      <SidebarTrigger ref={sidebarTrigger} className="size-11 md:size-9" aria-label="切换会话侧栏" />
      <div className="mr-auto flex min-w-0 flex-1 items-center gap-2.5">
        {snapshot.chatBot ? <BotAvatar name={snapshot.chatBot.name} url={snapshot.chatBot.avatarUrl} compact />
          : <span className="hidden size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground sm:grid" aria-hidden="true"><Icon className="size-[1.125rem]" /></span>}
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} title={title}
            className="line-clamp-2 rounded-sm text-base leading-tight font-semibold wrap-anywhere focus-visible:outline-2 sm:text-lg md:block md:truncate">{title}</h1>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            {!snapshot.chatBot && <Icon className="size-3 sm:hidden" aria-hidden="true" />}
            {main ? <span className="truncate">主对话</span>
              : channel && thread.mainThreadId ? <>
                <span className="truncate">{thread.name}</span>
                <Link className="shrink-0 underline underline-offset-2" href={`/?thread=${thread.mainThreadId}`}>返回主对话</Link>
              </>
              : <span className="min-w-0 truncate" title={snapshot.botName}>{draftChat ? "新 Chat" : snapshot.botName ?? "演示 Bot"}
                {snapshot.chatBot && !snapshot.chatBot.available && " · 已不可用"}</span>}
          </p>
        </div>
      </div>
      {title.length > 36 && <Sheet>
        <SheetTrigger asChild><Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0 px-2 text-muted-foreground md:min-h-8"
          aria-label={channel ? "查看频道全名" : "查看会话全名"}>全名</Button></SheetTrigger>
        <SheetContent side="top" className="max-h-dvh gap-0">
          <SheetHeader className="min-h-0 pr-14">
            <SheetTitle>{channel ? "频道全名" : "会话全名"}</SheetTitle>
            <SheetDescription className="overflow-y-auto text-base text-foreground wrap-anywhere">{title}</SheetDescription>
          </SheetHeader>
        </SheetContent>
      </Sheet>}
      {!draftChat && <div className={`col-span-full flex shrink-0 flex-wrap items-center justify-end gap-1 px-1 sm:gap-2 md:px-0 ${compactHeader ? "" : "md:flex-nowrap"}`}>
        <MessageSearch actorId={actor.id} threadId={thread.id} title={title}
          onOpen={hit => onOpenMessage(hit.threadId, hit.id, main ? thread.id : undefined)} />
        {main && bots.length > 0 && <CreateCollaboration threadId={thread.id} bots={bots} onCreated={(id, packet) => {
          if (packet) realtime?.send(packet);
          onOpenReply(id);
          void onRefresh().catch(onReloadError);
        }} />}
        <Button ref={catalogButton} type="button" variant={panel?.kind === "list" ? "secondary" : "outline"} size="sm"
          className="max-md:min-h-11 max-sm:gap-1" aria-expanded={panel?.kind === "list"}
          aria-haspopup={docked && !replyId ? undefined : "dialog"} aria-controls={panel ? "thread-artifacts" : undefined}
          onClick={() => {
            if (panel?.kind === "list") closePanel(catalogButton.current);
            else {
              rememberReadingPosition();
              opener.current = catalogButton.current;
              setPanel({ kind: "list" });
            }
          }}>
          <FilesIcon />产物{artifacts.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{artifacts.length}</span>}
        </Button>
        {(thread.channelId || thread.botId) && <Dialog onOpenChange={open => {
          if (open && channel && canManageChannel) void onRefreshBindable().catch(onReloadError);
        }}>
          <DialogTrigger asChild><Button variant="ghost" size="sm" className={channel ? "max-md:min-h-11" : "max-md:size-11 max-md:p-0"} aria-label={settingsLabel} title={settingsLabel}>
            {channel ? <UsersIcon /> : <UserRoundIcon />}
            {channel ? <span className="text-xs tabular-nums">
              {snapshot.members?.length ?? 0} 人 · {bots.length} 智能体 · {online.length} 在线
            </span>
              : <span className="hidden md:inline">{settingsLabel}</span>}
          </Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>{settingsLabel}</DialogTitle>
              <DialogDescription>{channel ? title : "管理这个 Bot 在你的私聊中可用的偏好。"}</DialogDescription></DialogHeader>
            <div className="min-h-0">
              {thread.channelId ? <ChannelSettings channelId={thread.channelId} bindable={bindable}
                members={snapshot.members} bots={bots} online={online} onChanged={onRefresh} onLeave={onLeave} /> : <Memories threadId={thread.id} />}
            </div>
          </DialogContent>
        </Dialog>}
        {thread.channelId && canManageChannel && <InviteMember channelId={thread.channelId} />}
        {pendingApproval && <Button type="button" variant="secondary" size="sm" className="max-md:min-h-11"
          onClick={() => {
            const card = document.getElementById(`task-${pendingApproval.id}`);
            card?.scrollIntoView({ block: "center" });
            (card?.querySelector<HTMLElement>('[data-slot="tool-fallback-trigger"][aria-expanded="true"]') ?? card)?.focus({ preventScroll: true });
          }}>待审批</Button>}
        <Sheet>
          <SheetTrigger asChild><Button variant="ghost" size="sm"
            className={channel ? "max-md:min-h-11" : "max-md:size-11 max-md:p-0"} aria-label="会话详情" title="会话详情">
            <ListTodoIcon />{channel && <span className="md:hidden">详情</span>}
            <span className="hidden md:inline">会话详情</span>
          </Button></SheetTrigger>
          <SheetContent className="w-full gap-0 sm:max-w-md">
            <SheetHeader><SheetTitle>会话详情</SheetTitle><SheetDescription>查看近期任务与草稿检查。</SheetDescription></SheetHeader>
            <div className="min-h-0 overflow-y-auto px-4 pb-5">
              <ThreadDetails recent={recent} actorId={actor.id} />
            </div>
          </SheetContent>
        </Sheet>
      </div>}
    </header>
    {channel && realtime && <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-muted/30 px-4 py-1 text-xs text-muted-foreground"
      data-rtc-open={realtime.state.open} data-rtc-sent={realtime.state.sent} data-rtc-received={realtime.state.received}>
      <span className={`size-1.5 rounded-full ${realtime.state.open ? "bg-emerald-600" : "bg-muted-foreground"}`} aria-hidden="true" />
      {realtime.state.open ? "WebRTC 已连接" : realtime.state.status === "joining" ? "正在加入频道" : "服务器同步"}
      {syncLabel && <span role="status">· {syncLabel}</span>}
    </div>}
    {notice}
      <Thread id={thread.id} {...history} variants={snapshot.variants} archived={Boolean(thread.archivedAt)}
        focusMessage={snapshot.focus === messageFocus ? messageFocus : undefined} focusRequest={focusRequest} onViewLatest={onViewLatest}
        active={active} recent={recent} actorId={actor.id} actorName={actor.name}
        botName={snapshot.botName ?? (channel ? title : "演示 Bot")} botId={thread.botId} bots={bots} channel={channel} models={models} unavailableModels={unavailableModels}
        defaultModelId={snapshot.defaultModelId} demo={demo} draft={draft} onPacket={realtime?.send}
        onOpenReply={main ? openReply : undefined}
        startBotId={draftChat ? thread.botId : undefined} onStarted={onStarted}
        unavailableBot={snapshot.chatBot?.available === false}
        composerActions={botChats && <BotChatControls {...botChats} actorId={actor.id} active={draftChat ? undefined : thread.id} />}
        composer={composer} review={review} reviewAction={reviewAction} onCloseReview={closeReview}
        reload={() => onRefresh().catch(onReloadError)} refreshModels={() => {
          void Promise.all([onRefreshBindable(), onRefresh()]).catch(onReloadError);
        }} onPreview={openPreview} onReference={reference} onSource={openSource} />
    </div>
    {thread.channelId && replyId && <ReplyThread key={replyId} id={replyId} channelId={thread.channelId} mainId={thread.id} expanded={dockedReply}
      focusMessage={replyFocus} focusRequest={focusRequest} onViewLatest={onViewLatest} onOpenMessage={onOpenMessage}
      channelName={title} actor={actor} models={models} unavailableModels={unavailableModels} demo={demo}
      onClose={() => {
        if (replyPreview) setPanel(undefined);
        closingReply.current = replyId;
        onCloseReply();
      }} onRefresh={onRefresh} onPreview={openPreview} onReview={dismissReplyPreview} />}
      {panel?.kind === "list" && <ArtifactPane docked={docked && !replyId} title="产物" subtitle={thread.name}
        closeLabel="关闭产物" onClose={() => closePanel()} bodyLabel="产物列表">
        <ArtifactCatalog items={artifacts} onPreview={openPreview} onReference={reference} review={reviewAction}
          onSource={openSource} />
      </ArtifactPane>}
      {panel?.kind === "preview" && <Preview key={panel.opening} id={panel.item.id} initialVersion={panel.item.versionId}
        pane={{ title: panel.item.title, docked: docked && (!replyId || replyPreview), onClose: () => closePanel(),
          onReference: panel.replyReference ? item => { dismissReplyPreview(); panel.replyReference?.(item); } : reference,
          onSource: openSource,
          review: panel.replyReview ?? reviewAction }} />}
  </div>;
}
