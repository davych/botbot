"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeftIcon, BotMessageSquareIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { ThreadListRow } from "@/shared/contracts/channels";
import type { ChannelMessage } from "@/shared/contracts/channel-rtc";
import { ApiError, message, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { ChannelsPanel, type Channel, type Invite } from "./channels";
import { Conversation, type ConversationSnapshot } from "./chat/conversation";
import { chatDraftId, readChatCursor } from "./chat/conversation-inputs";
import { readingPositionKey, readPosition } from "./chat/reading-position";
import type { ThreadChange } from "./chat/thread-list";
import { useChannelRtc } from "./chat/channel-rtc";
import { authClient, WorkspaceLogin } from "./workspace-login";
import { botHref, threadHref, WorkspaceSidebar } from "./workspace-sidebar";
import type { ChatIdentity } from "./chat/message-avatar";

type Space = BotSettings & {
  actor: ChatIdentity & { role: "admin" | "user" };
  threads: ThreadListRow[]; channels: Channel[]; invites: Invite[];
  models: ChatModel[]; unavailableModels: UnavailableModel[];
};
const threadIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function cannotOpenThread(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function WorkspaceLoading() {
  return <main className="grid min-h-dvh place-items-center px-4" role="status" aria-label="正在加载工作区">
    <div className="grid w-full max-w-sm gap-3">
      <Skeleton className="h-7 w-36" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
    </div>
  </main>;
}

export function Workspace({ registrationAllowed }: { registrationAllowed: boolean }) {
  const router = useRouter();
  const search = useSearchParams();
  const route = search.get("view");
  const view = route === "bots" || route === "channels" || route === "chats" ? route : "chat";
  const requested = view === "chat" ? search.get("thread") : null;
  const malformedThread = requested !== null && !threadIdPattern.test(requested);
  const requestedBot = view === "chat" && requested === null ? search.get("bot") : null;
  const draftKey = requestedBot ? search.get("draft") : null;
  const draftId = draftKey && threadIdPattern.test(draftKey) ? draftKey : null;
  const requestedId = malformedThread ? null : requested ?? draftId;
  const requestedReply = requested ? search.get("reply") : null;
  const requestedMessage = requested ? search.get("message") : null;
  const focusedMessage = requestedReply ? search.get("channelMessage") : requestedMessage;
  const newItem = search.get("new") === "1";
  const [space, setSpace] = useState<Space>();
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [unavailableId, setUnavailableId] = useState<string>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [received, setReceived] = useState<ChannelMessage[]>([]);
  const [blankId, setBlankId] = useState<string>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const selected = useRef<string | null>(null);
  const readingTarget = useRef({ id: requestedId, message: focusedMessage });
  const readingReturns = useRef(new Map<string, string>());
  const cursor = useRef(0);
  const requestedRead = useRef(0);
  const appliedRead = useRef(0);
  const shouldFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const replyHistory = useRef<string>(undefined);
  const [lastBot, setLastBot] = useState<string>();
  const botChanges = useRef<BroadcastChannel>(null);
  const peerDelivery = useRef({ open: 0, seen: new Set<string>() });
  const authenticated = Boolean(space);
  const actorId = space?.actor.id;
  const bindable = space ? [...space.bots.filter(bot => bot.kind === "private" && bot.enabled)
    .map(bot => ({ ...bot, description: bot.current.description, modelId: bot.current.modelId })), ...space.system] : [];
  const draftBot = bindable.find(bot => bot.id === requestedBot);
  const draftBotId = draftBot?.id;
  const firstBotId = bindable[0]?.id;

  const refreshSpace = useCallback(async () => {
    const data = await request<Space>("/api/workspace");
    setSpace(data);
    return data;
  }, [setSpace]);

  const initialize = useCallback(async () => {
    try { await refreshSpace(); }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) setError(message(error));
    } finally { setReady(true); }
  }, [refreshSpace, setError, setReady]);

  useEffect(() => { void Promise.resolve().then(initialize); }, [initialize]);

  useEffect(() => {
    if (!actorId || typeof BroadcastChannel === "undefined") return;
    const updates = new BroadcastChannel("botbot.bots." + actorId);
    botChanges.current = updates;
    updates.onmessage = () => { void refreshSpace().catch(error => setError(message(error))); };
    return () => { botChanges.current = null; updates.close(); };
  }, [actorId, refreshSpace]);

  const refreshThread = useCallback(async (id: string, signal?: AbortSignal) => {
    const target = readingTarget.current;
    const read = ++requestedRead.current;
    const endpoint = "/api/threads/" + id;
    const currentRoute = () => !signal?.aborted && selected.current === id && target === readingTarget.current
      && target.id === id && target.message === focusedMessage && read > appliedRead.current;
    let current: ConversationSnapshot;
    try {
      current = await request<ConversationSnapshot>(endpoint + (focusedMessage ? "?message=" + encodeURIComponent(focusedMessage) : ""), { signal });
    } catch (error) {
      if (!focusedMessage || !(error instanceof ApiError) || error.status !== 404) throw error;
      current = await request<ConversationSnapshot>(endpoint, { signal });
      if (currentRoute()) setError("这条消息已删除或无法查看。已返回当前会话。");
    }
    if (currentRoute()) {
      appliedRead.current = read;
      cursor.current = Math.max(cursor.current, current.channelCursor);
      setUnavailableId(previous => previous === id ? undefined : previous);
      setSnapshot(current);
    }
    return current;
  }, [focusedMessage]);

  const refreshThreadRows = useCallback(async () => {
    const rows = await request<ThreadListRow[]>("/api/threads");
    setSpace(current => current && { ...current, threads: rows });
    return rows;
  }, [setSpace]);

  function navigate(destination?: "channel" | "bot") {
    replyHistory.current = undefined;
    if (destination) {
      const row = thread?.thread;
      if (actorId && row?.kind === "private" && row.botId && !row.archivedAt) {
        if (readPosition(readingPositionKey(actorId, row.id))) readingReturns.current.set(row.botId, row.id);
        else readingReturns.current.delete(row.botId);
      }
    } else readingReturns.current.clear();
    shouldFocus.current = true;
    setError("");
  }

  async function openThread(id: string) {
    if (id === requested) return;
    navigate();
    router.push(threadHref(id), { scroll: false });
  }

  function newChat(botId: string) {
    navigate();
    const id = chatDraftId();
    router.push(botHref(botId) + "&draft=" + id, { scroll: false });
  }

  const unavailableThread = useCallback((threadId: string) => {
    if (selected.current !== threadId) return;
    selected.current = null;
    shouldFocus.current = true;
    setUnavailableId(threadId);
    setSnapshot(previous => previous?.thread.id === threadId ? undefined : previous);
  }, [setSnapshot, setUnavailableId]);

  const leaveChannel = useCallback((threadId: string) => {
    if (selected.current !== threadId) return;
    unavailableThread(threadId);
    router.replace("/?view=chats", { scroll: false });
    void refreshSpace().catch(error => setError(message(error)));
  }, [refreshSpace, router, unavailableThread, setError]);

  const fallback = space?.threads.find(row => !row.archived)?.id ?? space?.channels[0]?.threadId;
  const recentBotThread = space?.threads.find(row => row.botId === requestedBot && !row.archived)?.id;
  const threadRows = space?.threads;
  useEffect(() => {
    if (!authenticated || view !== "chat" || requested !== null || requestedId) return;
    if (!requestedBot) {
      const mobile = window.matchMedia("(width < 48rem)").matches;
      const destination = mobile ? "/?view=chats" : fallback ? threadHref(fallback) : firstBotId ? botHref(firstBotId) : "/?view=chats";
      router.replace(destination, { scroll: false });
      return;
    }
    if (!draftBotId) {
      void Promise.resolve().then(() => setError("这个 Bot 已不可用。可以从侧栏选择其他 Bot 或打开管理页。"));
      return;
    }
    const previous = readingReturns.current.get(requestedBot);
    readingReturns.current.delete(requestedBot);
    const resumed = previous && threadRows?.some(row => row.id === previous && row.botId === requestedBot && !row.archived) ? previous : undefined;
    const next = resumed ?? recentBotThread;
    if (next) router.replace(threadHref(next), { scroll: false });
    else {
      const id = chatDraftId();
      router.replace(botHref(draftBotId) + "&draft=" + id, { scroll: false });
    }
  }, [authenticated, draftBotId, fallback, firstBotId, recentBotThread, requested, requestedBot, requestedId, router, threadRows, view]);

  useEffect(() => {
    if (!authenticated || view !== "channels") return;
    void Promise.resolve().then(refreshSpace).catch(error => setError(message(error)));
  }, [authenticated, refreshSpace, view]);

  useLayoutEffect(() => {
    selected.current = requestedId;
    cursor.current = 0;
  }, [actorId, requestedId]);

  useLayoutEffect(() => {
    readingTarget.current = { id: requestedId, message: focusedMessage };
  }, [actorId, focusedMessage, requestedId]);

  useEffect(() => {
    if (!authenticated || !requestedId) return;
    const controller = new AbortController();
    void refreshThread(requestedId, controller.signal).then(current => {
      if (draftId && !controller.signal.aborted) {
        if (current.thread.botId !== requestedBot) setError("该 Chat 链接与当前 Bot 不匹配。");
        else router.replace(threadHref(requestedId), { scroll: false });
      }
    }).catch(error => {
      if (controller.signal.aborted || selected.current !== requestedId) return;
      if (error instanceof ApiError && error.status === 404 && draftId) {
        if (draftBotId) setBlankId(requestedId);
        else setError("这个 Bot 已不可用。");
      } else if (cannotOpenThread(error)) unavailableThread(requestedId);
      else setError(message(error));
    });
    return () => controller.abort();
  }, [actorId, authenticated, draftBotId, draftId, requestedBot, requestedId, refreshThread, router, unavailableThread]);

  const fresh = Boolean(draftId && blankId === draftId && draftBot && snapshot?.thread.id !== draftId);
  const unavailable = malformedThread || (requested !== null && requested === unavailableId);
  const thread: ConversationSnapshot | undefined = !unavailable && requestedId && snapshot?.thread.id === requestedId
    && (!draftId || snapshot.thread.botId === requestedBot) ? snapshot : undefined;
  const blank: ConversationSnapshot | undefined = fresh && draftId && draftBot ? {
    thread: { id: draftId, kind: "private", name: draftBot.name, botId: draftBot.id },
    botName: draftBot.name, chatBot: { ...draftBot, available: true },
    defaultModelId: draftBot.modelId,
    history: [], active: [], recent: [], channelCursor: 0, bots: [],
  } : undefined;
  const displayed = thread ?? blank;
  const displayedId = displayed?.thread.id;
  const activeBotId = displayed?.thread.botId ?? requestedBot ?? undefined;
  useEffect(() => {
    if (activeBotId) queueMicrotask(() => setLastBot(activeBotId));
  }, [activeBotId]);
  const channelId = thread?.thread.channelId;
  const threadId = thread?.thread.id;
  const mainId = thread?.thread.mainThreadId;
  const parentMessageId = thread?.thread.parentMessageId;
  function openReply(id: string) {
    if (!threadId || selected.current !== threadId || requestedReply === id) return;
    const href = `${threadHref(threadId)}&reply=${encodeURIComponent(id)}${focusedMessage ? "&channelMessage=" + encodeURIComponent(focusedMessage) : ""}`;
    if (requestedReply) router.replace(href, { scroll: false });
    else {
      replyHistory.current = threadId;
      router.push(href, { scroll: false });
    }
  }

  useEffect(() => {
    if (threadId && parentMessageId && mainId) {
      router.replace(`${threadHref(mainId)}&reply=${encodeURIComponent(threadId)}${requestedMessage ? "&message=" + encodeURIComponent(requestedMessage) : ""}`, { scroll: false });
    }
  }, [mainId, parentMessageId, requestedMessage, router, threadId]);

  const realtime = useChannelRtc(channelId, threadId, {
    onMessage(row) {
      if (selected.current !== row.threadId) return;
      const seen = peerDelivery.current.seen;
      seen.add(row.id);
      if (seen.size > 1024) seen.delete(seen.values().next().value!);
      if (thread?.variants?.length) {
        void refreshThread(row.threadId).catch(() => {});
      } else setReceived(rows => [...rows.filter(item => item.threadId === row.threadId && item.id !== row.id).slice(-249), row]);
    },
    onReconnect() {
      if (!threadId) return;
      void refreshThread(threadId).catch(error => {
        if (cannotOpenThread(error)) leaveChannel(threadId);
      });
    },
    onLostAccess() { if (threadId) leaveChannel(threadId); },
  });
  useEffect(() => { peerDelivery.current.open = realtime.state.open; }, [realtime.state.open]);

  useEffect(() => {
    if (!shouldFocus.current || newItem || (view === "chat" && !displayedId && !unavailable)) return;
    shouldFocus.current = false;
    if (!fresh) heading.current?.focus({ preventScroll: true });
  }, [displayedId, fresh, view, newItem, unavailable]);

  useEffect(() => {
    if (!channelId || !threadId) return;
    const source = new EventSource("/api/channels/" + channelId + "/events?afterSeq=" + cursor.current);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshThread(threadId, controller.signal).catch(error => {
          if (!controller.signal.aborted && cannotOpenThread(error)) {
            source.close();
            leaveChannel(threadId);
          }
        });
      }, 65);
    };
    source.onmessage = event => {
      let row: { kind?: string; subjectId?: string; state?: string; threadId?: string | null };
      try { row = JSON.parse(event.data); } catch { sync(); return; }
      if (row.state === "channel-settings") void refreshSpace().catch(() => {});
      if (row.threadId && row.threadId !== threadId) { sync(); return; }
      if (row.kind !== "message" || row.state !== "user" || !row.subjectId) { sync(); return; }
      const id = row.subjectId;
      if (!peerDelivery.current.open) { sync(); return; }
      if (peerDelivery.current.seen.has(id) || fallbackTimers.has(id)) return;
      fallbackTimers.set(id, setTimeout(() => {
        fallbackTimers.delete(id);
        if (!peerDelivery.current.seen.has(id)) sync();
      }, 1700));
    };
    source.onerror = sync;
    source.addEventListener("closed", sync);
    return () => {
      controller.abort(); clearTimeout(timer); source.close();
      for (const pending of fallbackTimers.values()) clearTimeout(pending);
    };
  }, [channelId, threadId, refreshSpace, refreshThread, leaveChannel]);

  if (!ready) return <WorkspaceLoading />;
  if (!space) return <WorkspaceLogin onLogin={initialize} initialError={error} registrationAllowed={registrationAllowed} />;

  const refresh = () => refreshSpace().then(() => {});
  async function changeThread(id: string, change: ThreadChange) {
    const result = await request<{ fallback?: string }>("/api/threads/" + id, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
    });
    const rows = await refreshThreadRows();
    if (id !== requested || selected.current !== id) return;
    if (change.action === "delete") {
      unavailableThread(id);
    } else if (change.action === "archive") {
      const bot = thread?.thread.botId;
      const next = result.fallback ?? rows.find(row => !row.archived && row.botId === bot)?.id;
      if (next) await openThread(next);
      else if (bot && bindable.some(item => item.id === bot)) newChat(bot);
      else { navigate(); router.replace("/?view=bots", { scroll: false }); }
    } else await refreshThread(id);
  }
  function openMessage(threadId: string, messageId: string, mainThreadId?: string) {
    shouldFocus.current = false;
    replyHistory.current = undefined;
    setError("");
    const parent = mainThreadId ?? (requestedReply === threadId ? requested : null);
    const primary = parent && parent !== threadId ? threadHref(parent) + "&reply=" + encodeURIComponent(threadId) : threadHref(threadId);
    if ((requestedReply ?? requested) === threadId && requestedMessage === messageId) setFocusRequest(current => current + 1);
    router.push(primary + "&message=" + encodeURIComponent(messageId), { scroll: false });
  }
  function viewLatest() {
    if (!requested) return;
    setError("");
    router.replace(threadHref(requested) + (requestedReply ? "&reply=" + encodeURIComponent(requestedReply)
      + (focusedMessage ? "&channelMessage=" + encodeURIComponent(focusedMessage) : "") : ""), { scroll: false });
  }
  const notice = error && <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-3"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>;
  const durableIds = new Set(displayed?.history.map(row => row.id));
  const current = displayed && { ...displayed, history: [...displayed.history,
    ...received.filter(row => !displayed.focus && !displayed.variants?.length && row.threadId === displayed.thread.id && !durableIds.has(row.id)),
  ].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) };
  const navBots = bindable.map(bot => ({ ...bot, available: true }));
  for (const row of space.threads) {
    if (row.botId && !navBots.some(bot => bot.id === row.botId)) {
      navBots.push({ id: row.botId, name: row.botName ?? row.name, available: false,
        avatarUrl: null, description: "", modelId: null });
    }
  }
  const navThreads = space.threads.map(row => {
    const seen = readChatCursor(space.actor.id, row.id);
    return { ...row, unread: seen !== undefined && Boolean(row.latestSeq && row.latestSeq > seen) };
  });
  const goToNavigation = () => {
    navigate();
    router.replace("/?view=chats", { scroll: false });
  };

  return <SidebarProvider className="workspace-layout h-dvh min-h-0 overflow-hidden" data-reply-open={requestedReply && threadId === mainId ? true : undefined}>
    <WorkspaceSidebar actor={space.actor} bots={navBots} threads={navThreads} channels={space.channels} invites={space.invites.length}
      navigation={view === "chats"} activeChannel={channelId ?? undefined}
      activeBot={activeBotId ?? (view === "chats" ? lastBot : undefined)}
      active={view === "chat" ? requested ?? undefined : undefined} onNavigate={navigate}
      onOpenThread={id => void openThread(id)} onNewChat={newChat} onChangeThread={changeThread}
      onSignOut={async () => {
        try {
          await authClient.signOut({ fetchOptions: { throw: true } });
          setLastBot(undefined);
          setSpace(undefined);
          setSnapshot(undefined);
          setReceived([]);
          readingReturns.current.clear();
          router.replace("/", { scroll: false });
        } catch { setError("无法退出，请重试。"); }
      }} />
    <SidebarInset className={"workspace-main min-h-0 min-w-0 " + (view === "chats" ? "hidden md:flex" : "")}>
      {!displayed && view !== "chats" && <>
        <header className="workspace-header flex min-h-16 shrink-0 items-center gap-2 px-3 py-2 sm:px-5">
          <Button type="button" variant="ghost" size="icon" className="size-11 md:hidden" aria-label="返回对话列表" onClick={goToNavigation}><ArrowLeftIcon /></Button>
          <h1 ref={heading} tabIndex={-1} className="rounded-sm text-base font-semibold focus-visible:outline-2 sm:text-lg">
            {view === "bots" ? "我的 Bot" : view === "channels" ? "频道" : unavailable ? "无法打开此对话" : "对话"}
          </h1>
        </header>
        {!unavailable && notice}
      </>}
      {view === "chats" && <div className="grid min-h-0 flex-1 place-items-center px-6">
        <div className="grid max-w-sm justify-items-start gap-3">
          <span className="chat-welcome-mark"><BotMessageSquareIcon aria-hidden="true" /></span>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold">开始对话</h1>
          <p className="text-sm text-muted-foreground">{navBots.length || space.channels.length
            ? "从侧栏选择 Bot 或频道，继续你的对话。" : "创建一个 Bot，开始你的第一段对话。"}</p>
          {!navBots.length && <Button asChild><Link href="/?view=bots&new=1"><PlusIcon />新建 Bot</Link></Button>}
        </div>
      </div>}
      {view === "bots" && <div className="min-h-0 flex-1 overflow-y-auto">
        <BotPanel key={newItem ? "new-bot" : "bots"} settings={space} admin={space.actor.role === "admin"} reload={async () => {
          await refresh();
          botChanges.current?.postMessage("updated");
        }} focusForm={newItem} open={async botId => {
          navigate();
          router.push(botHref(botId), { scroll: false });
        }} />
      </div>}
      {view === "channels" && <div className="min-h-0 flex-1 overflow-y-auto">
        <ChannelsPanel channels={space.channels} invites={space.invites} open={openThread} refresh={refresh} focusForm={newItem} />
      </div>}
      {unavailable && <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8 sm:px-6">
        <p role="status" className="text-sm text-muted-foreground">此对话当前不可用。可以从对话列表选择其他 Bot 或频道。</p>
        <Button asChild variant="outline" className="min-h-11">
          <Link href="/?view=chats" onNavigate={() => navigate()}>返回对话列表</Link>
        </Button>
      </div>}
      {view === "chat" && !unavailable && !displayed && !error && <div className="mx-auto grid w-full max-w-3xl gap-4 p-6" role="status" aria-label="正在读取会话">
        <Skeleton className="h-14 w-2/3" /><Skeleton className="h-20 w-3/4" />
      </div>}
      {displayed && current && !parentMessageId && <Conversation key={`${space.actor.id}:${displayed.thread.id}`} snapshot={current} actor={space.actor} heading={heading} onBack={goToNavigation} notice={notice}
        draftChat={fresh} focusComposer={fresh}
        canManageChannel={space.channels.some(channel => channel.id === displayed.thread.channelId && channel.ownerId === space.actor.id)}
        channelName={space.channels.find(channel => channel.id === channelId)?.name}
        replyId={threadId === mainId ? requestedReply ?? undefined : undefined}
        replyFocus={requestedReply && requestedMessage ? requestedMessage : undefined}
        messageFocus={focusedMessage ?? undefined} focusRequest={focusRequest}
        onOpenMessage={openMessage} onViewLatest={viewLatest}
        onOpenReply={openReply}
        onCloseReply={() => {
          if (replyHistory.current === displayed.thread.id && !search.has("content") && !requestedMessage) router.back();
          else router.replace(threadHref(displayed.thread.id) + (focusedMessage ? "&message=" + encodeURIComponent(focusedMessage) : ""), { scroll: false });
          replyHistory.current = undefined;
        }}
        bindable={bindable} models={space.models} unavailableModels={space.unavailableModels} demo={space.demo} realtime={channelId ? realtime : undefined}
        onStarted={async () => {
          const id = displayed.thread.id;
          await refreshThreadRows();
          if (selected.current !== id) return;
          await refreshThread(id);
          if (selected.current === id) router.replace(threadHref(id), { scroll: false });
        }}
        onRefresh={async () => {
          if (fresh) return;
          try { await Promise.all([refreshThread(displayed.thread.id), ...(channelId ? [] : [refreshThreadRows()])]); }
          catch (error) {
            if (!cannotOpenThread(error)) throw error;
            if (channelId) leaveChannel(displayed.thread.id);
            else unavailableThread(displayed.thread.id);
          }
        }}
        onRefreshBindable={refresh} onReloadError={error => setError(message(error))}
        onLeave={() => leaveChannel(displayed.thread.id)} />}
    </SidebarInset>
  </SidebarProvider>;
}
