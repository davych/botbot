"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeftIcon, MessageSquareReplyIcon, XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BotContentButton, BotContentPane, useBotContentView } from "@/components/artifacts/bot-content";
import type { ChannelMessage } from "@/shared/contracts/channel-rtc";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { Publication } from "@/shared/contracts/artifacts";
import { ApiError, message, request } from "../api";
import { useChannelRtc } from "./channel-rtc";
import type { ConversationSnapshot } from "./conversation";
import { useConversationHistory } from "./conversation-history";
import { referenceFile, useConversationDraft } from "./conversation-inputs";
import { mentionedBots } from "./message-models";
import { Thread } from "./thread";
import type { ChatIdentity } from "./message-avatar";

type Props = {
  id: string; mainId: string; channelId: string; channelName: string; actor: ChatIdentity;
  models: ChatModel[]; unavailableModels: UnavailableModel[]; demo: boolean;
  docked: boolean;
  focusMessage?: string; focusRequest?: number; onViewLatest: () => void;
  onOpenMessage: (threadId: string, messageId: string, mainThreadId?: string) => void;
  onClose: () => void; onRefresh: () => Promise<void>;
};

export function ReplyThread({ id, mainId, channelId, channelName, actor, docked, onClose, focusMessage, focusRequest, onOpenMessage, ...props }: Props) {
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [error, setError] = useState("");
  const [live, setLive] = useState<ChannelMessage[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const draft = useConversationDraft(actor.id, id);
  const content = useBotContentView(Boolean(snapshot), trigger);
  const cursor = useRef(0);
  const requestNumber = useRef(0);
  const lastRead = useRef(0);
  const readingTarget = useRef({ message: focusMessage });
  useLayoutEffect(() => { readingTarget.current = { message: focusMessage }; }, [focusMessage]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const target = readingTarget.current;
    const read = ++requestNumber.current;
    const currentRoute = () => !signal?.aborted && target === readingTarget.current
      && target.message === focusMessage && read > lastRead.current;
    try {
      const endpoint = "/api/threads/" + encodeURIComponent(id);
      let lostMessage = false;
      let row: ConversationSnapshot;
      try {
        row = await request<ConversationSnapshot>(endpoint + (focusMessage ? "?message=" + encodeURIComponent(focusMessage) : ""), { signal });
      } catch (error) {
        if (!focusMessage || !(error instanceof ApiError) || error.status !== 404) throw error;
        row = await request<ConversationSnapshot>(endpoint, { signal });
        lostMessage = true;
      }
      if (!currentRoute()) return;
      if (!row.thread.parentMessageId || row.thread.mainThreadId !== mainId || row.thread.channelId !== channelId) {
        throw new Error("找不到当前频道中的回复线程。");
      }
      lastRead.current = read;
      cursor.current = Math.max(cursor.current, row.channelCursor);
      setSnapshot(row);
      setError(lostMessage ? "这条消息已删除或无法查看。" : "");
    } catch (error) {
      if (currentRoute()) {
        lastRead.current = read;
        setError(message(error));
        if (error instanceof ApiError && [401, 404].includes(error.status)) setSnapshot(undefined);
      }
    }
  }, [channelId, focusMessage, id, mainId]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    return () => controller.abort();
  }, [refresh]);

  const ready = Boolean(snapshot);
  useEffect(() => {
    if (!ready && !focusMessage) heading.current?.focus({ preventScroll: true });
  }, [focusMessage, ready]);
  const realtime = useChannelRtc(ready ? channelId : undefined, ready ? id : undefined, {
    onMessage(row) {
      setLive(rows => [...rows.filter(item => item.id !== row.id).slice(-249), row]);
      void refresh();
    },
    onReconnect: () => { void refresh(); },
    onLostAccess: () => { void refresh(); },
  });

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const source = new EventSource(`/api/channels/${channelId}/events?afterSeq=${cursor.current}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void refresh(controller.signal); }, 75);
    };
    source.onmessage = event => {
      try {
        const row = JSON.parse(event.data);
        if (!row.threadId || row.threadId === mainId || row.threadId === id || row.kind === "member") sync();
      } catch { sync(); }
    };
    source.addEventListener("closed", sync);
    source.onerror = sync;
    return () => { controller.abort(); source.close(); clearTimeout(timer); };
  }, [channelId, id, mainId, ready, refresh]);

  const durable = new Set(snapshot?.history.map(row => row.id));
  const complete = snapshot && { ...snapshot, history: [...snapshot.history, ...live.filter(row =>
    !snapshot.focus && !snapshot.variants?.length && !durable.has(row.id))].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) };
  const mentioned = snapshot ? mentionedBots(snapshot.bots, draft.value.botIds, draft.value.text, draft.value.mentions) : [];
  const participantIds = new Set([
    ...(snapshot?.history.map(row => row.authorBotId) ?? []),
    ...(snapshot?.executions?.map(row => row.botId) ?? []),
  ]);
  const participants = snapshot?.bots.filter(bot => participantIds.has(bot.id)) ?? [];
  const candidates = mentioned.length ? mentioned : participants.length ? participants : snapshot?.bots ?? [];
  const expanded = docked && content.selection;

  return <>
    <section id="reply-thread" aria-labelledby="reply-thread-heading" className={`reply-panel flex min-h-0 min-w-0 flex-col max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:h-dvh ${expanded
      ? "lg:flex-1" : "lg:w-(--reply-width) lg:shrink-0"}`}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.defaultPrevented && !content.selection) onClose();
      }}
      data-rtc-open={realtime.state.open} data-rtc-sent={realtime.state.sent} data-rtc-received={realtime.state.received}>
      <header className="workspace-header reply-header flex min-h-16 shrink-0 items-center gap-1.5 px-2 py-2 sm:gap-2 sm:px-4">
        <span className="reply-mark hidden lg:grid"><MessageSquareReplyIcon aria-hidden="true" /></span>
        <div className="mr-auto min-w-0 flex-1">
          <h2 ref={heading} id="reply-thread-heading" tabIndex={-1} className="w-fit rounded-sm font-semibold focus-visible:outline-2">回复线程</h2>
          <p className="truncate text-xs text-muted-foreground" title={channelName}># {channelName}</p>
        </div>
        <BotContentButton bots={candidates} trigger={trigger} view={content} />
        <Button type="button" variant="ghost" size="icon" className="size-11 max-lg:order-first" aria-label="关闭回复线程" title="关闭回复线程" onClick={onClose}>
          <ArrowLeftIcon className="lg:hidden" /><XIcon className="max-lg:hidden" />
        </Button>
      </header>
      {error && <Alert variant="destructive" className="m-3 w-auto">
        <AlertDescription>{error}<Button size="sm" variant="link" onClick={() => void refresh()}>重试</Button></AlertDescription>
      </Alert>}
      {complete ? <ReplyMessages snapshot={complete} actor={actor} channelName={channelName}
        draft={draft} composer={composer} {...props}
        focusMessage={complete.focus === focusMessage ? focusMessage : undefined} focusRequest={focusRequest}
        onPacket={realtime.send} reload={refresh} onOpenArtifact={(botId, item, source) => content.open(botId, item.id, item.versionId, source)}
      /> : !error && <div role="status" aria-label="正在读取回复" className="grid gap-3 p-5">
        <Skeleton className="h-8 w-2/5" /><Skeleton className="h-14 w-4/5" />
      </div>}
    </section>
    {snapshot && <BotContentPane view={content} threadId={id} docked={docked} refreshKey={snapshot.channelCursor}
      onReference={(item, botId) => {
        draft.edit(value => referenceFile(value, item, snapshot.bots.find(bot => bot.id === botId)));
        requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
      }}
      onSource={(id, messageId) => onOpenMessage(id, messageId, mainId)} />}
  </>;
}

function ReplyMessages({ snapshot, actor, channelName, models, unavailableModels, demo, onRefresh, reload, onPacket,
  focusMessage, focusRequest, onViewLatest, draft, composer, onOpenArtifact }: {
  snapshot: ConversationSnapshot; reload: () => Promise<void>; onPacket: ReturnType<typeof useChannelRtc>["send"];
  draft: ReturnType<typeof useConversationDraft>; composer: React.RefObject<HTMLTextAreaElement | null>;
  onOpenArtifact: (botId: string, item: Publication, trigger: HTMLButtonElement) => void;
} & Pick<Props, "actor" | "channelName" | "models" | "unavailableModels" | "demo" | "onRefresh"
  | "focusMessage" | "focusRequest" | "onViewLatest">) {
  const [error, setError] = useState("");
  const history = useConversationHistory(snapshot, error => setError(message(error)));
  return <>
    {error && <Alert variant="destructive" className="m-3 w-auto"><AlertDescription>{error}</AlertDescription></Alert>}
    <Thread id={snapshot.thread.id} {...history} origin={snapshot.origin} variants={snapshot.variants} active={snapshot.active} recent={snapshot.recent}
      focusMessage={focusMessage} focusRequest={focusRequest} onViewLatest={onViewLatest}
      actor={actor} members={snapshot.members} botName={channelName} bots={snapshot.bots} channel archived={Boolean(snapshot.thread.archivedAt)}
      models={models} unavailableModels={unavailableModels} demo={demo} draft={draft} composer={composer}
      messageLabel="回复线程消息" composerPlaceholder="回复线程…" onPacket={onPacket} onOpenArtifact={onOpenArtifact}
      reload={async () => { await Promise.all([reload(), onRefresh()]); }}
      refreshModels={() => { void onRefresh().catch(error => setError(message(error))); }} />
  </>;
}
