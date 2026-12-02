"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createAuthClient } from "better-auth/react";
import { Thread, type Active, type History } from "./chat/thread";
import { ApiError, message, post, request } from "./api";
import { BotPanel, type BotSettings } from "./bots";
import { ChannelsPanel, ChannelSettings, type Channel, type ChannelBot, type Invite } from "./channels";

const auth = createAuthClient();
type Space = BotSettings & {
  actor: { id: string; name: string; role: "admin" | "user" };
  threads: { id: string; name: string }[]; channels: Channel[]; invites: Invite[];
};
type View = "chat" | "bots" | "channels";
type Publication = { id: string; title: string; versionId: string; version: number };
type Snapshot = {
  thread: { id: string; name: string; kind: "private" | "channel"; channelId?: string };
  history: History[]; active: Active[]; recent: Active[]; artifacts: Publication[];
  channelCursor: number; bots: ChannelBot[];
};

export const taskNames: Record<string, string> = {
  queued: "排队中", running: "进行中", succeeded: "已完成", failed: "未完成", cancel_requested: "正在停止",
  cancelled: "已停止", needs_attention: "需调整", waiting_approval: "待审批",
};

export function Workspace() {
  const [space, setSpace] = useState<Space>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [ready, setReady] = useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>("chat");
  const [settings, setSettings] = useState(false);
  const selected = useRef<string | undefined>(undefined);
  const cursor = useRef(0);

  const refreshSpace = useCallback(async () => {
    const data = await request<Space>("/api/workspace");
    setSpace(data);
    return data;
  }, []);

  const refreshThread = useCallback(async (id: string) => {
    const current = await request<Snapshot>("/api/threads/" + id);
    if (selected.current === id) {
      cursor.current = Math.max(cursor.current, current.channelCursor);
      setSnapshot(current);
    }
  }, []);

  const openThread = useCallback(async (id: string) => {
    selected.current = id;
    cursor.current = 0;
    const next = await request<Snapshot>("/api/threads/" + id);
    if (selected.current !== id) return;
    cursor.current = next.channelCursor;
    setSettings(false);
    setSnapshot(next);
    setView("chat");
    window.history.replaceState(null, "", "/?thread=" + id);
  }, []);

  const leave = useCallback(() => {
    selected.current = undefined;
    setView("channels");
    setSnapshot(undefined);
    setSettings(false);
    window.history.replaceState(null, "", "/");
    void refreshSpace().catch(error => setError(message(error)));
  }, [refreshSpace]);

  const initialize = useCallback(async () => {
    try {
      const data = await refreshSpace();
      const available = [...data.threads.map(thread => thread.id), ...data.channels.map(channel => channel.threadId)];
      const requested = new URL(location.href).searchParams.get("thread");
      const id = requested && available.includes(requested) ? requested : available[0];
      if (id) await openThread(id);
      else setView("bots");
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) setError(message(error));
    } finally { setReady(true); }
  }, [openThread, refreshSpace]);

  useEffect(() => { void Promise.resolve().then(initialize); }, [initialize]);

  const channelId = snapshot?.thread.channelId;
  const threadId = snapshot?.thread.id;
  useEffect(() => {
    if (!channelId || !threadId || view !== "chat") return;
    const source = new EventSource("/api/channels/" + channelId + "/events?afterSeq=" + cursor.current);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stale = false;
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshThread(threadId).catch(error => {
          if (stale) return;
          if (error instanceof ApiError && [401, 404].includes(error.status)) {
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
    return () => { stale = true; clearTimeout(timer); source.close(); };
  }, [channelId, threadId, view, refreshThread, leave]);

  if (!ready) return <main className="entry"><p role="status">正在加载工作区…</p></main>;
  if (!space) return (
    <main className="entry">
      <form className="entry-form" onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const email = String(form.get("email"));
        const password = String(form.get("password"));
        setBusy(true);
        setError("");
        try {
          const result = register ? await auth.signUp.email({ email, password, name: String(form.get("name")) })
            : await auth.signIn.email({ email, password });
          if (result.error) setError(register ? "注册失败。请检查邮箱及密码。" : "登录失败。请检查邮箱及密码。");
          else await initialize();
        } catch { setError("连接失败，请重试。"); }
        finally { setBusy(false); }
      }}>
        <h1>botbot</h1>
        <p>{register ? "创建工作区账号" : "登录工作区"}</p>
        {register && <label>姓名<input name="name" autoComplete="name" maxLength={80} required /></label>}
        <label>邮箱<input name="email" type="email" autoComplete="email" required /></label>
        <label>密码<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={12} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "提交中…" : register ? "注册" : "登录"}</button>
        <button className="quiet" type="button" onClick={() => { setRegister(!register); setError(""); }}>{register ? "已有账号？登录" : "创建账号"}</button>
      </form>
    </main>
  );

  const choose = (id: string) => {
    setError("");
    void openThread(id).catch(error => setError(message(error)));
  };
  const show = (view: View) => { setError(""); setView(view); };
  const refresh = () => refreshSpace().then(() => {});
  return (
    <div className="workspace">
      <aside className="sidebar">
        <h1>botbot</h1>
        <nav className="workspace-nav" aria-label="工作区">
          <button type="button" className="nav-item" aria-current={view === "bots" ? "page" : undefined} onClick={() => show("bots")}>我的 Bot</button>
          <button type="button" className="nav-item" aria-current={view === "channels" ? "page" : undefined} onClick={() => {
            show("channels");
            void refreshSpace().catch(error => setError(message(error)));
          }}>频道{space.invites.length ? " · " + space.invites.length + " 个邀请" : ""}</button>
          {space.actor.role === "admin" && <Link className="nav-item" href="/admin">平台管理</Link>}
        </nav>
        <nav className="workspace-nav sessions" aria-label="会话">
          {space.threads.length > 0 && <p className="muted nav-caption">私聊</p>}
          {space.threads.map(thread => <button type="button" className="nav-item" aria-current={view === "chat" && thread.id === threadId ? "page" : undefined}
            key={thread.id} onClick={() => choose(thread.id)}>{thread.name}</button>)}
          {space.channels.length > 0 && <p className="muted nav-caption">协作频道</p>}
          {space.channels.map(channel => <button type="button" className="nav-item" aria-current={view === "chat" && channel.threadId === threadId ? "page" : undefined}
            key={channel.id} onClick={() => choose(channel.threadId)}><span aria-hidden="true"># </span>{channel.name}</button>)}
        </nav>
        <footer><span>{space.actor.name}</span><button className="quiet" onClick={async () => {
          await auth.signOut();
          window.history.replaceState(null, "", "/");
          location.reload();
        }}>退出</button></footer>
      </aside>
      <main className="conversation">
        {error && <p role="alert" className="workspace-error error">{error}</p>}
        {view === "bots" && <BotPanel settings={space} admin={space.actor.role === "admin"} reload={refresh} open={async botId => {
          const thread = await post<{ id: string }>("/api/threads", { botId });
          await refresh();
          await openThread(thread.id);
        }} />}
        {view === "channels" && <ChannelsPanel channels={space.channels} invites={space.invites} open={openThread} refresh={refresh} />}
        {view === "chat" && snapshot && <>
          <header className="conversation-title">
            <div><h2>{snapshot.thread.name}</h2><p className="muted">{channelId ? "频道主讨论" : "私人会话"}</p></div>
            {channelId && <button type="button" className="quiet" aria-expanded={settings} onClick={() => setSettings(!settings)}>频道设置</button>}
          </header>
          {settings && channelId && <ChannelSettings key={channelId} channelId={channelId}
            bindable={[...space.bots.filter(bot => bot.kind === "private" && bot.enabled), ...space.system]}
            onChanged={() => refreshThread(snapshot.thread.id)} onLeave={leave} />}
          <div className="conversation-body">
            <Thread key={snapshot.thread.id} id={snapshot.thread.id} history={snapshot.history} active={snapshot.active}
              actorId={space.actor.id} bots={snapshot.bots} channel={Boolean(channelId)}
              reload={() => void refreshThread(snapshot.thread.id).catch(error => setError(message(error)))} />
            <aside className="thread-meta" aria-label="会话产物和任务">
              <section>
                <h3>网页预览</h3>
                {snapshot.artifacts.length ? <ul className="meta-list" aria-label="会话产物">{snapshot.artifacts.map(item =>
                  <li key={item.id}><Link href={"/artifacts/" + item.id + "?version=" + item.versionId}><strong>{item.title}</strong><span>第 {item.version} 版</span></Link></li>)}</ul>
                  : <p className="muted">生成的幻灯片会显示在这里。</p>}
                {space.demo && <button type="button" className="quiet demo-preview" disabled={busy} onClick={async () => {
                  setBusy(true);
                  setError("");
                  try { await post("/api/demo/preview", { threadId: snapshot.thread.id }); await refreshThread(snapshot.thread.id); }
                  catch (error) { setError(message(error)); }
                  finally { setBusy(false); }
                }}>生成示例预览</button>}
              </section>
              {snapshot.recent.length > 0 && <section>
                <h3>近期任务</h3>
                <ul className="meta-tasks">{snapshot.recent.slice(0, 5).map(task => <li key={task.id}>
                  <span data-state={task.state}>{taskNames[task.state] ?? task.state}</span>{task.detail && <p className="muted">{task.detail}</p>}
                </li>)}</ul>
              </section>}
            </aside>
          </div>
        </>}
      </main>
    </div>
  );
}
