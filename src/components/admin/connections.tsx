"use client";

import { useRef, useState } from "react";
import { ActivityIcon, PencilIcon, PlugIcon, PlusIcon, UnplugIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { mcpPresets, remoteToolInput, type McpAuth } from "@/shared/contracts/mcp";
import { ConfirmDialog } from "../confirm-dialog";
import { post, request } from "../api";
import { AddResourceButton, AdminEmpty, AdminList, AdminLoading, AdminModule, AdminNotice, AdminRow, AdminSheet,
  AdminSheetActions, AdminSheetBody, AdminStatus, FieldHint, adminCheck, adminField, adminFields, useAdminAction, useAdminData,
  type AdminModuleProps } from "./ui";

type Connection = {
  id: string; scope: string; name: string; url: string; enabled: boolean; kind: McpAuth["kind"]; version: number;
  tools: { name: string; description?: string; readOnly: boolean }[];
};
type View = { kind: "new" } | { kind: "details" | "edit"; id: string };
type Action = ReturnType<typeof useAdminAction>;
type Discovery = Pick<Connection, "id" | "tools" | "version">;
const endpoint = "/api/mcp";
const authLabels = { none: "无需认证", bearer: "Bearer Token", "api-key": "API Key 请求头" };
const readConnections = async (signal: AbortSignal) => (await request<Connection[]>(endpoint, { signal })).filter(row => row.scope === "system");

export function AdminConnections(module: AdminModuleProps) {
  const { data, error, loading, reload } = useAdminData(readConnections);
  const action = useAdminAction();
  const [view, setView] = useState<View>();
  const [disconnect, setDisconnect] = useState(false);
  const [disconnectNotice, setDisconnectNotice] = useState<string>();
  const [toolPreview, setToolPreview] = useState<string>();
  const [toolFeedback, setToolFeedback] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const detectButton = useRef<HTMLButtonElement>(null);
  const row = view && "id" in view ? data?.find(item => item.id === view.id) : undefined;
  const readOnlyTools = row?.enabled ? row.tools.filter(tool => tool.readOnly) : [];

  function navigate(next?: View) {
    action.clear();
    setDisconnectNotice(undefined);
    setToolPreview(undefined);
    setToolFeedback(false);
    setView(next);
  }
  function open(button: HTMLButtonElement, next: View) { opener.current = button; navigate(next); }

  return <AdminModule {...module} action={<AddResourceButton disabled={!data || Boolean(action.busy)} onOpen={button => open(button, { kind: "new" })}>
    <PlusIcon />添加连接
  </AddResourceButton>}>
    <AdminLoading loading={loading && !data} error={error} retry={reload} />
    {!view && <AdminNotice feedback={action.feedback} />}
    {data && (data.length ? <AdminList label="系统 MCP 连接" detailLabel="认证与工具">
      {data.map(row => <AdminRow key={row.id} icon={PlugIcon} name={row.name} summary={row.url}
        detail={<><span>{authLabels[row.kind]}</span><span className="tabular-nums">{row.tools.length} 个已发现工具</span></>}
        status={<AdminStatus active={row.enabled}>{row.enabled ? "已启用" : "已停用"}</AdminStatus>}
        onOpen={button => open(button, { kind: "details", id: row.id })} />)}
    </AdminList> : <AdminEmpty icon={PlugIcon} title="暂无系统 MCP" description="添加自定义端点，或使用 GitHub、Linear 的连接预设。" />)}
    <AdminSheet open={Boolean(view)} view={view?.kind} title={view?.kind === "details" ? row?.name ?? "" : row ? "编辑连接" : "添加系统 MCP"}
      description={row ? `系统 MCP · v${row.version}` : "配置系统 Bot 可用的 MCP 服务端点。"}
      opener={opener} onClose={() => navigate()} busy={Boolean(action.busy)}>
      {view?.kind === "details" && row && <>
        <AdminSheetBody>
          <AdminLoading loading={false} error={error} retry={reload} />
          <section className="grid gap-3" aria-label="连接配置">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">连接配置</h3>
              <AdminStatus active={row.enabled}>{row.enabled ? "已启用" : "已停用"}</AdminStatus>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-4 text-sm">
              <div className="col-span-2 min-w-0">
                <dt className="text-xs text-muted-foreground">MCP API 地址</dt><dd className="mt-1 font-mono text-xs wrap-anywhere">{row.url}</dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">传输类型</dt><dd className="mt-1">Streamable HTTP</dd></div>
              <div><dt className="text-xs text-muted-foreground">认证</dt><dd className="mt-1">{authLabels[row.kind]}</dd>
                {row.kind !== "none" && <dd className="mt-0.5 text-xs text-muted-foreground">凭据已配置</dd>}</div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button ref={detectButton} type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => {
                setDisconnectNotice(undefined);
                setToolFeedback(false);
                setToolPreview(undefined);
                void action.run("probe", async () => {
                  const result = await post<Discovery>(endpoint, { action: "probe", id: row.id });
                  await reload();
                  return `连接检测通过，发现 ${result.tools.length} 个工具。`;
                });
              }}><ActivityIcon />{action.busy === "probe" ? "正在检测…" : row.enabled ? "重新检测" : "启用并检测"}</Button>
              {row.enabled && <Button type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => {
                action.clear();
                setDisconnectNotice(undefined);
                setDisconnect(true);
              }}><UnplugIcon />断开连接</Button>}
            </div>
            {!toolFeedback && <AdminNotice feedback={action.feedback} />}
            {disconnectNotice && <AdminNotice feedback={{ text: disconnectNotice }} />}
          </section>
          <section className="grid gap-3" aria-label="已发现的工具">
            <h3 className="text-sm font-semibold">已发现的工具 <span className="ml-1 font-normal text-muted-foreground tabular-nums">{row.tools.length}</span></h3>
            {!row.enabled && row.tools.length > 0 && <FieldHint>连接已停用，以下为已保存的工具，Bot 暂时无法调用。</FieldHint>}
            {row.tools.length ? <ul aria-label="已发现的工具" className="divide-y rounded-xl border bg-card">
              {row.tools.map(tool => <li key={tool.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 p-3">
                <code className="text-xs leading-6 wrap-anywhere">{tool.name}</code>
                <Badge variant={tool.readOnly ? "secondary" : "outline"}>{tool.readOnly ? "只读" : "需审批"}</Badge>
                {tool.description && tool.description !== tool.name && <p className="col-span-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere">{tool.description}</p>}
              </li>)}
            </ul> : <p className="text-sm text-muted-foreground">当前没有已发现的工具。</p>}
          </section>
          {readOnlyTools.length > 0 && <form key={row.version} aria-label="测试只读调用" className="grid gap-3 border-t pt-4" onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setToolFeedback(true);
            setToolPreview(undefined);
            setDisconnectNotice(undefined);
            void action.run("tool-test", async () => {
              const name = fields.get("tool");
              let input: unknown;
              try { input = JSON.parse(String(fields.get("input"))); }
              catch { throw new Error("请输入有效的 JSON 对象作为工具参数。"); }
              const parsed = remoteToolInput.safeParse({ name, input });
              if (!parsed.success) throw new Error("请输入有效的 JSON 对象作为工具参数。");
              const reply = await post<{ preview: string }>(endpoint, { action: "test", id: row.id, tool: parsed.data });
              setToolPreview(reply.preview || undefined);
              return "只读工具已调用。";
            });
          }}>
            <h3 className="text-sm font-semibold">只读调用测试</h3>
            <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-3">
              <Label className={adminField}>只读工具<NativeSelect name="tool">{readOnlyTools.map(tool => <option key={tool.name} value={tool.name}>{tool.name}</option>)}</NativeSelect></Label>
              <Label className={adminField}>JSON 参数<Textarea name="input" rows={3} defaultValue="{}" className="font-mono text-xs" required /></Label>
              <Button type="submit" variant="outline" className="min-h-10 justify-self-start" disabled={Boolean(action.busy)}>
                {action.busy === "tool-test" ? "正在调用…" : "测试只读调用"}
              </Button>
            </fieldset>
            {toolFeedback && <AdminNotice feedback={action.feedback} />}
            {toolPreview && <pre aria-label="工具返回结果" tabIndex={0} className="max-h-48 min-w-0 overflow-auto rounded-md border bg-muted/50 p-3 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{toolPreview}</pre>}
          </form>}
        </AdminSheetBody>
        <AdminSheetActions>
          <Button type="button" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => navigate({ kind: "edit", id: row.id })}><PencilIcon />编辑连接</Button>
        </AdminSheetActions>
        <ConfirmDialog open={disconnect} title="断开 MCP 连接" confirm="断开连接"
          description={`断开「${row.name}」后，已绑定它的 Bot 将无法继续调用这些工具。`}
          onClose={() => setDisconnect(false)} onConfirm={async () => {
            await post(endpoint, { id: row.id, action: "disconnect" });
            await reload();
            setToolFeedback(false);
            setToolPreview(undefined);
            setDisconnectNotice("连接已断开。");
          }} onCloseAutoFocus={event => { event.preventDefault(); detectButton.current?.focus(); }} />
      </>}
      {(view?.kind === "new" || view?.kind === "edit") && <ConnectionEditor row={row} rows={data ?? []} action={action}
        onCancel={() => navigate(row && { kind: "details", id: row.id })}
        onSaved={async () => { await reload(); setView(row && { kind: "details", id: row.id }); }} />}
    </AdminSheet>
  </AdminModule>;
}

function ConnectionEditor({ row, rows, action, onCancel, onSaved }: {
  row?: Connection; rows: Connection[]; action: Action; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const [source, setSource] = useState("custom");
  const [kind, setKind] = useState<McpAuth["kind"]>(row?.kind ?? "none");
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const preset = mcpPresets.find(item => row ? item.url === row.url : item.id === source);
  const savedAuth = row?.kind === kind;
  return <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void action.run("save", async () => {
      const token = String(data.get("token") ?? "");
      const headerName = String(data.get("headerName") ?? "").trim();
      let auth: McpAuth | undefined;
      if (kind === "none") auth = { kind };
      if (kind === "bearer" && token) auth = { kind, token };
      if (kind === "api-key" && (headerName || token)) {
        if (!token || !/^x-[a-z0-9-]{1,58}$/i.test(headerName)) throw new Error("请填写以 X- 开头的请求头名称和对应的 API Key。");
        auth = { kind, name: headerName, token };
      }
      const saved = await post<Discovery>(endpoint, { id: row?.id, scope: "system", name: data.get("name"), url: data.get("url"),
        auth, enabled, allowRead: data.has("allowRead") });
      await onSaved();
      return enabled ? `连接已保存，发现 ${saved.tools.length} 个工具。` : "已保存为停用连接。";
    });
  }}>
    <AdminSheetBody>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-4">
        {!row && <Label className={adminField}>连接来源<NativeSelect value={source} onChange={event => {
          setSource(event.target.value);
          setKind(event.target.value === "custom" ? "none" : "bearer");
          action.clear();
        }}>
          <option value="custom">自定义</option>
          {mcpPresets.map(item => {
            const configured = rows.some(row => row.url === item.url);
            return <option key={item.id} value={item.id} disabled={configured}>{item.name}{configured ? "（已配置）" : ""}</option>;
          })}
        </NativeSelect></Label>}
        <div key={source} className="grid min-w-0 gap-4">
          <Label className={adminField}>连接名称<Input name="name" data-admin-focus defaultValue={row?.name ?? preset?.name} maxLength={80} required /></Label>
          <div className={adminField}>
            <Label htmlFor="mcp-endpoint">MCP API 地址</Label>
            <Input id="mcp-endpoint" type="url" name="url" defaultValue={row?.url ?? preset?.url} readOnly={Boolean(preset)} required
              placeholder="https://example.com/mcp" aria-describedby="mcp-endpoint-hint" />
            <FieldHint id="mcp-endpoint-hint">使用 Streamable HTTP 和部署允许的 HTTPS 地址。</FieldHint>
          </div>
          <div className={adminFields}>
            <Label className={adminField}>认证<NativeSelect value={kind} onChange={event => setKind(event.target.value as McpAuth["kind"])}>
              {Object.entries(authLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect></Label>
            {kind === "api-key" && <Label className={adminField}>请求头名称<Input name="headerName" placeholder="X-Api-Key" maxLength={60} required={!savedAuth} /></Label>}
          </div>
          {kind !== "none" && <div className={adminField} key={kind}>
            <Label htmlFor="mcp-token">{preset && kind === "bearer" ? preset.credential : kind === "api-key" ? "API Key" : "Bearer Token"}</Label>
            <Input id="mcp-token" name="token" type="password" autoComplete="new-password" maxLength={2000} required={!savedAuth}
              placeholder={savedAuth ? "已配置" : undefined} aria-describedby={savedAuth ? "mcp-token-hint" : undefined} />
            {savedAuth && <FieldHint id="mcp-token-hint">留空保留已保存的凭据。更换地址时请重新填写{kind === "api-key" ? "请求头名称和 API Key" : "令牌"}。</FieldHint>}
          </div>}
        </div>
      </fieldset>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-2 border-t pt-3">
        <legend className="pr-2 text-sm font-semibold">启用与工具权限</legend>
        <Label className={adminCheck}><Checkbox name="enabled" checked={enabled} onCheckedChange={checked => setEnabled(checked === true)} />启用连接</Label>
        <Label className={adminCheck}><Checkbox name="allowRead" disabled={!enabled} defaultChecked={row?.tools.some(tool => tool.readOnly)}
          aria-describedby="mcp-read-hint" />信任远程只读声明</Label>
        <FieldHint id="mcp-read-hint">{enabled ? "信任后，标记为只读的工具可直接调用。其他工具执行前需要批准。" : "启用连接后可调整只读规则。"}</FieldHint>
      </fieldset>
    </AdminSheetBody>
    <AdminSheetActions feedback={action.feedback}>
      <Button variant="outline" type="button" className="min-h-10" disabled={Boolean(action.busy)} onClick={onCancel}>取消</Button>
      <Button type="submit" className="min-h-10" disabled={Boolean(action.busy)}>
        {action.busy ? enabled ? "正在发现…" : "保存中…" : enabled ? "保存并发现" : "保存连接"}
      </Button>
    </AdminSheetActions>
  </form>;
}
