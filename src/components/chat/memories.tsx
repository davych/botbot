"use client";

import { useEffect, useState } from "react";
import { message, post, request } from "../api";

type Memory = { id: string; text: string };

export function Memories({ threadId }: { threadId: string }) {
  const [rows, setRows] = useState<Memory[]>([]);
  const [editing, setEditing] = useState<Memory>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = "/api/memories?thread=" + threadId;
  useEffect(() => { void request<Memory[]>(endpoint).then(setRows).catch(error => setError(message(error))); }, [endpoint]);
  async function change(data: object) {
    setBusy(true);
    setError("");
    try { await post("/api/memories", { threadId, ...data }); setRows(await request(endpoint)); setEditing(undefined); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }

  return <section className="channel-settings" aria-label="个人记忆">
    <h3>个人记忆</h3>
    <p className="muted">手动保存你希望这个 Bot 在私聊中记住的偏好。</p>
    {error && <p role="alert" className="error">{error}</p>}
    <ul className="settings-list">{rows.map(row => <li key={row.id}><span>{row.text}</span><div className="row-actions">
      <button className="quiet" type="button" disabled={busy} onClick={() => setEditing(row)}>编辑</button>
      <button className="quiet" type="button" disabled={busy} onClick={() => void change({ action: "delete", id: row.id })}>忘记</button>
    </div></li>)}</ul>
    <form className="inline-form" key={editing?.id ?? rows.length} onSubmit={event => {
      event.preventDefault();
      void change({ action: "save", id: editing?.id, text: new FormData(event.currentTarget).get("text") });
    }}>
      <label>稳定偏好<input name="text" defaultValue={editing?.text} maxLength={500} required /></label>
      <button className="primary" disabled={busy}>保存偏好</button>
    </form>
  </section>;
}
