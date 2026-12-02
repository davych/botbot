"use client";

import { useState } from "react";
import { message, post, request } from "./api";
import { ConnectionsPanel, type Connection } from "./connections";

export type ModelChoice = { id: string; name: string; provider: string; modelId: string };
export type OwnBot = {
  id: string; name: string; kind: "private" | "system"; published: boolean; enabled: boolean;
  current: { description: string; soul: string; modelId: string | null; version: number };
  skills: string[]; tools: string[]; mcpIds: string[];
};
export type SharedBot = { id: string; name: string; description: string };
export type BotSettings = {
  bots: OwnBot[]; system: SharedBot[]; models: ModelChoice[]; skills: { id: string; name: string; version: number }[];
  tools: { id: string; name: string }[]; demo: boolean; mcp: Connection[];
};

export function BotPanel({ settings, admin, reload, open }: {
  settings: BotSettings; admin: boolean; reload: () => Promise<void>; open: (botId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<OwnBot>();
  const [kind, setKind] = useState<"private" | "system">("private");
  const [versions, setVersions] = useState<{ botId: string; items: OwnBot["current"][] }>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try { await action(); }
    catch (error) { setFeedback({ text: message(error), error: true }); }
    finally { setBusy(false); }
  }

  return <div className="settings settings-in-workspace">
    <header className="settings-top"><h2>我的 Bot</h2></header>
    <section className="settings-section" aria-label="可管理的 Bot">
      <ul className="settings-list">
        {settings.bots.map(bot => <li key={bot.id}>
          <div><strong>{bot.name}</strong><p className="muted">第 {bot.current.version} 版 · {bot.kind === "system" ? "系统 Bot" : "私有 Bot"} · {bot.enabled ? "已启用" : "已停用"}</p>
            {versions?.botId === bot.id && <ul className="versions">{versions.items.map(item => <li key={item.version}>第 {item.version} 版 · {item.description.slice(0, 80)}</li>)}</ul>}
          </div>
          <div className="row-actions">
            <button className="quiet" disabled={busy} onClick={() => { setEditing(bot); setKind(bot.kind); scrollTo(0, 0); }}>编辑</button>
            <button className="quiet" disabled={busy} onClick={() => void run(async () => setVersions({
              botId: bot.id, items: await request("/api/bots?id=" + bot.id),
            }))}>版本记录</button>
            <button className="quiet" disabled={busy || !bot.enabled || (bot.kind === "system" && !bot.published)}
              onClick={() => void run(() => open(bot.id))}>开始私聊</button>
          </div>
        </li>)}
      </ul>
      {!settings.bots.length && <p className="muted">创建一个 Bot 后，就能发起私聊或把它加入你管理的频道。</p>}
      {feedback && <p className={feedback.error ? "error" : undefined} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      <form className="settings-form" key={editing?.id ?? "new"} onSubmit={event => {
        event.preventDefault();
        const element = event.currentTarget;
        const data = new FormData(element);
        void run(async () => {
          await post("/api/bots", {
            id: editing?.id, name: data.get("name"), kind, description: data.get("description"), soul: data.get("soul"),
            modelId: data.get("modelId") || null, published: data.has("published"), enabled: data.has("enabled"),
            skills: data.getAll("skill"), tools: data.getAll("tool"), mcpIds: data.getAll("mcp"),
          });
          element.reset();
          setEditing(undefined);
          setKind("private");
          await reload();
          setFeedback({ text: "Bot 版本已保存。" });
        });
      }}>
        <h3>{editing ? "编辑 " + editing.name : "创建 Bot"}</h3>
        <div className="settings-grid">
          <label>Bot 名称<input name="name" maxLength={80} defaultValue={editing?.name} required /></label>
          <label>模型<select name="modelId" required={!settings.demo} defaultValue={editing?.current.modelId ?? ""}>
            <option value="">{settings.demo ? "确定性演示模型" : "选择已启用的模型"}</option>
            {settings.models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.provider}</option>)}
          </select></label>
          {admin && <label>类型<select disabled={Boolean(editing)} value={kind} onChange={event => setKind(event.target.value === "system" ? "system" : "private")}>
            <option value="private">私有 Bot</option><option value="system">系统 Bot</option>
          </select></label>}
        </div>
        <label>说明<textarea name="description" rows={3} defaultValue={editing?.current.description} required placeholder="告诉 Bot 要做什么，应该遵循哪些规则" /></label>
        <label>Soul<textarea name="soul" rows={2} defaultValue={editing?.current.soul} placeholder="描述你希望的语气和表达方式" /></label>
        <div className="row-actions">
          <label className="check"><input type="checkbox" name="enabled" defaultChecked={editing?.enabled ?? true} />启用</label>
          {kind === "system" && <label className="check"><input type="checkbox" name="published" defaultChecked={editing?.published} />发布到系统 Bot 目录</label>}
        </div>
        {!!settings.skills.length && <fieldset><legend>Skill</legend>{settings.skills.map(skill =>
          <label className="check" key={skill.id}><input name="skill" value={skill.id} type="checkbox" defaultChecked={editing?.skills.includes(skill.id)} />{skill.name} · v{skill.version}</label>)}</fieldset>}
        {!!settings.tools.length && <fieldset><legend>工具</legend>{settings.tools.map(tool =>
          <label className="check" key={tool.id}><input name="tool" value={tool.id} type="checkbox" defaultChecked={editing?.tools.includes(tool.id)} />{tool.name}</label>)}</fieldset>}
        {settings.mcp.some(row => row.enabled && row.scope === kind) &&
          <fieldset><legend>MCP 连接</legend>{settings.mcp.filter(row => row.enabled && row.scope === kind).map(row =>
            <label className="check" key={row.id}><input name="mcp" value={row.id} type="checkbox" defaultChecked={editing?.mcpIds.includes(row.id)} />{row.name}</label>)}</fieldset>}
        <div className="row-actions">
          <button className="primary" disabled={busy}>{busy ? "处理中…" : editing ? "保存 Bot 版本" : "创建 Bot"}</button>
          {editing && <button className="quiet" type="button" onClick={() => { setEditing(undefined); setKind("private"); }}>取消编辑</button>}
        </div>
      </form>
      <ConnectionsPanel scope="private" onSaved={reload} />
    </section>
    <section className="settings-section">
      <div className="settings-heading"><h2>系统 Bot</h2><p className="muted">已发布并可用的 Bot。</p></div>
      {settings.system.length ? <ul className="settings-list">{settings.system.map(bot =>
        <li key={bot.id}><div><strong>{bot.name}</strong><p className="muted">{bot.description}</p></div>
          <button className="quiet" disabled={busy} onClick={() => void run(() => open(bot.id))}>开始私聊</button></li>)}</ul>
        : <p className="muted">当前没有已发布的系统 Bot。</p>}
    </section>
  </div>;
}
