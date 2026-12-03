"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { BotIcon, FilesIcon, HashIcon, ListTodoIcon, MessagesSquareIcon, Settings2Icon, UserRoundIcon, UsersIcon } from "lucide-react";
import { ArtifactPane } from "@/components/artifacts/pane";
import { Preview } from "@/components/artifacts/preview";
import type { ReviewAction } from "@/components/artifacts/review-button";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ChannelBotBinding, ChannelSettings, type BindableBot, type ChannelBot, type ChannelMember } from "../channels";
import { Memories } from "./memories";
import { PreviewLink, ThreadDetails } from "./details";
import type { ReviewDraft } from "./review-composer";
import { Thread, type Active, type History } from "./thread";
import type { ArtifactKind, Publication } from "@/shared/contracts/artifacts";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Execution } from "@/shared/contracts/activity";
import { useConversationDraft } from "./conversation-inputs";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { ThreadHistoryList, type ThreadChange } from "./thread-list";
import type { useChannelRtc } from "./channel-rtc";
import { request } from "../api";

export type ConversationSnapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string; botId?: string; archivedAt?: string | null };
  botName?: string;
  variants?: History[];
  hasEarlier?: boolean;
  defaultModelId?: string | null;
  history: History[]; active: Active[]; recent: Active[]; artifacts: (Publication & { kind: ArtifactKind })[];
  executions?: Execution[];
  channelCursor: number; bots: ChannelBot[]; members?: ChannelMember[];
};

type Panel = { kind: "list" } | { kind: "preview"; item: Publication; opening: number };

export function Conversation({ snapshot, actor, canManageChannel, bindable, models, unavailableModels, demo, heading, sidebarTrigger, notice,
  channelName, channelThreads, onThreadOpen, onThreadNew, onThreadChange, realtime, onRefresh, onRefreshBindable, onReloadError, onLeave }: {
  snapshot: ConversationSnapshot; actor: { id: string; name: string }; canManageChannel: boolean; bindable: BindableBot[];
  models: ChatModel[]; unavailableModels: UnavailableModel[]; demo: boolean;
  heading: Ref<HTMLHeadingElement>; sidebarTrigger: Ref<HTMLButtonElement>; notice?: ReactNode;
  channelName?: string; channelThreads: ThreadListRow[]; onThreadOpen: (id: string) => void;
  onThreadNew: () => void; onThreadChange: (id: string, change: ThreadChange) => Promise<void>;
  realtime?: ReturnType<typeof useChannelRtc>;
  onRefresh: () => Promise<void>; onRefreshBindable: () => Promise<void>; onReloadError: (error: unknown) => void; onLeave: () => void;
}) {
  const { thread, history, active, recent, artifacts, bots } = snapshot;
  const draft = useConversationDraft(actor.id, thread.id);
  const [panel, setPanel] = useState<Panel>();
  const [review, setReview] = useState<ReviewDraft>();
  const [docked, setDocked] = useState(false);
  const [bindingOpen, setBindingOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [older, setOlder] = useState<{ anchor: string; history: History[]; executions: Execution[]; hasEarlier: boolean }>();
  const previewOpenings = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const bindingOpener = useRef<HTMLButtonElement | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const channel = thread.kind === "channel";
  const title = channelName ?? thread.name;
  const online = realtime?.state.online ?? [];
  const anchor = history[0]?.id;
  const earlier = older && older.anchor === anchor ? older : undefined;
  const completeHistory = earlier ? [...earlier.history, ...history] : history;
  const completeExecutions = earlier ? [...new Map([...earlier.executions, ...(snapshot.executions ?? [])].map(row => [row.id, row])).values()]
    : snapshot.executions;
  const hasEarlier = earlier?.hasEarlier ?? snapshot.hasEarlier;
  const availableBots = bindable.filter(bot => !bots.some(bound => bound.id === bot.id));
  const Icon = channel ? HashIcon : BotIcon;
  const SettingsIcon = channel ? Settings2Icon : UserRoundIcon;
  const settingsLabel = channel ? "频道设置" : "个人记忆";
  const pendingApproval = active.find(task => task.state === "waiting_approval" && task.actorId === actor.id);

  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDocked(entry.contentRect.width >= 960));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function closePanel(focus = opener.current) {
    setPanel(undefined);
    requestAnimationFrame(() => {
      (focus?.isConnected ? focus : catalogButton.current)?.focus({ preventScroll: true });
    });
  }

  function openPreview(item: Publication, trigger: HTMLAnchorElement | null) {
    opener.current = trigger?.closest("#thread-artifacts") ? catalogButton.current : trigger;
    setPanel({ kind: "preview", item, opening: ++previewOpenings.current });
  }

  function reference(item: Publication) {
    draft.edit(value => ({ ...value, reference: { versionId: item.versionId, title: `${item.title} · 第 ${item.version} 版` } }));
    if (panel) closePanel(composer.current);
    else composer.current?.focus({ preventScroll: true });
  }

  const reviewAction: ReviewAction | undefined = channel ? { disabled: Boolean(review), open: (item, trigger) => {
    if (review) return;
    reviewOpener.current = trigger.closest("#thread-artifacts") ? catalogButton.current : trigger;
    const clientId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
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

  return <>
    <header className="grid min-h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1 gap-y-1 border-b px-2 py-2 sm:gap-x-2 sm:px-4 md:flex">
      <SidebarTrigger ref={sidebarTrigger} className="size-11 md:size-9" aria-label="切换会话侧栏" />
      <div className="mr-auto flex min-w-0 flex-1 items-center gap-2.5">
        <span className="hidden size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground sm:grid" aria-hidden="true"><Icon className="size-[1.125rem]" /></span>
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} title={title}
            className="line-clamp-2 rounded-sm text-base leading-tight font-semibold wrap-anywhere focus-visible:outline-2 sm:text-lg md:block md:truncate">{title}</h1>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <Icon className="size-3 sm:hidden" aria-hidden="true" />
            {channel ? <span className="truncate">{thread.name === title ? "协作频道" : thread.name}</span>
              : <span className="truncate">{actor.name} ↔ {snapshot.botName ?? "演示 Bot"}</span>}
          </p>
        </div>
      </div>
      <Sheet>
        <SheetTrigger asChild><Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0 px-2 text-muted-foreground md:min-h-8"
          aria-label={channel ? "查看频道全名" : "查看会话全名"}>全名</Button></SheetTrigger>
        <SheetContent side="top" className="max-h-dvh gap-0">
          <SheetHeader className="min-h-0 pr-14">
            <SheetTitle>{channel ? "频道全名" : "会话全名"}</SheetTitle>
            <SheetDescription className="overflow-y-auto text-base text-foreground wrap-anywhere">{title}</SheetDescription>
          </SheetHeader>
        </SheetContent>
      </Sheet>
      <div className="col-span-full flex shrink-0 flex-wrap items-center justify-end gap-1 px-1 sm:gap-2 md:flex-nowrap md:px-0">
        {channel && <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetTrigger asChild><Button type="button" variant="ghost" size="sm" className="max-md:min-h-11 xl:hidden">
            <MessagesSquareIcon />线程
          </Button></SheetTrigger>
          <SheetContent side="left" className="w-full gap-0 sm:max-w-sm">
            <SheetHeader><SheetTitle>频道线程</SheetTitle><SheetDescription>{title}</SheetDescription></SheetHeader>
            <div className="min-h-0 overflow-y-auto px-3 pb-4">
              <ThreadHistoryList rows={channelThreads} active={thread.id} title="历史" onChange={onThreadChange}
                onOpen={id => { setHistoryOpen(false); onThreadOpen(id); }}
                onNew={() => { setHistoryOpen(false); onThreadNew(); }} />
            </div>
          </SheetContent>
        </Sheet>}
        <Button ref={catalogButton} type="button" variant={panel?.kind === "list" ? "secondary" : "outline"} size="sm"
          className="max-md:min-h-11 max-sm:gap-1" aria-expanded={panel?.kind === "list"}
          aria-haspopup={docked ? undefined : "dialog"} aria-controls={panel ? "thread-artifacts" : undefined}
          onClick={() => {
            if (panel?.kind === "list") closePanel(catalogButton.current);
            else {
              opener.current = catalogButton.current;
              setPanel({ kind: "list" });
            }
          }}>
          <FilesIcon />产物{artifacts.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{artifacts.length}</span>}
        </Button>
        {(thread.channelId || thread.botId) && <Sheet onOpenChange={open => {
          if (open && channel && canManageChannel) void onRefreshBindable().catch(onReloadError);
        }}>
          <SheetTrigger asChild><Button variant="ghost" size="sm" className={channel ? "max-md:min-h-11" : "max-md:size-11 max-md:p-0"} aria-label={settingsLabel} title={settingsLabel}>
            {channel ? <UsersIcon /> : <SettingsIcon />}
            {channel ? <span className="text-xs tabular-nums">
              {snapshot.members?.length ?? 0} 人 · {bots.length} 智能体 · {online.length} 在线
              {canManageChannel && <span className="ml-1.5 font-medium text-foreground">邀请</span>}
            </span>
              : <span className="hidden md:inline">{settingsLabel}</span>}
          </Button></SheetTrigger>
          <SheetContent className="w-full gap-0 sm:max-w-md">
            <SheetHeader><SheetTitle>{settingsLabel}</SheetTitle>
              <SheetDescription>{channel ? canManageChannel ? "管理成员、Bot 和频道连接。" : "查看本频道的成员和 Bot。" : "管理这个 Bot 在你的私聊中可用的偏好。"}</SheetDescription></SheetHeader>
            <div className="min-h-0 overflow-y-auto px-4 pb-5">
              {thread.channelId ? <ChannelSettings channelId={thread.channelId} bindable={bindable} online={online} onChanged={onRefresh} onLeave={onLeave} /> : <Memories threadId={thread.id} />}
            </div>
          </SheetContent>
        </Sheet>}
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
      </div>
    </header>
    {channel && realtime && <div className="flex shrink-0 items-center gap-1.5 border-b bg-muted/30 px-4 py-1 text-xs text-muted-foreground"
      data-rtc-open={realtime.state.open} data-rtc-sent={realtime.state.sent} data-rtc-received={realtime.state.received}>
      <span className={`size-1.5 rounded-full ${realtime.state.open ? "bg-emerald-600" : "bg-muted-foreground"}`} aria-hidden="true" />
      {realtime.state.open ? "WebRTC 已连接" : realtime.state.status === "joining" ? "正在加入频道" : "服务器同步"}
    </div>}
    {thread.channelId && canManageChannel && <Sheet open={bindingOpen} onOpenChange={setBindingOpen}>
      <SheetContent side="bottom" className="mx-auto max-h-dvh max-w-lg gap-0 sm:rounded-t-lg" onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = bindingOpener.current;
        (trigger?.isConnected ? trigger : composer.current)?.focus({ preventScroll: true });
      }}>
        <SheetHeader className="pr-14">
          <SheetTitle>添加 Bot</SheetTitle>
          <SheetDescription>加入后，成员可在这个频道选择 @Bot。</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 overflow-y-auto px-4 pb-5">
          <ChannelBotBinding channelId={thread.channelId} bots={availableBots} onCancel={() => setBindingOpen(false)}
            onBound={async () => { await onRefresh(); setBindingOpen(false); }} />
        </div>
      </SheetContent>
    </Sheet>}
    {notice}
    <div ref={body} className="flex min-h-0 min-w-0 flex-1">
      {channel && <aside className="hidden w-56 shrink-0 overflow-y-auto border-r bg-muted/25 p-3 xl:block 2xl:w-64"
        aria-label="频道线程">
        <ThreadHistoryList rows={channelThreads} active={thread.id} title="频道线程" onOpen={onThreadOpen} onNew={onThreadNew} onChange={onThreadChange} />
      </aside>}
      <Thread id={thread.id} history={completeHistory} variants={snapshot.variants} archived={Boolean(thread.archivedAt)}
        hasEarlier={hasEarlier} onLoadEarlier={async () => {
          const first = completeHistory[0]?.seq;
          if (!first || !anchor) return;
          try {
            const page = await request<ConversationSnapshot>(`/api/threads/${thread.id}?before=${first}`);
            setOlder({ anchor, history: [...page.history, ...(earlier?.history ?? [])],
              executions: [...(page.executions ?? []), ...(earlier?.executions ?? [])], hasEarlier: Boolean(page.hasEarlier) });
          } catch (error) { onReloadError(error); }
        }}
        executions={completeExecutions} active={active} recent={recent} actorId={actor.id} actorName={actor.name}
        botName={snapshot.botName ?? (channel ? title : "演示 Bot")} botId={thread.botId} bots={bots} channel={channel} models={models} unavailableModels={unavailableModels}
        defaultModelId={snapshot.defaultModelId} demo={demo} draft={draft} onPacket={realtime?.send}
        canManageBots={canManageChannel} onAddBot={canManageChannel && availableBots.length > 0 ? trigger => {
          bindingOpener.current = trigger;
          setBindingOpen(true);
        } : undefined}
        composer={composer} review={review} reviewAction={reviewAction} onCloseReview={closeReview}
        reload={() => onRefresh().catch(onReloadError)} refreshModels={() => {
          void Promise.all([onRefreshBindable(), onRefresh()]).catch(onReloadError);
        }} onPreview={openPreview} onReference={reference} />
      {panel?.kind === "list" && <ArtifactPane docked={docked} title="产物" subtitle={thread.name}
        closeLabel="关闭产物" onClose={() => closePanel()} bodyLabel="产物列表">
        {artifacts.length ? <ul className="m-4 divide-y rounded-lg border bg-background text-sm">
          {artifacts.map(item => <li key={item.id}><PreviewLink item={item} kind={item.kind} onPreview={openPreview} onReference={reference} review={reviewAction} /></li>)}
        </ul> : <div className="px-5 py-8 text-sm">
          <p className="font-medium">此会话还没有产物。</p>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">在消息中描述你需要的文档、表格或演示文稿。</p>
        </div>}
      </ArtifactPane>}
      {panel?.kind === "preview" && <Preview key={panel.opening} id={panel.item.id} initialVersion={panel.item.versionId}
        pane={{ title: panel.item.title, docked, onClose: () => closePanel(), onReference: reference, review: reviewAction }} />}
    </div>
  </>;
}
