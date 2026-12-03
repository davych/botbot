"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ReviewAction } from "@/components/artifacts/review-button";
import type { Publication } from "@/shared/contracts/artifacts";
import type { ChannelMessage } from "@/shared/contracts/channel-rtc";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import { ApiError, message, request } from "../api";
import { useChannelRtc } from "./channel-rtc";
import type { ConversationSnapshot } from "./conversation";
import { useConversationHistory } from "./conversation-history";
import { submissionId, useConversationDraft } from "./conversation-inputs";
import type { ReviewDraft } from "./review-composer";
import { Thread } from "./thread";
import { CollaborationDetails } from "./collaboration";
import { MessageSearch } from "./message-search";

type Props = {
  id: string; mainId: string; channelId: string; channelName: string; actor: { id: string; name: string };
  models: ChatModel[]; unavailableModels: UnavailableModel[]; demo: boolean;
  expanded?: boolean;
  focusMessage?: string; focusRequest?: number; onViewLatest: () => void;
  onOpenMessage: (threadId: string, messageId: string, mainThreadId?: string) => void;
  onClose: () => void; onRefresh: () => Promise<void>;
  onPreview: (item: Publication, trigger: HTMLAnchorElement | null, onReference: (item: Publication) => void, review: ReviewAction) => void;
  onReview: () => void;
};

export function ReplyThread({ id, mainId, channelId, channelName, actor, expanded, onClose, focusMessage, focusRequest, onOpenMessage, ...props }: Props) {
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [error, setError] = useState("");
  const [live, setLive] = useState<ChannelMessage[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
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
  const participants = snapshot ? new Map(snapshot.history.map(row => [row.authorId ?? row.authorBotId ?? row.authorName, row.authorName])) : undefined;

  return <section aria-labelledby="reply-thread-heading" className={`flex min-h-0 min-w-0 flex-col bg-background ${expanded
    ? "flex-1" : "w-full shrink-0 lg:w-[23rem] lg:border-l 2xl:w-[29rem]"}`}
    data-rtc-open={realtime.state.open} data-rtc-sent={realtime.state.sent} data-rtc-received={realtime.state.received}>
    <header className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
      <div className="min-w-0">
        <h2 ref={heading} id="reply-thread-heading" tabIndex={-1} className="w-fit rounded-sm font-semibold focus-visible:outline-2">回复线程</h2>
        <p className="truncate text-xs text-muted-foreground">#{channelName}</p>
        {participants?.size ? <p className="truncate text-xs text-muted-foreground"
          title={[...participants.values()].join("、")}>{[...participants.values()].join("、")}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {ready && <MessageSearch actorId={actor.id} threadId={id} title={channelName + " · 回复线程"}
          label="搜索回复历史" onOpen={hit => onOpenMessage(hit.threadId, hit.id, mainId)} />}
        {snapshot?.collaboration && <CollaborationDetails threadId={id} mainId={mainId} version={snapshot.collaboration.version}
          bots={snapshot.bots} onNavigate={onOpenMessage} onChanged={async () => { await Promise.all([refresh(), props.onRefresh()]); }} />}
        <Button type="button" variant="ghost" size="icon" className="max-md:size-11"
          aria-label="关闭回复线程" onClick={onClose}><XIcon /></Button>
      </div>
    </header>
    {error && <Alert variant="destructive" className="m-3 w-auto">
      <AlertDescription>{error}<Button size="sm" variant="link" onClick={() => void refresh()}>重试</Button></AlertDescription>
    </Alert>}
    {complete ? <ReplyMessages snapshot={complete} actor={actor} channelName={channelName} {...props}
      focusMessage={complete.focus === focusMessage ? focusMessage : undefined} focusRequest={focusRequest}
      onPacket={realtime.send} reload={refresh}
      onSource={(threadId, messageId) => onOpenMessage(threadId, messageId, mainId)}
    /> : !error && <p role="status" className="p-4 text-sm text-muted-foreground">正在读取回复…</p>}
  </section>;
}

function ReplyMessages({ snapshot, actor, channelName, models, unavailableModels, demo, onPreview, onReview, onRefresh, reload, onPacket, onSource,
  focusMessage, focusRequest, onViewLatest }: {
  snapshot: ConversationSnapshot; reload: () => Promise<void>; onPacket: ReturnType<typeof useChannelRtc>["send"];
  onSource: (threadId: string, messageId: string) => void;
} & Pick<Props, "actor" | "channelName" | "models" | "unavailableModels" | "demo" | "onPreview" | "onReview" | "onRefresh"
  | "focusMessage" | "focusRequest" | "onViewLatest">) {
  const draft = useConversationDraft(actor.id, snapshot.thread.id);
  const composer = useRef<HTMLTextAreaElement>(null);
  const reviewOpener = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<ReviewDraft>();
  const [error, setError] = useState("");
  const history = useConversationHistory(snapshot, error => setError(message(error)));
  const reviewAction: ReviewAction = { disabled: Boolean(review), open: (item, trigger) => {
    if (review) return;
    reviewOpener.current = trigger;
    onReview();
    setReview({ item, clientId: submissionId() });
  } };
  function reference(item: Publication) {
    draft.edit(value => ({ ...value, reference: { versionId: item.versionId, title: `${item.title} · 第 ${item.version} 版` } }));
    requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
  }
  return <>
    {error && <Alert variant="destructive" className="m-3 w-auto"><AlertDescription>{error}</AlertDescription></Alert>}
    <Thread id={snapshot.thread.id} {...history} variants={snapshot.variants} active={snapshot.active} recent={snapshot.recent}
      focusMessage={focusMessage} focusRequest={focusRequest} onViewLatest={onViewLatest}
      actorId={actor.id} actorName={actor.name} botName={channelName} bots={snapshot.bots} channel
      models={models} unavailableModels={unavailableModels} demo={demo} draft={draft} composer={composer}
      messageLabel="回复线程消息" composerPlaceholder="回复线程…" onPacket={onPacket}
      review={review} reviewAction={reviewAction} onCloseReview={submitted => {
        setReview(undefined);
        const trigger = reviewOpener.current;
        requestAnimationFrame(() => (submitted || !trigger?.isConnected ? composer.current : trigger)?.focus({ preventScroll: true }));
      }}
      onPreview={(item, trigger) => onPreview(item, trigger, reference, reviewAction)}
      onReference={reference} onSource={onSource} reload={async () => { await Promise.all([reload(), onRefresh()]); }}
      refreshModels={() => { void onRefresh().catch(error => setError(message(error))); }} />
  </>;
}
