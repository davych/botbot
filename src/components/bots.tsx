"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useRef, useState } from "react";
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

export function BotPanel({ settings, admin, reload, open, focusForm }: {
  settings: BotSettings; admin: boolean; reload: () => Promise<void>; open: (botId: string) => Promise<void>; focusForm?: boolean;
}) {
  const [editing, setEditing] = useState<OwnBot>();
  const [kind, setKind] = useState<"private" | "system">("private");
  const [versions, setVersions] = useState<{ botId: string; items: OwnBot["current"][] }>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusForm || editing) name.current?.focus(); }, [focusForm, editing]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try { await action(); }
    catch (error) { setFeedback({ text: message(error), error: true }); }
    finally { setBusy(false); }
  }

  return <div className="settings">
    <nav className="flex gap-1" aria-label="Bot 分区">
      <Button asChild variant="ghost" size="sm"><a href="#bot-form">创建 Bot</a></Button>
      <Button asChild variant="ghost" size="sm"><a href="#system-bots">系统 Bot</a></Button>
    </nav>
    <section className="settings-section" aria-label="可管理的 Bot">
      <ul className="settings-list">
        {settings.bots.map(bot => <li key={bot.id}>
          <div><strong>{bot.name}</strong><p className="muted">第 {bot.current.version} 版 · {bot.kind === "system" ? "系统 Bot" : "私有 Bot"} · {bot.enabled ? "已启用" : "已停用"}</p>
            {versions?.botId === bot.id && <ul className="versions">{versions.items.map(item => <li key={item.version}>第 {item.version} 版 · {item.description.slice(0, 80)}</li>)}</ul>}
          </div>
          <div className="row-actions">
            <Button variant="outline" disabled={busy} onClick={() => { setEditing(bot); setKind(bot.kind); }}>编辑</Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(async () => setVersions({
              botId: bot.id, items: await request("/api/bots?id=" + bot.id),
            }))}>版本记录</Button>
            <Button variant="outline" disabled={busy || !bot.enabled || (bot.kind === "system" && !bot.published)}
              onClick={() => void run(() => open(bot.id))}>开始私聊</Button>
          </div>
        </li>)}
      </ul>
      {!settings.bots.length && <p className="muted">创建一个 Bot 后，就能发起私聊或把它加入你管理的频道。</p>}
      {feedback && <p className={feedback.error ? "error" : undefined} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      <form className="settings-form" id="bot-form" key={editing?.id ?? "new"} onSubmit={event => {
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
          <Label className="field">Bot 名称<Input ref={name} data-creation-input name="name" maxLength={80} defaultValue={editing?.name} required /></Label>
          <Label className="field">模型<NativeSelect name="modelId" required={!settings.demo} defaultValue={editing?.current.modelId ?? ""}>
            <option value="">{settings.demo ? "确定性演示模型" : "选择已启用的模型"}</option>
            {settings.models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.provider}</option>)}
          </NativeSelect></Label>
          {admin && <Label className="field">类型<NativeSelect disabled={Boolean(editing)} value={kind} onChange={event => setKind(event.target.value === "system" ? "system" : "private")}>
            <option value="private">私有 Bot</option><option value="system">系统 Bot</option>
          </NativeSelect></Label>}
        </div>
        <Label className="field">说明<Textarea name="description" rows={3} defaultValue={editing?.current.description} required placeholder="告诉 Bot 要做什么，应该遵循哪些规则" /></Label>
        <Label className="field">Soul<Textarea name="soul" rows={2} defaultValue={editing?.current.soul} placeholder="描述你希望的语气和表达方式" /></Label>
        <div className="row-actions">
          <Label className="check"><Checkbox name="enabled" defaultChecked={editing?.enabled ?? true} />启用</Label>
          {kind === "system" && <Label className="check"><Checkbox name="published" defaultChecked={editing?.published} />发布到系统 Bot 目录</Label>}
        </div>
        {!!settings.skills.length && <fieldset className="check-group"><legend>Skill</legend>{settings.skills.map(skill =>
          <Label className="check" key={skill.id}><Checkbox name="skill" value={skill.id} defaultChecked={editing?.skills.includes(skill.id)} />{skill.name} · v{skill.version}</Label>)}</fieldset>}
        {!!settings.tools.length && <fieldset className="check-group"><legend>工具</legend>{settings.tools.map(tool =>
          <Label className="check" key={tool.id}><Checkbox name="tool" value={tool.id} defaultChecked={editing?.tools.includes(tool.id)} />{tool.name}</Label>)}</fieldset>}
        {settings.mcp.some(row => row.enabled && row.scope === kind) &&
          <fieldset className="check-group"><legend>MCP 连接</legend>{settings.mcp.filter(row => row.enabled && row.scope === kind).map(row =>
            <Label className="check" key={row.id}><Checkbox name="mcp" value={row.id} defaultChecked={editing?.mcpIds.includes(row.id)} />{row.name}</Label>)}</fieldset>}
        <div className="row-actions">
          <Button variant="default" disabled={busy}>{busy ? "处理中…" : editing ? "保存 Bot 版本" : "创建 Bot"}</Button>
          {editing && <Button variant="outline" type="button" onClick={() => { setEditing(undefined); setKind("private"); }}>取消编辑</Button>}
        </div>
      </form>
      <ConnectionsPanel scope="private" onSaved={reload} />
    </section>
    <section id="system-bots" className="settings-section">
      <div className="settings-heading"><h2>系统 Bot</h2><p className="muted">已发布并可用的 Bot。</p></div>
      {settings.system.length ? <ul className="settings-list">{settings.system.map(bot =>
        <li key={bot.id}><div><strong>{bot.name}</strong><p className="muted">{bot.description}</p></div>
          <Button variant="outline" disabled={busy} onClick={() => void run(() => open(bot.id))}>开始私聊</Button></li>)}</ul>
        : <p className="muted">当前没有已发布的系统 Bot。</p>}
    </section>
  </div>;
}
