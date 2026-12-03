"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { ThreadListRow } from "@/shared/contracts/channels";
import type { ChannelMessage } from "@/shared/contracts/channel-rtc";
import { ApiError, message, post, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { BotGrid } from "./bot-cards";
import { ChannelsPanel, type Channel, type Invite } from "./channels";
import { Conversation, type ConversationSnapshot } from "./chat/conversation";
import type { ThreadChange } from "./chat/thread-list";
import { useChannelRtc } from "./chat/channel-rtc";
import { authClient, WorkspaceLogin } from "./workspace-login";
import { threadHref, WorkspaceSidebar } from "./workspace-sidebar";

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
  const requestedReply = requested ? search.get("reply") : null;
  const newItem = search.get("new") === "1";
  const [space, setSpace] = useState<Space>();
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [received, setReceived] = useState<ChannelMessage[]>([]);
  const [newPrivate, setNewPrivate] = useState(false);
  const [creatingThread, setCreatingThread] = useState(false);
  const startingPrivate = useRef(false);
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

  useEffect(() => {
    if (!actorId || typeof BroadcastChannel === "undefined") return;
    const updates = new BroadcastChannel("botbot.bots." + actorId);
    botChanges.current = updates;
    updates.onmessage = () => { void refreshSpace().catch(error => setError(message(error))); };
    return () => { botChanges.current = null; updates.close(); };
  }, [actorId, refreshSpace]);

  const refreshThread = useCallback(async (id: string, signal?: AbortSignal) => {
    const read = ++requestedRead.current;
    const current = await request<ConversationSnapshot>("/api/threads/" + id, { signal });
    if (!signal?.aborted && selected.current === id && read > appliedRead.current) {
      appliedRead.current = read;
      cursor.current = Math.max(cursor.current, current.channelCursor);
      setSnapshot(current);
    }
  }, []);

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
    navigate();
    router.push(threadHref(id), { scroll: false });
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
  useEffect(() => {
    if (!authenticated || view !== "chat" || requested || newPrivate) return;
    router.replace(fallback ? threadHref(fallback) : "/?view=bots", { scroll: false });
  }, [authenticated, fallback, requested, router, view, newPrivate]);

  useEffect(() => {
    if (!authenticated || view !== "channels") return;
    void Promise.resolve().then(refreshSpace).catch(error => setError(message(error)));
  }, [authenticated, refreshSpace, view]);

  useEffect(() => {
    selected.current = requested;
    cursor.current = 0;
    if (!authenticated || !requested) return;
    const controller = new AbortController();
    void refreshThread(requested, controller.signal).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404) unavailableThread(requested);
      else setError(message(error));
    });
    return () => controller.abort();
  }, [actorId, authenticated, requested, refreshThread, unavailableThread]);

  const thread = requested && snapshot?.thread.id === requested ? snapshot : undefined;
  const channelId = thread?.thread.channelId;
  const threadId = thread?.thread.id;
  const mainId = thread?.thread.mainThreadId;
  const parentMessageId = thread?.thread.parentMessageId;
  const openReply = useCallback((id: string) => {
    if (threadId) router.push(`${threadHref(threadId)}&reply=${encodeURIComponent(id)}`, { scroll: false });
  }, [router, threadId]);

  useEffect(() => {
    if (threadId && parentMessageId && mainId) {
      router.replace(`${threadHref(mainId)}&reply=${encodeURIComponent(threadId)}`, { scroll: false });
    }
  }, [mainId, parentMessageId, router, threadId]);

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
      if (threadId) void refreshThread(threadId).catch(error => {
        if (error instanceof ApiError && [401, 404].includes(error.status)) unavailableThread(threadId, channelId);
      });
    },
    onLostAccess() { if (threadId) unavailableThread(threadId, channelId); },
  });
  useEffect(() => { peerDelivery.current.open = realtime.state.open; }, [realtime.state.open]);

  useEffect(() => {
    if (!shouldFocus.current || newItem || (view === "chat" && !threadId)) return;
    shouldFocus.current = false;
    heading.current?.focus();
  }, [threadId, view, newItem]);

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
  const bindable = [...space.bots.filter(bot => bot.kind === "private" && bot.enabled), ...space.system];
  async function createThread(input: { botId: string }) {
    if (startingPrivate.current) return;
    startingPrivate.current = true;
    setCreatingThread(true);
    try {
      const created = await post<{ id: string }>("/api/threads", input);
      await refreshThreadRows();
      setNewPrivate(false);
      await openThread(created.id);
    } catch (error) { setError(message(error)); }
    finally { startingPrivate.current = false; setCreatingThread(false); }
  }
  async function changeThread(id: string, change: ThreadChange) {
    const result = await request<{ fallback?: string }>("/api/threads/" + id, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
    });
    const rows = await refreshThreadRows();
    if (id !== requested) return;
    if (change.action === "archive" || change.action === "delete") {
      const next = result.fallback ?? rows.find(row => !row.archived)?.id;
      if (next) await openThread(next);
      else { navigate(); router.replace("/?view=bots", { scroll: false }); }
    } else await refreshThread(id);
  }
  const notice = error && <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-3"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>;
  const durableIds = new Set(thread?.history.map(row => row.id));
  const current = thread && { ...thread, history: [...thread.history,
    ...received.filter(row => !thread.variants?.length && row.threadId === thread.thread.id && !durableIds.has(row.id)),
  ].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) };

  return <SidebarProvider className="h-dvh min-h-0 overflow-hidden">
    <WorkspaceSidebar actor={space.actor} threads={space.threads} channels={space.channels} invites={space.invites.length}
      activeChannel={channelId ?? undefined} onThreadOpen={id => void openThread(id)}
      onThreadNew={() => setNewPrivate(true)} onThreadChange={changeThread}
      active={view === "chat" ? requested ?? undefined : view} onNavigate={navigate} onMobileClose={navigated => {
        if (!navigated) { sidebarTrigger.current?.focus(); return; }
        const field = newItem ? document.querySelector<HTMLInputElement>("[data-creation-input]") : undefined;
        (field ?? heading.current)?.focus();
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
      {!thread && <>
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
          await createThread({ botId });
        }} />
      </div>}
      {view === "channels" && <div className="min-h-0 flex-1 overflow-y-auto">
        <ChannelsPanel channels={space.channels} invites={space.invites} open={openThread} refresh={refresh} focusForm={newItem} />
      </div>}
      {view === "chat" && !thread && !error && <div className="mx-auto grid w-full max-w-3xl gap-4 p-6" role="status" aria-label="正在读取会话">
        <Skeleton className="h-14 w-2/3" /><Skeleton className="h-20 w-3/4" />
      </div>}
      {thread && current && !parentMessageId && <Conversation key={`${space.actor.id}:${thread.thread.id}`} snapshot={current} actor={space.actor} heading={heading} sidebarTrigger={sidebarTrigger} notice={notice}
        canManageChannel={space.channels.some(channel => channel.id === thread.thread.channelId && channel.ownerId === space.actor.id)}
        channelName={space.channels.find(channel => channel.id === channelId)?.name}
        replyId={threadId === mainId ? requestedReply ?? undefined : undefined}
        onOpenReply={openReply}
        onCloseReply={() => router.replace(threadHref(thread.thread.id), { scroll: false })}
        bindable={bindable} models={space.models} unavailableModels={space.unavailableModels} demo={space.demo} realtime={channelId ? realtime : undefined}
        onRefresh={async () => { await Promise.all([refreshThread(thread.thread.id), ...(channelId ? [] : [refreshThreadRows()])]); }}
        onRefreshBindable={refresh} onReloadError={error => setError(message(error))} onLeave={leave} />}
    </SidebarInset>
    <Dialog open={newPrivate} onOpenChange={value => { if (!startingPrivate.current) setNewPrivate(value); }}>
      <DialogContent className="sm:max-w-2xl" showClose={!creatingThread} onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = [...document.querySelectorAll<HTMLButtonElement>("[data-thread-list-new]")].find(button => button.offsetParent);
        (trigger ?? sidebarTrigger.current)?.focus();
      }}>
        <DialogHeader><DialogTitle>新建私聊线程</DialogTitle><DialogDescription>选择这次要对话的 Bot。</DialogDescription></DialogHeader>
        {bindable.length ? <>
          <BotGrid bots={bindable} label="可私聊的 Bot" action={bot => <Button className="max-md:min-h-11" disabled={creatingThread}
            onClick={() => void createThread({ botId: bot.id })}>开始私聊</Button>} />
          {creatingThread && <p className="muted" role="status">正在创建私聊…</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </> : <div><Button onClick={() => {
          setNewPrivate(false);
          router.push("/?view=bots&new=1");
        }}>创建 Bot</Button></div>}
      </DialogContent>
    </Dialog>
  </SidebarProvider>;
}
