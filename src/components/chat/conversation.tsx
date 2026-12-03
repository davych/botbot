"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ArrowLeftIcon, HashIcon, UsersIcon } from "lucide-react";
import { BotContentButton, BotContentPane, useBotContentView } from "@/components/artifacts/bot-content";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ChannelSettings, type BindableBot, type ChannelBot, type ChannelMember } from "../channels";
import { BotAvatar } from "../bot-cards";
import { Thread, type Active, type History } from "./thread";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Execution } from "@/shared/contracts/activity";
import { referenceFile, useConversationDraft } from "./conversation-inputs";
import type { useChannelRtc } from "./channel-rtc";
import { useConversationHistory } from "./conversation-history";
import { mentionedBots } from "./message-models";
import { ReplyThread } from "./reply-thread";

export type ConversationSnapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string; botId?: string; archivedAt?: string | null;
    mainThreadId?: string | null; parentMessageId?: string | null };
  botName?: string;
  chatBot?: { id: string; name: string; avatarUrl?: string | null; available: boolean };
  focus?: string;
  variants?: History[];
  hasEarlier?: boolean;
  defaultModelId?: string | null;
  history: History[]; active: Active[]; recent: Active[];
  executions?: Execution[];
  channelCursor: number; bots: ChannelBot[]; members?: ChannelMember[];
};

export function Conversation({ snapshot, actor, canManageChannel, bindable, models, unavailableModels, demo, heading, notice, onBack,
  channelName, replyId, replyFocus, messageFocus, focusRequest, onOpenReply, onCloseReply, onOpenMessage, onViewLatest,
  realtime, draftChat, focusComposer, onStarted, onRefresh, onRefreshBindable, onReloadError, onLeave }: {
  snapshot: ConversationSnapshot; actor: { id: string; name: string }; canManageChannel: boolean; bindable: BindableBot[];
  models: ChatModel[]; unavailableModels: UnavailableModel[]; demo: boolean;
  heading: Ref<HTMLHeadingElement>; notice?: ReactNode; onBack: () => void;
  channelName?: string; replyId?: string; onOpenReply: (id: string) => void; onCloseReply: () => void;
  replyFocus?: string; messageFocus?: string; focusRequest?: number;
  onOpenMessage: (threadId: string, messageId: string, mainThreadId?: string) => void; onViewLatest: () => void;
  realtime?: ReturnType<typeof useChannelRtc>;
  draftChat?: boolean; focusComposer?: boolean; onStarted?: () => Promise<void>;
  onRefresh: () => Promise<void>; onRefreshBindable: () => Promise<void>; onReloadError: (error: unknown) => void; onLeave: () => void;
}) {
  const { thread, active, recent, bots } = snapshot;
  const draft = useConversationDraft(actor.id, thread.id);
  const [docked, setDocked] = useState(false);
  const history = useConversationHistory(snapshot, onReloadError);
  const body = useRef<HTMLDivElement>(null);
  const contentButton = useRef<HTMLButtonElement>(null);
  const replyOpener = useRef<HTMLButtonElement | null>(null);
  const closingReply = useRef<string | undefined>(undefined);
  const composer = useRef<HTMLTextAreaElement>(null);
  const channel = thread.kind === "channel";
  const main = channel && thread.id === thread.mainThreadId;
  const search = useSearchParams();
  const replyContentDocked = docked && Boolean(replyId && search.has("content"));
  const title = thread.name;
  const content = useBotContentView(!replyId, contentButton);
  const mentions = channel ? mentionedBots(bots, draft.value.botIds, draft.value.text, draft.value.mentions) : [];
  const candidates = channel ? bots : snapshot.chatBot?.available ? [snapshot.chatBot] : [];
  const caption = channel ? channelName !== title ? channelName : undefined
    : draftChat ? "新对话" : snapshot.botName !== title ? snapshot.botName : undefined;

  useEffect(() => {
    if (focusComposer && window.matchMedia("(pointer: fine)").matches) composer.current?.focus({ preventScroll: true });
  }, [focusComposer]);

  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDocked(entry.contentRect.width >= 900));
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

  return <div ref={body} data-chat-draft={draftChat || undefined} className="flex min-h-0 min-w-0 flex-1">
    <div className={`${replyContentDocked ? "hidden" : replyId ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-1 flex-col`}
      data-rtc-open={realtime?.state.open} data-rtc-sent={realtime?.state.sent} data-rtc-received={realtime?.state.received}>
      <header className="workspace-header flex min-h-16 shrink-0 items-center gap-1 px-2 py-2 sm:gap-2 sm:px-5">
        <Button type="button" variant="ghost" size="icon" className="size-11 md:hidden" aria-label="返回对话列表" onClick={onBack}><ArrowLeftIcon /></Button>
        <div className="mr-auto flex min-w-0 flex-1 items-center gap-2.5">
          <div className="hidden shrink-0 sm:block">
            {snapshot.chatBot ? <BotAvatar name={snapshot.chatBot.name} url={snapshot.chatBot.avatarUrl} /> :
              channel ? <span className="channel-mark"><HashIcon aria-hidden="true" /></span> : undefined}
          </div>
          <div className="min-w-0">
            <h1 ref={heading} tabIndex={-1} title={title}
              className="line-clamp-2 rounded-sm text-base leading-snug font-semibold wrap-anywhere focus-visible:outline-2 sm:text-lg md:truncate">{title}</h1>
            {caption && <p className="mt-0.5 truncate text-xs text-muted-foreground">{caption}</p>}
            {channel && !main && thread.mainThreadId && <Link href={`/?thread=${thread.mainThreadId}`}
              className="text-xs text-primary underline underline-offset-2">返回频道</Link>}
          </div>
        </div>
        {!replyId && <BotContentButton bots={candidates} preferred={mentions.length === 1 ? mentions[0].id : undefined} trigger={contentButton} view={content} />}
        {thread.channelId && <Dialog onOpenChange={open => {
          if (open && canManageChannel) void onRefreshBindable().catch(onReloadError);
        }}>
          <DialogTrigger asChild><Button variant="ghost" size="icon" className="size-11" aria-label="频道设置" title="频道设置"><UsersIcon /></Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>频道设置</DialogTitle><DialogDescription>{title}</DialogDescription></DialogHeader>
            <ChannelSettings channelId={thread.channelId} bindable={bindable} members={snapshot.members}
              bots={bots} online={realtime?.state.online ?? []} onChanged={onRefresh} onLeave={onLeave} />
          </DialogContent>
        </Dialog>}
      </header>
      {notice}
      <Thread id={thread.id} {...history} variants={snapshot.variants} archived={Boolean(thread.archivedAt)}
        focusMessage={snapshot.focus === messageFocus ? messageFocus : undefined} focusRequest={focusRequest} onViewLatest={onViewLatest}
        active={active} recent={recent} actorId={actor.id} actorName={actor.name}
        botName={snapshot.botName ?? (channel ? title : "演示 Bot")} botId={thread.botId} bots={bots} channel={channel}
        models={models} unavailableModels={unavailableModels} defaultModelId={snapshot.defaultModelId} demo={demo}
        draft={draft} composer={composer} onPacket={realtime?.send} onOpenReply={main ? openReply : undefined}
        startBotId={draftChat ? thread.botId : undefined} onStarted={onStarted} unavailableBot={snapshot.chatBot?.available === false}
        reload={() => onRefresh().catch(onReloadError)} refreshModels={() => {
          void Promise.all([onRefreshBindable(), onRefresh()]).catch(onReloadError);
        }} />
    </div>
    {thread.channelId && replyId && <ReplyThread key={replyId} id={replyId} channelId={thread.channelId} mainId={thread.id} docked={docked}
      focusMessage={replyFocus} focusRequest={focusRequest} onViewLatest={onViewLatest} onOpenMessage={onOpenMessage}
      channelName={channelName ?? title} actor={actor} models={models} unavailableModels={unavailableModels} demo={demo}
      onClose={() => { closingReply.current = replyId; onCloseReply(); }} onRefresh={onRefresh} />}
    {!replyId && <BotContentPane view={content} threadId={thread.id} draft={draftChat} docked={docked}
      refreshKey={snapshot.channelCursor || snapshot.history.at(-1)?.seq}
      onReference={thread.archivedAt ? undefined : (item, botId) => {
        draft.edit(value => referenceFile(value, item, channel ? bots.find(bot => bot.id === botId) : undefined));
        requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
      }}
      onSource={(id, messageId) => onOpenMessage(id, messageId, main ? thread.id : undefined)} />}
  </div>;
}
