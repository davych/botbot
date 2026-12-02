"use client";

import { useCallback, useEffect, useState } from "react";
import { createAuthClient } from "better-auth/react";
import { Thread, type Active, type History } from "./chat/thread";
import { message, post } from "./api";
import { BotPanel, type BotSettings } from "./bots";

const auth = createAuthClient();
type Workspace = BotSettings & { actor: { id: string; name: string; role: string }; threads: { id: string; name: string }[] };
type Snapshot = { thread: { id: string; name: string }; history: History[]; active: Active[]; artifacts: { id: string; title: string; versionId: string; version: number }[] };

export function Workspace() {
  const [space, setSpace] = useState<Workspace>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [ready, setReady] = useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"chat" | "bots">("chat");

  const openThread = useCallback(async (id: string) => {
    const thread = await fetch("/api/threads/" + id, { cache: "no-store" });
    if (!thread.ok) throw new Error("无法打开会话。");
    setSnapshot(await thread.json());
    setView("chat");
    window.history.replaceState(null, "", "/?thread=" + id);
  }, []);

  const load = useCallback(async () => {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    if (response.status === 401) { setReady(true); return; }
    if (!response.ok) { setError("无法加载工作区。"); setReady(true); return; }
    const data: Workspace = await response.json();
    setSpace(data);
    const selected = new URL(location.href).searchParams.get("thread");
    const next = data.threads.find(thread => thread.id === selected) ?? data.threads[0];
    if (next) await openThread(next.id);
    else setView("bots");
    setReady(true);
  }, [openThread]);

  useEffect(() => { void Promise.resolve().then(load).catch(() => { setError("无法加载工作区。"); setReady(true); }); }, [load]);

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
          else await load();
        } catch { setError("连接失败，请重试。"); }
        finally { setBusy(false); }
      }}>
        <h1>botbot</h1>
        <p>{register ? "创建工作区账号" : "登录工作区"}</p>
        {register && <label>姓名<input name="name" autoComplete="name" required /></label>}
        <label>邮箱<input name="email" type="email" autoComplete="email" required /></label>
        <label>密码<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={12} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "提交中…" : register ? "注册" : "登录"}</button>
        <button className="quiet" type="button" onClick={() => { setRegister(!register); setError(""); }}>{register ? "已有账号？登录" : "创建账号"}</button>
      </form>
    </main>
  );
  return (
    <div className="workspace">
      <aside className="sidebar">
        <h1>botbot</h1>
        <p className="muted">我的会话</p>
        {space.threads.map(thread => <button type="button" className="nav-item" aria-current={view === "chat" && thread.id === snapshot?.thread.id ? "page" : undefined}
          key={thread.id} onClick={() => void openThread(thread.id).catch(error => setError(message(error)))}>{thread.name}</button>)}
        <button type="button" className="nav-item" aria-current={view === "bots" ? "page" : undefined} onClick={() => setView("bots")}>我的 Bot</button>
        {space.actor.role === "admin" && <a className="nav-item" href="/admin">平台管理</a>}
        <footer><span>{space.actor.name}</span><button className="quiet" onClick={async () => { await auth.signOut(); location.reload(); }}>退出</button></footer>
      </aside>
      <main className="conversation">
        {view === "bots" ? <BotPanel settings={space} admin={space.actor.role === "admin"} reload={async () => {
          const refreshed = await fetch("/api/workspace", { cache: "no-store" });
          if (!refreshed.ok) throw new Error("无法刷新 Bot。");
          setSpace(await refreshed.json());
        }} open={async botId => {
          const thread = await post<{ id: string }>("/api/threads", { botId });
          window.history.replaceState(null, "", "/?thread=" + thread.id);
          await load();
        }} /> : <>
        <header><h2>{snapshot?.thread.name ?? "正在加载…"}</h2><p className="muted">私人会话</p>
          {snapshot && space.demo && <button type="button" className="quiet" disabled={busy} onClick={async () => {
            setBusy(true);
            setError("");
            try { await post("/api/demo/preview", { threadId: snapshot.thread.id }); await load(); }
            catch (error) { setError(message(error)); }
            finally { setBusy(false); }
          }}>生成示例预览</button>}
        </header>
        {snapshot?.artifacts.length ? <ul className="artifact-strip" aria-label="会话产物">{snapshot.artifacts.map(item =>
          <li key={item.id}><a href={"/artifacts/" + item.id + "?version=" + item.versionId}>{item.title} · 第 {item.version} 版</a></li>)}</ul> : null}
        {snapshot && <Thread key={snapshot.thread.id} id={snapshot.thread.id} history={snapshot.history} active={snapshot.active}
          actorId={space.actor.id} reload={() => void openThread(snapshot.thread.id).catch(error => setError(message(error)))} />}
        </>}
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    </div>
  );
}
