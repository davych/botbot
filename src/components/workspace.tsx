"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { ThreadListRow } from "@/shared/contracts/channels";
import type { ChannelMessage } from "@/shared/contracts/channel-rtc";
import type { WorkItem } from "@/shared/contracts/activity";
import { ApiError, message, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { ChannelsPanel, type Channel, type Invite } from "./channels";
import { Conversation, type ConversationSnapshot } from "./chat/conversation";
import { chatDraftId } from "./chat/conversation-inputs";
import type { ThreadChange } from "./chat/thread-list";
import { useChannelRtc } from "./chat/channel-rtc";
import { authClient, WorkspaceLogin } from "./workspace-login";
import { botHref, threadHref, WorkspaceSidebar } from "./workspace-sidebar";

type Space = BotSettings & {
  actor: { id: string; name: string; role: "admin" | "user" };
  threads: ThreadListRow[]; channels: Channel[]; invites: Invite[];
  models: ChatModel[]; unavailableModels: UnavailableModel[];
};
export function WorkspaceLoading() {
  return <main className="grid min-h-dvh place-items-center px-4" role="status" aria-label="正在加载工作区">
    <div className="grid w-full max-w-sm gap-3">
      <Skeleton className="h-7 w-36" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
    </div>
  </main>;
}

export function Workspace() {
  const router = useRouter();
  const search = useSearchParams();
  const route = search.get("view");
  const view = route === "bots" || route === "channels" ? route : "chat";
  const requested = view === "chat" ? search.get("thread") : null;
  const requestedBot = view === "chat" && !requested ? search.get("bot") : null;
  const draftKey = requestedBot ? search.get("draft") : null;
  const draftId = draftKey && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(draftKey) ? draftKey : null;
  const requestedId = requested ?? draftId;
  const requestedReply = requested ? search.get("reply") : null;
  const requestedMessage = requested ? search.get("message") : null;
  const focusedMessage = requestedReply ? null : requestedMessage;
  const newItem = search.get("new") === "1";
  const [space, setSpace] = useState<Space>();
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [received, setReceived] = useState<ChannelMessage[]>([]);
  const [workState, setWorkState] = useState<{ actorId: string; items: WorkItem[]; error: string }>();
  const [sync, setSync] = useState<{ id: string; label: string }>();
  const [blankId, setBlankId] = useState<string>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const selected = useRef<string | null>(null);
  const cursor = useRef(0);
  const requestedRead = useRef(0);
  const appliedRead = useRef(0);
  const shouldFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const botChanges = useRef<BroadcastChannel>(null);
  const peerDelivery = useRef({ open: 0, seen: new Set<string>() });
  const authenticated = Boolean(space);
  const actorId = space?.actor.id;
  const bindable = space ? [...space.bots.filter(bot => bot.kind === "private" && bot.enabled)
    .map(bot => ({ ...bot, description: bot.current.description, modelId: bot.current.modelId })), ...space.system] : [];
  const draftBot = bindable.find(bot => bot.id === requestedBot);
  const draftBotId = draftBot?.id;

  const refreshSpace = useCallback(async () => {
    const data = await request<Space>("/api/workspace");
    setSpace(data);
    return data;
  }, []);

  const initialize = useCallback(async () => {
    try { await refreshSpace(); }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) setError(message(error));
    } finally { setReady(true); }
  }, [refreshSpace]);

  useEffect(() => { void Promise.resolve().then(initialize); }, [initialize]);

  const refreshWork = useCallback(async (signal?: AbortSignal) => {
    if (!actorId) return;
    try {
      const items = await request<WorkItem[]>("/api/workspace/work", { signal });
      if (!signal?.aborted) setWorkState({ actorId, items, error: "" });
    } catch (error) {
      if (!signal?.aborted) setWorkState(previous => ({
        actorId, items: previous?.actorId === actorId ? previous.items : [], error: message(error),
      }));
    }
  }, [actorId]);

  useEffect(() => {
    if (!actorId) return;
    const controller = new AbortController();
    const refresh = () => { if (!document.hidden) void refreshWork(controller.signal); };
    const timer = setInterval(refresh, 4000);
    refresh();
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); controller.abort(); };
  }, [actorId, refreshWork]);

  useEffect(() => {
    if (!actorId || typeof BroadcastChannel === "undefined") return;
    const updates = new BroadcastChannel("botbot.bots." + actorId);
    botChanges.current = updates;
    updates.onmessage = () => { void refreshSpace().catch(error => setError(message(error))); };
    return () => { botChanges.current = null; updates.close(); };
  }, [actorId, refreshSpace]);

  const refreshThread = useCallback(async (id: string, signal?: AbortSignal) => {
    const read = ++requestedRead.current;
    const endpoint = "/api/threads/" + id;
    let current: ConversationSnapshot;
    try {
      current = await request<ConversationSnapshot>(endpoint + (focusedMessage ? "?message=" + encodeURIComponent(focusedMessage) : ""), { signal });
    } catch (error) {
      if (!focusedMessage || !(error instanceof ApiError) || error.status !== 404) throw error;
      current = await request<ConversationSnapshot>(endpoint, { signal });
      if (!signal?.aborted && selected.current === id) setError("这条消息已删除或无法查看。已返回当前会话。");
    }
    if (!signal?.aborted && selected.current === id && read > appliedRead.current) {
      appliedRead.current = read;
      cursor.current = Math.max(cursor.current, current.channelCursor);
      setSnapshot(current);
    }
    return current;
  }, [focusedMessage]);

  const refreshThreadRows = useCallback(async () => {
    const rows = await request<ThreadListRow[]>("/api/threads");
    setSpace(current => current && { ...current, threads: rows });
    return rows;
  }, []);

  function navigate() {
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

  const leave = useCallback(() => {
    selected.current = null;
    shouldFocus.current = true;
    router.replace("/?view=channels", { scroll: false });
    void Promise.resolve().then(refreshSpace).catch(error => setError(message(error)));
  }, [refreshSpace, router]);

  const unavailableThread = useCallback((threadId: string, channelId?: string) => {
    if (selected.current !== threadId) return;
    selected.current = null;
    shouldFocus.current = true;
    void refreshSpace().then(data => {
      const next = data.channels.find(row => row.id === channelId)?.threadId
        ?? data.threads.find(row => row.id !== threadId && !row.archived)?.id ?? data.channels[0]?.threadId;
      router.replace(next && next !== threadId ? threadHref(next) : "/?view=channels", { scroll: false });
      setError("你已失去这个会话的访问权限。");
    }).catch(() => leave());
  }, [leave, refreshSpace, router]);

  const fallback = space?.threads.find(row => !row.archived)?.id ?? space?.channels[0]?.threadId;
  const recentBotThread = space?.threads.find(row => row.botId === requestedBot && !row.archived)?.id;
  useEffect(() => {
    if (!authenticated || view !== "chat" || requestedId) return;
    if (!requestedBot) {
      router.replace(fallback ? threadHref(fallback) : "/?view=bots", { scroll: false });
      return;
    }
    if (!draftBotId) {
      void Promise.resolve().then(() => setError("这个 Bot 已不可用。可以从侧栏选择其他 Bot 或打开管理页。"));
      return;
    }
    if (recentBotThread) router.replace(threadHref(recentBotThread), { scroll: false });
    else {
      const id = chatDraftId();
      router.replace(botHref(draftBotId) + "&draft=" + id, { scroll: false });
    }
  }, [authenticated, draftBotId, fallback, recentBotThread, requestedBot, requestedId, router, view]);

  useEffect(() => {
    if (!authenticated || view !== "channels") return;
    void Promise.resolve().then(refreshSpace).catch(error => setError(message(error)));
  }, [authenticated, refreshSpace, view]);

  useEffect(() => {
    selected.current = requestedId;
    cursor.current = 0;
    if (!authenticated || !requestedId) return;
    const controller = new AbortController();
    void refreshThread(requestedId, controller.signal).then(current => {
      if (draftId && !controller.signal.aborted) {
        if (current.thread.botId !== requestedBot) setError("该 Chat 链接与当前 Bot 不匹配。");
        else router.replace(threadHref(requestedId), { scroll: false });
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404 && draftId) {
        if (draftBotId) setBlankId(requestedId);
        else setError("这个 Bot 已不可用。");
      } else if (error instanceof ApiError && error.status === 404) unavailableThread(requestedId);
      else setError(message(error));
    });
    return () => controller.abort();
  }, [actorId, authenticated, draftBotId, draftId, requestedBot, requestedId, refreshThread, router, unavailableThread]);

  const fresh = Boolean(draftId && blankId === draftId && draftBot && snapshot?.thread.id !== draftId);
  const thread: ConversationSnapshot | undefined = requestedId && snapshot?.thread.id === requestedId
    && (!draftId || snapshot.thread.botId === requestedBot) ? snapshot : undefined;
  const blank: ConversationSnapshot | undefined = fresh && draftId && draftBot ? {
    thread: { id: draftId, kind: "private", name: draftBot.name, botId: draftBot.id },
    botName: draftBot.name, chatBot: { ...draftBot, available: true },
    defaultModelId: draftBot.modelId,
    history: [], active: [], recent: [], artifacts: [], channelCursor: 0, bots: [],
  } : undefined;
  const displayed = thread ?? blank;
  const displayedId = displayed?.thread.id;
  const channelId = thread?.thread.channelId;
  const threadId = thread?.thread.id;
  const mainId = thread?.thread.mainThreadId;
  const parentMessageId = thread?.thread.parentMessageId;
  const openReply = useCallback((id: string) => {
    if (threadId) router.push(`${threadHref(threadId)}&reply=${encodeURIComponent(id)}`, { scroll: false });
  }, [router, threadId]);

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
      setSync({ id: threadId, label: "正在核对服务器历史" });
      void refreshThread(threadId).then(() => {
        if (selected.current === threadId) setSync({ id: threadId, label: "服务器历史已同步" });
      }).catch(error => {
        if (selected.current === threadId) setSync({ id: threadId, label: "暂无法同步服务器历史" });
        if (error instanceof ApiError && [401, 404].includes(error.status)) unavailableThread(threadId, channelId);
      });
    },
    onLostAccess() { if (threadId) unavailableThread(threadId, channelId); },
  });
  useEffect(() => { peerDelivery.current.open = realtime.state.open; }, [realtime.state.open]);

  useEffect(() => {
    if (!shouldFocus.current || newItem || (view === "chat" && !displayedId)) return;
    shouldFocus.current = false;
    if (!fresh) heading.current?.focus();
  }, [displayedId, fresh, view, newItem]);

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
          if (!controller.signal.aborted && error instanceof ApiError && [401, 404].includes(error.status)) {
            source.close();
            unavailableThread(threadId, channelId);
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
  }, [channelId, threadId, refreshSpace, refreshThread, unavailableThread]);

  if (!ready) return <WorkspaceLoading />;
  if (!space) return <WorkspaceLogin onLogin={initialize} initialError={error} />;

  const refresh = () => refreshSpace().then(() => {});
  async function changeThread(id: string, change: ThreadChange) {
    const result = await request<{ fallback?: string }>("/api/threads/" + id, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
    });
    const rows = await refreshThreadRows();
    if (id !== requested) return;
    if (change.action === "archive" || change.action === "delete") {
      const bot = thread?.thread.botId;
      const next = result.fallback ?? rows.find(row => !row.archived && row.botId === bot)?.id;
      if (next) await openThread(next);
      else if (bot && bindable.some(item => item.id === bot)) newChat(bot);
      else { navigate(); router.replace("/?view=bots", { scroll: false }); }
    } else await refreshThread(id);
  }
  function openMessage(threadId: string, messageId: string) {
    setError("");
    const primary = requested && requestedReply === threadId ? threadHref(requested) + "&reply=" + encodeURIComponent(threadId) : threadHref(threadId);
    router.push(primary + "&message=" + encodeURIComponent(messageId), { scroll: false });
  }
  function viewLatest() {
    if (!requested) return;
    setError("");
    router.replace(threadHref(requested) + (requestedReply ? "&reply=" + encodeURIComponent(requestedReply) : ""), { scroll: false });
  }
  const notice = error && <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-3"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>;
  const durableIds = new Set(displayed?.history.map(row => row.id));
  const current = displayed && { ...displayed, history: [...displayed.history,
    ...received.filter(row => !displayed.focus && !displayed.variants?.length && row.threadId === displayed.thread.id && !durableIds.has(row.id)),
  ].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) };
  const work = workState?.actorId === actorId ? workState : undefined;

  return <SidebarProvider className="h-dvh min-h-0 overflow-hidden">
    <WorkspaceSidebar actor={space.actor} bots={bindable} channels={space.channels} invites={space.invites.length}
      work={work?.items ?? []} workError={work?.error ?? ""} onWorkReload={() => void refreshWork()}
      onWorkOpen={item => openMessage(item.threadId, item.messageId)}
      activeChannel={channelId ?? undefined} activeBot={displayed?.thread.botId ?? requestedBot ?? undefined}
      active={view === "chat" ? requested ?? undefined : view} onNavigate={navigate} onMobileClose={navigated => {
        if (!navigated) { sidebarTrigger.current?.focus(); return; }
        const field = document.querySelector<HTMLElement>("[data-search-hit], [data-chat-draft] [data-composer] textarea, [data-creation-input]");
        (field ?? heading.current)?.focus({ preventScroll: true });
      }} onSignOut={async () => {
        try {
          await authClient.signOut({ fetchOptions: { throw: true } });
          setSpace(undefined);
          setSnapshot(undefined);
          setReceived([]);
          router.replace("/", { scroll: false });
        } catch { setError("无法退出，请重试。"); }
      }} />
    <SidebarInset className="min-w-0 min-h-0">
      {!displayed && <>
        <header className="flex min-h-16 shrink-0 items-center gap-2 border-b px-2 py-2 sm:px-4">
          <SidebarTrigger ref={sidebarTrigger} className="size-11 md:size-9" aria-label="切换会话侧栏" />
          <h1 ref={heading} tabIndex={-1} className="rounded-sm text-base font-semibold focus-visible:outline-2 sm:text-lg">
            {view === "bots" ? "我的 Bot" : view === "channels" ? "频道" : "会话"}
          </h1>
        </header>
        {notice}
      </>}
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
      {view === "chat" && !displayed && !error && <div className="mx-auto grid w-full max-w-3xl gap-4 p-6" role="status" aria-label="正在读取会话">
        <Skeleton className="h-14 w-2/3" /><Skeleton className="h-20 w-3/4" />
      </div>}
      {displayed && current && !parentMessageId && <Conversation key={`${space.actor.id}:${displayed.thread.id}`} snapshot={current} actor={space.actor} heading={heading} sidebarTrigger={sidebarTrigger} notice={notice}
        draftChat={fresh} focusComposer={fresh}
        botChats={current.chatBot && { bot: current.chatBot, onNew: () => newChat(current.chatBot!.id),
          onOpen: id => void openThread(id), onChange: changeThread }}
        canManageChannel={space.channels.some(channel => channel.id === displayed.thread.channelId && channel.ownerId === space.actor.id)}
        channelName={space.channels.find(channel => channel.id === channelId)?.name}
        replyId={threadId === mainId ? requestedReply ?? undefined : undefined}
        replyFocus={requestedReply && requestedMessage ? requestedMessage : undefined}
        onOpenMessage={openMessage} onViewLatest={viewLatest}
        onOpenReply={openReply}
        onCloseReply={() => router.replace(threadHref(displayed.thread.id), { scroll: false })}
        bindable={bindable} models={space.models} unavailableModels={space.unavailableModels} demo={space.demo} realtime={channelId ? realtime : undefined}
        syncLabel={sync?.id === threadId ? sync?.label : undefined}
        onStarted={async () => {
          const id = displayed.thread.id;
          await refreshThreadRows();
          if (selected.current !== id) return;
          await refreshThread(id);
          if (selected.current === id) router.replace(threadHref(id), { scroll: false });
        }}
        onRefresh={async () => { if (!fresh) await Promise.all([refreshThread(displayed.thread.id), ...(channelId ? [] : [refreshThreadRows()])]); }}
        onRefreshBindable={refresh} onReloadError={error => setError(message(error))} onLeave={leave} />}
    </SidebarInset>
  </SidebarProvider>;
}
