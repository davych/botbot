"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { TaskOptions } from "@/shared/contracts/chat";
import type { Publication } from "@/shared/contracts/artifacts";
import { ApiError, message, post, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { ChannelsPanel, type Channel, type Invite } from "./channels";
import { Attachments } from "./chat/attachments";
import { Conversation, type ConversationSnapshot } from "./chat/conversation";
import { authClient, WorkspaceLogin } from "./workspace-login";
import { threadHref, WorkspaceSidebar } from "./workspace-sidebar";

type Space = BotSettings & {
  actor: { id: string; name: string; role: "admin" | "user" };
  threads: { id: string; name: string }[]; channels: Channel[]; invites: Invite[];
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
  const newItem = search.get("new") === "1";
  const [space, setSpace] = useState<Space>();
  const [snapshot, setSnapshot] = useState<ConversationSnapshot>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<{ threadId: string; options: TaskOptions; referenceTitle?: string }>();
  const selected = useRef<string | null>(null);
  const cursor = useRef(0);
  const requestedRead = useRef(0);
  const appliedRead = useRef(0);
  const shouldFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const botChanges = useRef<BroadcastChannel>(null);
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

  const fallback = space?.threads[0]?.id ?? space?.channels[0]?.threadId;
  useEffect(() => {
    if (!authenticated || view !== "chat" || requested) return;
    router.replace(fallback ? threadHref(fallback) : "/?view=bots", { scroll: false });
  }, [authenticated, fallback, requested, router, view]);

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
      if (error instanceof ApiError && error.status === 404) {
        leave();
        setError("你已失去这个会话的访问权限。");
      } else setError(message(error));
    });
    return () => controller.abort();
  }, [authenticated, requested, refreshThread, leave]);

  const thread = requested && snapshot?.thread.id === requested ? snapshot : undefined;
  const channelId = thread?.thread.channelId;
  const threadId = thread?.thread.id;
  const currentDraft = draft?.threadId === threadId ? draft : undefined;
  const options = currentDraft?.options;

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
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshThread(threadId, controller.signal).catch(error => {
          if (!controller.signal.aborted && error instanceof ApiError && [401, 404].includes(error.status)) {
            source.close();
            leave();
            setError("你已失去这个频道的访问权限。");
          }
        });
      }, 65);
    };
    source.onmessage = sync;
    source.onerror = sync;
    source.addEventListener("closed", sync);
    return () => { controller.abort(); clearTimeout(timer); source.close(); };
  }, [channelId, threadId, refreshThread, leave]);

  if (!ready) return <WorkspaceLoading />;
  if (!space) return <WorkspaceLogin onLogin={initialize} initialError={error} />;

  const refresh = () => refreshSpace().then(() => {});
  const notice = error && <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-3"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>;
  function reference(item: Publication) {
    if (!threadId) return;
    setDraft({ threadId, options: { ...options, baseVersionId: item.versionId }, referenceTitle: item.title + " · 第 " + item.version + " 版" });
  }

  return <SidebarProvider className="h-dvh min-h-0 overflow-hidden">
    <WorkspaceSidebar actor={space.actor} threads={space.threads} channels={space.channels} invites={space.invites.length}
      active={view === "chat" ? requested ?? undefined : view} onNavigate={navigate} onMobileClose={navigated => {
        if (!navigated) { sidebarTrigger.current?.focus(); return; }
        const field = newItem ? document.querySelector<HTMLInputElement>("[data-creation-input]") : undefined;
        (field ?? heading.current)?.focus();
      }} onSignOut={async () => {
        try {
          await authClient.signOut({ fetchOptions: { throw: true } });
          setSpace(undefined);
          setSnapshot(undefined);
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
        <BotPanel settings={space} admin={space.actor.role === "admin"} reload={async () => {
          await refresh();
          botChanges.current?.postMessage("updated");
        }} focusForm={newItem} open={async botId => {
          const created = await post<{ id: string }>("/api/threads", { botId });
          await refresh();
          await openThread(created.id);
        }} />
      </div>}
      {view === "channels" && <div className="min-h-0 flex-1 overflow-y-auto">
        <ChannelsPanel channels={space.channels} invites={space.invites} open={openThread} refresh={refresh} focusForm={newItem} />
      </div>}
      {view === "chat" && !thread && !error && <div className="mx-auto grid w-full max-w-3xl gap-4 p-6" role="status" aria-label="正在读取会话">
        <Skeleton className="h-14 w-2/3" /><Skeleton className="h-20 w-3/4" />
      </div>}
      {thread && <Conversation key={thread.thread.id} snapshot={thread} actor={space.actor} heading={heading} sidebarTrigger={sidebarTrigger} notice={notice}
        canManageChannel={space.channels.some(channel => channel.id === thread.thread.channelId && channel.ownerId === space.actor.id)}
        bindable={[...space.bots.filter(bot => bot.kind === "private" && bot.enabled), ...space.system]} models={space.models} demo={space.demo} options={options}
        onSubmitted={() => setDraft(undefined)} onRefresh={() => refreshThread(thread.thread.id)} onRefreshBindable={refresh}
        onReloadError={error => setError(message(error))}
        onLeave={leave} onReference={reference}
        extras={<Attachments threadId={thread.thread.id} options={options} referenceTitle={currentDraft?.referenceTitle}
          onAssets={assetIds => setDraft({ threadId: thread.thread.id, options: { ...options, assetIds }, referenceTitle: currentDraft?.referenceTitle })}
          clearReference={() => setDraft({ threadId: thread.thread.id, options: { assetIds: options?.assetIds } })} />} />}
    </SidebarInset>
  </SidebarProvider>;
}
