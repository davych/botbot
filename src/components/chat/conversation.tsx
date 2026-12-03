"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { BotIcon, FilesIcon, HashIcon, ListTodoIcon, Settings2Icon, UserRoundIcon } from "lucide-react";
import { ArtifactPane } from "@/components/artifacts/pane";
import { Preview } from "@/components/artifacts/preview";
import type { ReviewAction } from "@/components/artifacts/review-button";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ChannelBotBinding, ChannelSettings, type BindableBot, type ChannelBot } from "../channels";
import { Memories } from "./memories";
import { PreviewLink, ThreadDetails } from "./details";
import type { ReviewDraft } from "./review-composer";
import { Thread, type Active, type History } from "./thread";
import type { ArtifactKind, Publication } from "@/shared/contracts/artifacts";
import type { TaskOptions } from "@/shared/contracts/chat";
import type { ModelChoice } from "@/shared/contracts/config";
import type { Execution } from "@/shared/contracts/activity";

export type ConversationSnapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string; botId?: string };
  defaultModelId?: string | null;
  history: History[]; active: Active[]; recent: Active[]; artifacts: (Publication & { kind: ArtifactKind })[];
  executions?: Execution[];
  channelCursor: number; bots: ChannelBot[];
};

type Panel = { kind: "list" } | { kind: "preview"; item: Publication; opening: number };

export function Conversation({ snapshot, actor, canManageChannel, bindable, models, demo, heading, sidebarTrigger, notice, options, extras,
  onReference, onSubmitted, onRefresh, onRefreshBindable, onReloadError, onLeave }: {
  snapshot: ConversationSnapshot; actor: { id: string; name: string }; canManageChannel: boolean; bindable: BindableBot[];
  models: ModelChoice[]; demo: boolean;
  heading: Ref<HTMLHeadingElement>; sidebarTrigger: Ref<HTMLButtonElement>; notice?: ReactNode;
  options?: TaskOptions; extras: ReactNode; onReference: (item: Publication) => void; onSubmitted: () => void;
  onRefresh: () => Promise<void>; onRefreshBindable: () => Promise<void>; onReloadError: (error: unknown) => void; onLeave: () => void;
}) {
  const { thread, history, active, recent, artifacts, bots } = snapshot;
  const [modelChoice, setModelChoice] = useState<ModelChoice>();
  const [panel, setPanel] = useState<Panel>();
  const [review, setReview] = useState<ReviewDraft>();
  const [docked, setDocked] = useState(false);
  const [bindingOpen, setBindingOpen] = useState(false);
  const previewOpenings = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const bindingOpener = useRef<HTMLButtonElement | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const channel = thread.kind === "channel";
  const availableBots = bindable.filter(bot => !bots.some(bound => bound.id === bot.id));
  const defaultModelName = snapshot.defaultModelId === null && demo ? "确定性演示模型"
    : models.find(model => model.id === snapshot.defaultModelId)?.name;
  const Icon = channel ? HashIcon : BotIcon;
  const SettingsIcon = channel ? Settings2Icon : UserRoundIcon;
  const settingsLabel = channel ? "频道设置" : "个人记忆";
  const detailsLabel = active.some(task => task.state === "waiting_approval" && task.actorId === actor.id) ? "待审批" : "会话详情";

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
    onReference(item);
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
          <h1 ref={heading} tabIndex={-1} title={thread.name}
            className="line-clamp-2 rounded-sm text-base leading-tight font-semibold wrap-anywhere focus-visible:outline-2 sm:text-lg md:block md:truncate">{thread.name}</h1>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <Icon className="size-3 sm:hidden" aria-hidden="true" />{channel ? "协作频道" : "私人会话"}
          </p>
        </div>
      </div>
      <Sheet>
        <SheetTrigger asChild><Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0 px-2 text-muted-foreground md:min-h-8"
          aria-label={channel ? "查看频道全名" : "查看会话全名"}>全名</Button></SheetTrigger>
        <SheetContent side="top" className="max-h-dvh gap-0">
          <SheetHeader className="min-h-0 pr-14">
            <SheetTitle>{channel ? "频道全名" : "会话全名"}</SheetTitle>
            <SheetDescription className="overflow-y-auto text-base text-foreground wrap-anywhere">{thread.name}</SheetDescription>
          </SheetHeader>
        </SheetContent>
      </Sheet>
      <div className="col-span-full flex shrink-0 flex-wrap items-center justify-end gap-1 px-1 sm:gap-2 md:flex-nowrap md:px-0">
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
            <SettingsIcon />{channel && <span className="md:hidden">设置</span>}<span className="hidden md:inline">{settingsLabel}</span>
          </Button></SheetTrigger>
          <SheetContent className="w-full gap-0 sm:max-w-md">
            <SheetHeader><SheetTitle>{settingsLabel}</SheetTitle>
              <SheetDescription>{channel ? canManageChannel ? "管理成员、Bot 和频道连接。" : "查看本频道的成员和 Bot。" : "管理这个 Bot 在你的私聊中可用的偏好。"}</SheetDescription></SheetHeader>
            <div className="min-h-0 overflow-y-auto px-4 pb-5">
              {thread.channelId ? <ChannelSettings channelId={thread.channelId} bindable={bindable} onChanged={onRefresh} onLeave={onLeave} /> : <Memories threadId={thread.id} />}
            </div>
          </SheetContent>
        </Sheet>}
        <Sheet>
          <SheetTrigger asChild><Button variant={detailsLabel === "待审批" ? "secondary" : "ghost"} size="sm"
            className={channel || detailsLabel === "待审批" ? "max-md:min-h-11" : "max-md:size-11 max-md:p-0"} aria-label={detailsLabel} title={detailsLabel}>
            <ListTodoIcon />{channel && <span className="md:hidden">{detailsLabel === "待审批" ? detailsLabel : "详情"}</span>}
            <span className={channel || detailsLabel !== "待审批" ? "hidden md:inline" : "max-[360px]:sr-only"}>{detailsLabel}</span>
          </Button></SheetTrigger>
          <SheetContent className="w-full gap-0 sm:max-w-md">
            <SheetHeader><SheetTitle>会话详情</SheetTitle><SheetDescription>查看近期任务、草稿检查与工具审批。</SheetDescription></SheetHeader>
            <div className="min-h-0 overflow-y-auto px-4 pb-5">
              <ThreadDetails active={active} recent={recent} actorId={actor.id} onResolved={onRefresh} />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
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
      <Thread id={thread.id} history={history} executions={snapshot.executions} active={active} recent={recent} actorId={actor.id} actorName={actor.name}
        botName={thread.name} bots={bots} channel={channel} models={models} defaultModelName={defaultModelName} modelChoice={modelChoice} onModelChoice={setModelChoice}
        canManageBots={canManageChannel} onAddBot={canManageChannel && availableBots.length > 0 ? trigger => {
          bindingOpener.current = trigger;
          setBindingOpen(true);
        } : undefined}
        options={options} onSubmitted={onSubmitted} composer={composer} review={review} reviewAction={reviewAction} onCloseReview={closeReview}
        reload={() => onRefresh().catch(onReloadError)} onPreview={openPreview} onReference={reference} extras={extras} />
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
