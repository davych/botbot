"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AuiConfig, AuiProvider, useAui } from "@assistant-ui/react";
import { McpManagerPrimitive, McpServerPrimitive, type MCPManagerMethods, type MCPServerMethods, type MCPServerState } from "@assistant-ui/react-mcp";
import { useClientLookup } from "@assistant-ui/store";
import { resource, withKey } from "@assistant-ui/tap";
import { PlugIcon, PlusIcon, RefreshCwIcon, ServerIcon, UnplugIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { message, post, request } from "./api";
import { mcpPresets } from "@/shared/contracts/mcp";
import { ConfirmDialog } from "./confirm-dialog";

export type Connection = {
  id: string; name: string; scope: "private" | "system" | "channel"; url: string; enabled: boolean;
  kind: "none" | "bearer" | "api-key"; version: number; tools: { name: string; readOnly: boolean }[];
};

// Use the official primitives against the server-owned catalog. Remote HTTP, credentials and
// scope authorization remain in /api/mcp and its worker, outside the browser MCP manager.
type ConnectionProgress = { state: "connecting" | "error"; error?: string };
const ServerView = resource(({ row, progress }: { row: Connection; progress?: ConnectionProgress }): MCPServerMethods => {
  const state: MCPServerState = {
    id: row.id, kind: "custom", name: row.name, url: row.url, connectionState: progress?.state ?? (row.enabled ? "connected" : "disconnected"),
    lastError: progress?.error ? new Error(progress.error) : null, tools: row.tools.map(tool => ({ name: tool.name, inputSchema: undefined })),
    pendingElicitations: [], authorizationUrl: null,
  };
  return { getState: () => state, connect: unavailable, disconnect: unavailable, remove: unavailable, callTool: unavailable,
    listResources: unavailable, readResource: unavailable, completeAuth: unavailable, answerElicitation: () => undefined };
});

async function unavailable(): Promise<never> { throw new Error("请使用 BotBot 的服务器授权操作。"); }

function useServerCatalog({ rows, progress }: { rows?: Connection[]; progress: Record<string, ConnectionProgress> }): MCPManagerMethods {
  const { state: servers, get } = useClientLookup((rows ?? []).map(row => withKey(row.id, ServerView({ row, progress: progress[row.id] }))));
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
  const [editor, setEditor] = useState(false);
  const [preset, setPreset] = useState<(typeof mcpPresets)[number]>();
  const [kind, setKind] = useState<Connection["kind"]>("none");
  const [feedback, setFeedback] = useState<{ value: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, ConnectionProgress>>({});
  const [disconnect, setDisconnect] = useState<Connection>();
  const opener = useRef<HTMLButtonElement>(null);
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
  async function manage(row: Connection, action: "probe" | "disconnect") {
    setBusy(true);
    setProgress(current => ({ ...current, [row.id]: { state: "connecting" } }));
    setFeedback(undefined);
    try {
      await post("/api/mcp", { id: row.id, action });
      await refresh();
      await onSaved?.();
      setProgress(current => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      setFeedback({ value: action === "probe" ? "连接成功，工具列表已更新。" : "连接已断开。" });
    } catch (error) {
      setProgress(current => ({ ...current, [row.id]: { state: "error", error: message(error) } }));
      if (action === "disconnect") throw error;
    }
    finally { setBusy(false); }
  }
  function openEditor(trigger: HTMLButtonElement, row?: Connection, connector?: (typeof mcpPresets)[number]) {
    opener.current = trigger;
    setFeedback(undefined);
    setEdit(row);
    setPreset(connector);
    setKind(row?.kind ?? (connector ? "bearer" : "none"));
    setEditor(true);
  }
  const title = scope === "channel" ? "频道 MCP 授权" : scope === "system" ? "系统 MCP" : "自定义 MCP";
  return <Dialog>
    <DialogTrigger asChild><Button type="button" variant="outline" size="sm" className="max-md:min-h-11"><PlugIcon />{title}</Button></DialogTrigger>
    <DialogContent className="max-w-xl">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription>添加 HTTPS 连接。执行远程写操作前需要批准。</DialogDescription>
      </DialogHeader>
      <div className="grid min-w-0 gap-4">
    <section className="grid gap-2" aria-label="常用连接器">
      <h3 className="text-sm font-semibold">常用连接器</h3>
      <div className="flex flex-wrap gap-2">
        {mcpPresets.map(item => {
          const existing = rows?.find(row => row.url === item.url);
          return <Button key={item.id} type="button" variant={preset?.id === item.id ? "secondary" : "outline"}
            disabled={busy || !rows} onClick={event => openEditor(event.currentTarget, existing, item)}>
            {item.name}{existing?.enabled ? " · 已连接" : ""}
          </Button>;
        })}
      </div>
      <Button type="button" variant="outline" className="justify-self-start" disabled={!rows || busy}
        onClick={event => openEditor(event.currentTarget)}><PlusIcon />添加自定义 MCP</Button>
    </section>
    {!editor && feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "error" : undefined}>{feedback.value}</p>}
    <AuiProvider extends={aui} config={AuiConfig({ mcp: ServerCatalog({ rows, progress }) })}>
      <McpManagerPrimitive.Root className="grid gap-2 text-sm" aria-label="MCP 连接">
        {rows?.length === 0 && <p className="text-muted-foreground">还没有 MCP 连接。</p>}
        <McpManagerPrimitive.CustomServers>{({ server }) => {
          const row = rows?.find(row => row.id === server.id);
          if (!row) return null;
          return <McpServerPrimitive.Root className="grid gap-2 rounded-lg border p-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <McpServerPrimitive.Name className="min-w-0 font-medium wrap-anywhere" />
              <Badge variant={progress[row.id]?.state === "error" ? "destructive" : "secondary"}>
                {progress[row.id]?.state === "connecting" ? "连接处理中" : progress[row.id]?.state === "error" ? "连接失败"
                  : row.enabled ? "已连接" : "已断开"}
              </Badge>
              <Button variant="outline" size="sm" className="ml-auto max-md:min-h-11" disabled={busy}
                onClick={event => openEditor(event.currentTarget, row, mcpPresets.find(item => item.url === row.url))}>编辑连接</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void manage(row, "probe")}>
                <RefreshCwIcon />{progress[row.id]?.state === "error" ? "重试连接" : row.enabled ? "重新检测" : "重新连接"}
              </Button>
              {row.enabled && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={event => {
                opener.current = event.currentTarget;
                setDisconnect(row);
              }}>
                <UnplugIcon />断开连接
              </Button>}
            </div>
            {progress[row.id]?.error && <p className="error" role="alert">{progress[row.id].error}</p>}
            {row.tools.length > 0 && <details className="text-xs text-muted-foreground">
              <summary className="min-h-8 cursor-pointer content-center">工具 · {row.tools.length}</summary>
              <ul className="grid gap-1" aria-label="已发现的工具">
              <McpServerPrimitive.Tools>{tool => <li className="wrap-anywhere"><McpServerPrimitive.ToolName /> · {
                row.tools.find(entry => entry.name === tool.name)?.readOnly ? "只读" : "需审批"
              }</li>}</McpServerPrimitive.Tools>
              </ul>
            </details>}
          </McpServerPrimitive.Root>;
        }}</McpManagerPrimitive.CustomServers>
      </McpManagerPrimitive.Root>
    </AuiProvider>
    <Dialog open={editor} onOpenChange={open => { if (!open && !busy) setEditor(false); }}>
      <DialogContent showClose={!busy} onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus(); }}>
        <DialogHeader><DialogTitle>{edit ? "编辑连接" : preset ? "连接 " + preset.name : "添加自定义 MCP"}</DialogTitle>
          <DialogDescription>{preset?.url ?? "填写端点和所需的认证方式。"}</DialogDescription></DialogHeader>
        <form className="settings-form" key={edit?.id ?? preset?.id ?? "new"} onSubmit={event => {
      event.preventDefault();
      if (busy) return;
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
        await refresh();
        await onSaved?.();
        setEditor(false);
        setFeedback({ value: "已保存连接及发现的工具。" });
      });
    }}>
      <div className="settings-grid">
        <Label className="field">连接名称<Input autoFocus name="name" defaultValue={edit?.name ?? preset?.name} required /></Label>
        <Label className="field">MCP API 地址<Input type="url" name="url" defaultValue={edit?.url ?? preset?.url} readOnly={Boolean(preset)} required /></Label>
        <Label className="field">认证<NativeSelect value={kind} onChange={event => setKind(event.target.value as Connection["kind"])}>
          <option value="none">无</option><option value="bearer">Bearer</option><option value="api-key">API Key</option>
        </NativeSelect></Label>
        {kind === "api-key" && <Label className="field">请求头名称<Input name="headerName" placeholder="X-Api-Key" required={!edit} /></Label>}
        {kind !== "none" && <Label className="field">{preset?.credential ?? "凭据"}<Input name="token" type="password" autoComplete="new-password" required={!edit || edit.kind !== kind} /></Label>}
      </div>
      <div className="row-actions">
        <Label className="check"><Checkbox name="enabled" defaultChecked={edit?.enabled ?? true} />启用</Label>
        <Label className="check"><Checkbox name="allowRead" defaultChecked={edit?.tools.some(tool => tool.readOnly)} />信任远程只读声明</Label>
      </div>
      {feedback?.error && <p role="alert" className="error">{feedback.value}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setEditor(false)}>取消</Button>
        <Button variant="default" disabled={busy || !rows}>{busy ? "正在发现…" : "保存并发现"}</Button>
      </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={Boolean(disconnect)} title="断开 MCP 连接" description={`断开「${disconnect?.name ?? ""}」后，已绑定它的 Bot 将无法继续调用这些工具。`}
      confirm="断开连接" onClose={() => setDisconnect(undefined)} onConfirm={async () => {
        if (disconnect) await manage(disconnect, "disconnect");
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        if (opener.current?.isConnected) opener.current.focus();
      }} />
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
    </DialogContent>
  </Dialog>;
}
