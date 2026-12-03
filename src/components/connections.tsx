"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { AuiConfig, AuiProvider, useAui } from "@assistant-ui/react";
import { McpManagerPrimitive, McpServerPrimitive, type MCPManagerMethods, type MCPServerMethods, type MCPServerState } from "@assistant-ui/react-mcp";
import { useClientLookup } from "@assistant-ui/store";
import { resource, withKey } from "@assistant-ui/tap";
import { PlugIcon, ServerIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { message, post, request } from "./api";

export type Connection = {
  id: string; name: string; scope: "private" | "system" | "channel"; url: string; enabled: boolean;
  kind: "none" | "bearer" | "api-key"; version: number; tools: { name: string; readOnly: boolean }[];
};

// Use the official primitives against the server-owned catalog. Remote HTTP, credentials and
// scope authorization remain in /api/mcp and its worker, outside the browser MCP manager.
const ServerView = resource(({ row }: { row: Connection }): MCPServerMethods => {
  const state: MCPServerState = {
    id: row.id, kind: "custom", name: row.name, url: row.url, connectionState: row.enabled ? "connected" : "disconnected",
    lastError: null, tools: row.tools.map(tool => ({ name: tool.name, inputSchema: undefined })),
    pendingElicitations: [], authorizationUrl: null,
  };
  return { getState: () => state, connect: unavailable, disconnect: unavailable, remove: unavailable, callTool: unavailable,
    listResources: unavailable, readResource: unavailable, completeAuth: unavailable, answerElicitation: () => undefined };
});

async function unavailable(): Promise<never> { throw new Error("请使用 BotBot 的服务器授权操作。"); }

function useServerCatalog({ rows }: { rows?: Connection[] }): MCPManagerMethods {
  const { state: servers, get } = useClientLookup((rows ?? []).map(row => withKey(row.id, ServerView({ row }))));
  const server: MCPManagerMethods["server"] = query => {
    if ("id" in query) return get({ key: query.id });
    if (query.kind === "custom") return get({ index: query.index });
    throw new Error("找不到此 MCP 连接。");
  };
  return { getState: () => ({ servers, connectors: [], customServers: servers, isHydrated: !!rows }), server,
    connector: ({ index }) => server({ kind: "connector", index }), customServer: ({ index }) => server({ kind: "custom", index }),
    addCustomServer: unavailable, removeServer: unavailable };
}
const ServerCatalog = resource(useServerCatalog);

export function ConnectionsPanel({ scope, channelId, onSaved }: {
  scope: Connection["scope"]; channelId?: string; onSaved?: () => Promise<void>;
}) {
  const [rows, setRows] = useState<Connection[]>();
  const [edit, setEdit] = useState<Connection>();
  const [kind, setKind] = useState<Connection["kind"]>("none");
  const [feedback, setFeedback] = useState<{ value: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const aui = useAui();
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
  const title = scope === "channel" ? "频道 MCP 授权" : scope === "system" ? "系统 MCP" : "私有 MCP";
  return <Sheet>
    <SheetTrigger asChild><Button type="button" variant="outline" size="sm" className="max-md:min-h-11"><PlugIcon />{title}</Button></SheetTrigger>
    <SheetContent className="w-full gap-0 sm:max-w-xl">
      <SheetHeader><SheetTitle>{title}</SheetTitle>
        <SheetDescription>添加获准的 HTTPS 连接并发现工具。远程写操作需要任务发起者批准。</SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 gap-4 overflow-y-auto px-4 pb-5">
    {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "error" : undefined}>{feedback.value}</p>}
    <AuiProvider extends={aui} config={AuiConfig({ mcp: ServerCatalog({ rows }) })}>
      <McpManagerPrimitive.Root className="grid gap-2 text-sm" aria-label="MCP 连接">
        {rows?.length === 0 && <p className="text-muted-foreground">还没有 MCP 连接。</p>}
        <McpManagerPrimitive.CustomServers>{({ server }) => {
          const row = rows?.find(row => row.id === server.id);
          if (!row) return null;
          return <McpServerPrimitive.Root className="grid gap-2 rounded-lg border p-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <McpServerPrimitive.Name className="min-w-0 font-medium wrap-anywhere" />
              <Badge variant="secondary">{row.enabled ? "启用" : "停用"}</Badge>
              <span className="text-xs text-muted-foreground">v{row.version}</span>
              <Button variant="outline" size="sm" className="ml-auto max-md:min-h-11"
                onClick={() => { setEdit(row); setKind(row.kind); }}>编辑连接</Button>
            </div>
            {row.tools.length > 0 && <ul className="grid gap-1 text-xs text-muted-foreground" aria-label="已发现的工具">
              <McpServerPrimitive.Tools>{tool => <li className="wrap-anywhere"><McpServerPrimitive.ToolName /> · {
                row.tools.find(entry => entry.name === tool.name)?.readOnly ? "只读" : "需审批"
              }</li>}</McpServerPrimitive.Tools>
            </ul>}
          </McpServerPrimitive.Root>;
        }}</McpManagerPrimitive.CustomServers>
      </McpManagerPrimitive.Root>
    </AuiProvider>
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
      </div>
    </SheetContent>
  </Sheet>;
}
