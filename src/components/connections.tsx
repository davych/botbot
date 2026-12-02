"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { useCallback, useEffect, useState } from "react";
import { message, post, request } from "./api";

export type Connection = {
  id: string; name: string; scope: "private" | "system" | "channel"; url: string; enabled: boolean;
  kind: "none" | "bearer" | "api-key"; version: number; tools: { name: string; readOnly: boolean }[];
};

export function ConnectionsPanel({ scope, channelId, onSaved }: {
  scope: Connection["scope"]; channelId?: string; onSaved?: () => Promise<void>;
}) {
  const [rows, setRows] = useState<Connection[]>();
  const [edit, setEdit] = useState<Connection>();
  const [kind, setKind] = useState<Connection["kind"]>("none");
  const [feedback, setFeedback] = useState<{ value: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const url = "/api/mcp" + (channelId ? "?channel=" + channelId : "");
  const refresh = useCallback(async () => {
    const rows = await request<Connection[]>(url);
    setRows(rows.filter(row => row.scope === scope));
  }, [url, scope]);
  useEffect(() => { void Promise.resolve().then(refresh).catch(error => setFeedback({ value: message(error), error: true })); }, [refresh]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try { await action(); } catch (error) { setFeedback({ value: message(error), error: true }); } finally { setBusy(false); }
  }
  return <details className="disclosure">
    <summary>{scope === "channel" ? "频道 MCP 授权" : scope === "system" ? "系统 MCP" : "私有 MCP"}</summary>
    <p className="muted">连接使用服务器允许的 HTTPS 地址。写操作需要任务发起者批准。</p>
    {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "error" : undefined}>{feedback.value}</p>}
    <ul className="settings-list">{rows?.map(row => <li key={row.id}>
      <div><strong>{row.name}</strong><p className="muted">v{row.version} · {row.enabled ? "启用" : "停用"} · {row.tools.length} 个工具</p>
        {row.tools.length > 0 && <ul>{row.tools.map(tool => <li key={tool.name}>{tool.name} · {tool.readOnly ? "只读" : "需审批"}</li>)}</ul>}
      </div>
      <Button variant="outline" onClick={() => { setEdit(row); setKind(row.kind); }}>编辑连接</Button>
    </li>)}</ul>
    <form className="settings-form" key={edit?.id ?? "new"} onSubmit={event => {
      event.preventDefault();
      const element = event.currentTarget;
      const data = new FormData(element);
      const token = data.get("token");
      const auth = kind === "none" ? { kind } : token ? { kind, token, name: data.get("headerName") } : undefined;
      void run(async () => {
        await post("/api/mcp", {
          id: edit?.id, channelId, scope, name: data.get("name"), url: data.get("url"), auth,
          enabled: data.has("enabled"), allowRead: data.has("allowRead"),
        });
        element.reset();
        setEdit(undefined);
        setKind("none");
        await refresh();
        await onSaved?.();
        setFeedback({ value: "已保存连接及发现的工具。" });
      });
    }}>
      <div className="settings-grid">
        <Label className="field">连接名称<Input name="name" defaultValue={edit?.name} required /></Label>
        <Label className="field">MCP API 地址<Input type="url" name="url" defaultValue={edit?.url} required /></Label>
        <Label className="field">认证<NativeSelect value={kind} onChange={event => setKind(event.target.value as Connection["kind"])}>
          <option value="none">无</option><option value="bearer">Bearer</option><option value="api-key">API Key</option>
        </NativeSelect></Label>
        {kind === "api-key" && <Label className="field">请求头名称<Input name="headerName" placeholder="X-Api-Key" required /></Label>}
        {kind !== "none" && <Label className="field">凭据<Input name="token" type="password" autoComplete="new-password" required={!edit} /></Label>}
      </div>
      <div className="row-actions">
        <Label className="check"><Checkbox name="enabled" defaultChecked={edit?.enabled ?? true} />启用</Label>
        <Label className="check"><Checkbox name="allowRead" defaultChecked={edit?.tools.some(tool => tool.readOnly)} />信任远程只读声明</Label>
      </div>
      <div className="row-actions"><Button variant="default" disabled={busy || !rows}>保存并发现</Button>
        {edit && <Button type="button" variant="outline" onClick={() => { setEdit(undefined); setKind("none"); }}>取消编辑</Button>}</div>
    </form>
    {rows?.some(row => row.enabled && row.tools.some(tool => tool.readOnly)) && <form className="inline-form" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const [id, name] = String(data.get("tool")).split("/");
      void run(async () => {
        const reply = await post<{ preview: string }>("/api/mcp", { action: "test", id, tool: { name, input: JSON.parse(String(data.get("input"))) } });
        setFeedback({ value: reply.preview || "只读工具已调用。" });
      });
    }}>
      <Label className="field">只读工具<NativeSelect name="tool">{rows.flatMap(row => row.enabled ? row.tools.filter(tool => tool.readOnly).map(tool =>
        <option key={row.id + tool.name} value={row.id + "/" + tool.name}>{row.name} · {tool.name}</option>) : [])}</NativeSelect></Label>
      <Label className="field">JSON 参数<Input name="input" defaultValue="{}" required /></Label><Button disabled={busy} variant="outline">测试只读调用</Button>
    </form>}
  </details>;
}
