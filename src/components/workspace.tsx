"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BotIcon, HashIcon, ListTodoIcon, PresentationIcon, Settings2Icon, UserRoundIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { TaskOptions } from "@/shared/contracts/chat";
import { ApiError, message, post, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { ChannelsPanel, ChannelSettings, type Channel, type ChannelBot, type Invite } from "./channels";
import { PreviewLink, TaskBadge, ThreadDetails, type Publication } from "./chat/details";
import { Memories } from "./chat/memories";
import { SlideOptions } from "./chat/slides";
import { Thread, type Active, type History } from "./chat/thread";
import { authClient, WorkspaceLogin } from "./workspace-login";
import { threadHref, WorkspaceSidebar } from "./workspace-sidebar";

type Space = BotSettings & {
  actor: { id: string; name: string; role: "admin" | "user" };
  threads: { id: string; name: string }[]; channels: Channel[]; invites: Invite[];
};
type Snapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string; botId?: string };
  history: History[]; active: Active[]; recent: Active[]; artifacts: Publication[];
  channelCursor: number; bots: ChannelBot[];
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
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [slidePanel, setSlidePanel] = useState<string>();
  const [slides, setSlides] = useState<{ threadId: string; options: TaskOptions }>();
  const selected = useRef<string | null>(null);
  const cursor = useRef(0);
  const shouldFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const authenticated = Boolean(space);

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

  const refreshThread = useCallback(async (id: string, signal?: AbortSignal) => {
    const current = await request<Snapshot>("/api/threads/" + id, { signal });
    if (!signal?.aborted && selected.current === id) {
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
  const options = slides?.threadId === threadId ? slides?.options : undefined;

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
  const task = thread?.active[0] ?? thread?.recent[0];
  const Icon = channelId ? HashIcon : BotIcon;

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
      <header className="flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-3 py-2 md:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <SidebarTrigger ref={sidebarTrigger} className="size-11 md:size-9" aria-label="切换会话侧栏" />
          <div className="min-w-0">
            <h1 ref={heading} tabIndex={-1} className="flex min-w-0 items-center gap-1.5 text-base font-semibold outline-none">
              {thread && <Icon className="hidden size-4 shrink-0 text-muted-foreground sm:block" />}
              <span className="truncate" title={thread?.thread.name}>{thread?.thread.name ?? (view === "bots" ? "我的 Bot" : view === "channels" ? "频道" : "会话")}</span>
            </h1>
            {thread && <p className="text-xs text-muted-foreground">{channelId ? "协作频道" : "私人会话"}</p>}
          </div>
        </div>
        {thread && <div key={thread.thread.id} className="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:pl-1 sm:justify-end">
          {task && <span role="status" className="hidden md:block"><TaskBadge state={task.state} /></span>}
          <Sheet open={slidePanel === thread.thread.id} onOpenChange={open => setSlidePanel(open ? thread.thread.id : undefined)}>
            <SheetTrigger asChild><Button variant="outline" size="sm" className="max-sm:min-h-11">
              <PresentationIcon />生成幻灯片
            </Button></SheetTrigger>
            <SheetContent className="w-full gap-0 sm:max-w-lg">
              <SheetHeader><SheetTitle>生成幻灯片</SheetTitle>
                <SheetDescription>设置素材、页数或修订版本，应用后在消息框发送需求。</SheetDescription></SheetHeader>
              <div className="min-h-0 overflow-y-auto px-4 pb-5">
                <SlideOptions id={thread.thread.id} versions={thread.artifacts} options={options}
                  update={options => {
                    setSlides(options ? { threadId: thread.thread.id, options } : undefined);
                    setSlidePanel(undefined);
                  }} />
              </div>
            </SheetContent>
          </Sheet>
          {(channelId || thread.thread.botId) && <Sheet>
            <SheetTrigger asChild><Button variant="ghost" size="sm" className="max-sm:min-h-11">
              {channelId ? <Settings2Icon /> : <UserRoundIcon />}{channelId ? "频道设置" : "个人记忆"}
            </Button></SheetTrigger>
            <SheetContent className="w-full gap-0 sm:max-w-md">
              <SheetHeader><SheetTitle>{channelId ? "频道设置" : "个人记忆"}</SheetTitle>
                <SheetDescription>{channelId ? "查看成员与 Bot，管理本频道的访问和连接。" : "管理这个 Bot 在你的私聊中可用的偏好。"}</SheetDescription></SheetHeader>
              <div className="min-h-0 overflow-y-auto px-4 pb-5">
                {channelId ? <ChannelSettings channelId={channelId}
                  bindable={[...space.bots.filter(bot => bot.kind === "private" && bot.enabled), ...space.system]}
                  onChanged={() => refreshThread(thread.thread.id)} onLeave={leave} /> : <Memories threadId={thread.thread.id} />}
              </div>
            </SheetContent>
          </Sheet>}
          <Sheet>
            <SheetTrigger asChild><Button variant="ghost" size="sm" className="max-sm:min-h-11">
              <ListTodoIcon />{thread.active.some(task => task.state === "waiting_approval" && task.actorId === space.actor.id) ? "待审批" : "会话详情"}
            </Button></SheetTrigger>
            <SheetContent className="w-full gap-0 sm:max-w-md">
              <SheetHeader><SheetTitle>会话详情</SheetTitle>
                <SheetDescription>查看网页预览、近期任务与工具审批。</SheetDescription></SheetHeader>
              <div className="min-h-0 overflow-y-auto px-4 pb-5">
                <ThreadDetails {...thread} actorId={space.actor.id} demo={space.demo} busy={busy} onDemo={async () => {
                  setBusy(true);
                  setError("");
                  try { await post("/api/demo/preview", { threadId: thread.thread.id }); await refreshThread(thread.thread.id); }
                  catch (error) { setError(message(error)); }
                  finally { setBusy(false); }
                }} onResolved={async () => {
                  await refreshThread(thread.thread.id);
                  setGeneration(value => value + 1);
                }} />
              </div>
            </SheetContent>
          </Sheet>
        </div>}
      </header>
      {error && <div className="mx-auto w-full max-w-3xl px-3 pt-3"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>}
      {view === "bots" && <div className="min-h-0 flex-1 overflow-y-auto">
        <BotPanel settings={space} admin={space.actor.role === "admin"} reload={refresh} focusForm={newItem} open={async botId => {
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
      {thread && <Thread key={thread.thread.id + ":" + generation} id={thread.thread.id} history={thread.history} active={thread.active}
        actorId={space.actor.id} actorName={space.actor.name} botName={thread.thread.name} bots={thread.bots} channel={Boolean(channelId)} options={options}
        onSubmitted={() => setSlides(undefined)} reload={() => void refreshThread(thread.thread.id).catch(error => setError(message(error)))}
        extras={<>
          {thread.artifacts[0] && <ul aria-label="会话产物"><li><PreviewLink item={thread.artifacts[0]} /></li></ul>}
          {options && <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
            <span>下一条消息将{options.baseVersionId ? "修订当前版本" : "生成幻灯片"}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSlides(undefined)}>清除设置</Button>
          </div>}
        </>} />}
    </SidebarInset>
  </SidebarProvider>;
}
