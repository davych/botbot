"use client";

import { useRef, useState } from "react";
import { ActivityIcon, CpuIcon, PencilIcon, PlusIcon, ServerIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { deepSeekModelIds, providerEndpoints, type ModelChoice, type ProviderKind } from "@/shared/contracts/config";
import type { ModelCapabilities } from "@/server/db/schema";
import { post, request } from "../api";
import { AddResourceButton, AdminEmpty, AdminList, AdminLoading, AdminModule, AdminNotice, AdminRow, AdminSheet,
  AdminSheetActions, AdminSheetBody, AdminStatus, FieldHint, adminCheck, adminField, adminFields, useAdminAction, useAdminData,
  type AdminModuleProps } from "./ui";

type Provider = {
  id: string; name: string; kind: ProviderKind; enabled: boolean; endpoint: string;
  timeoutMs: number; concurrency: number; version: number;
};
type Model = ModelChoice & { modelId: string; enabled: boolean; capabilities: ModelCapabilities };
type View = { kind: "new-provider" } | { kind: "provider" | "edit-provider"; id: string } | { kind: "model"; id: string; modelId?: string };
type Action = ReturnType<typeof useAdminAction>;
const typeLabels = { openai: "OpenAI / 兼容接口", deepseek: "DeepSeek" };
const capabilityLabels = { text: "文本", stream: "流式", tools: "工具调用", structured: "结构化输出", image: "图片输入" } as const;
const capabilityFields = Object.entries(capabilityLabels) as [keyof typeof capabilityLabels, string][];

async function readProviders(signal: AbortSignal) {
  const [providers, models] = await Promise.all([
    request<Provider[]>("/api/admin/providers", { signal }), request<Model[]>("/api/admin/models", { signal }),
  ]);
  return { providers, models };
}

export function ProviderPanel(module: AdminModuleProps) {
  const { data, error, loading, reload } = useAdminData(readProviders);
  const action = useAdminAction();
  const [view, setView] = useState<View>();
  const opener = useRef<HTMLButtonElement>(null);
  const provider = view && "id" in view ? data?.providers.find(row => row.id === view.id) : undefined;
  const model = view?.kind === "model" ? data?.models.find(row => row.id === view.modelId) : undefined;

  function navigate(next?: View) { action.clear(); setView(next); }
  function open(button: HTMLButtonElement, next: View) { opener.current = button; navigate(next); }

  let title = provider?.name ?? "添加连接";
  let description = provider ? `${typeLabels[provider.kind]} · v${provider.version}` : "填写模型服务的 API 地址和密钥。";
  if (view?.kind === "edit-provider") title = "编辑连接";
  if (view?.kind === "model") {
    title = model ? "编辑模型" : "添加模型";
    description = model ? `${provider?.name} / ${model.name}` : provider?.name ?? "";
  }

  return <AdminModule {...module} action={<AddResourceButton disabled={!data || Boolean(action.busy)} onOpen={button => open(button, { kind: "new-provider" })}>
    <PlusIcon />添加连接
  </AddResourceButton>}>
    <AdminLoading loading={loading && !data} error={error} retry={reload} />
    {!view && <AdminNotice feedback={action.feedback} />}
    {data && (data.providers.length ? <AdminList label="已配置连接" detailLabel="接口与模型">
      {data.providers.map(row => {
        const modelCount = data.models.filter(model => model.providerId === row.id).length;
        return <AdminRow key={row.id} icon={ServerIcon} name={row.name} summary={row.endpoint}
          detail={<><span>{typeLabels[row.kind]}</span><span className="tabular-nums">{modelCount} 个模型</span></>}
          status={<AdminStatus active={row.enabled}>{row.enabled ? "已启用" : "已停用"}</AdminStatus>}
          onOpen={button => open(button, { kind: "provider", id: row.id })} />;
      })}
    </AdminList> : <AdminEmpty icon={ServerIcon} title="暂无 Provider 连接" description="添加模型服务连接后，可以在该连接下配置模型。" />)}
    <AdminSheet open={Boolean(view)} view={view?.kind} title={title} description={description} opener={opener}
      onClose={() => navigate()} busy={Boolean(action.busy)}>
      {view?.kind === "provider" && provider && <AdminSheetBody>
        <AdminNotice feedback={action.feedback} />
        <AdminLoading loading={false} error={error} retry={reload} />
        <ProviderDetails provider={provider} models={data?.models.filter(row => row.providerId === provider.id) ?? []}
          onEdit={() => navigate({ kind: "edit-provider", id: provider.id })}
          onModel={modelId => navigate({ kind: "model", id: provider.id, modelId })} />
      </AdminSheetBody>}
      {(view?.kind === "new-provider" || view?.kind === "edit-provider") && <ProviderEditor provider={provider} action={action}
        onCancel={() => navigate(provider && { kind: "provider", id: provider.id })}
        onSaved={async () => { await reload(); setView(provider && { kind: "provider", id: provider.id }); }} />}
      {view?.kind === "model" && provider && <ModelEditor provider={provider} model={model} action={action}
        onCancel={() => navigate({ kind: "provider", id: provider.id })}
        onSaved={async () => { await reload(); setView({ kind: "provider", id: provider.id }); }} />}
    </AdminSheet>
  </AdminModule>;
}

function ProviderDetails({ provider, models, onEdit, onModel }: {
  provider: Provider; models: Model[]; onEdit: () => void; onModel: (id?: string) => void;
}) {
  return <>
    <section className="grid gap-3" aria-label="连接配置">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">连接配置</h3>
        <Button variant="outline" type="button" size="sm" className="max-sm:min-h-10" onClick={onEdit}><PencilIcon />编辑连接</Button>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-4 text-sm">
        <div className="col-span-2 min-w-0">
          <dt className="text-xs text-muted-foreground">API Base URL</dt>
          <dd className="mt-1 font-mono text-xs wrap-anywhere">{provider.endpoint}</dd>
        </div>
        <div><dt className="text-xs text-muted-foreground">API Key</dt><dd className="mt-1">已配置</dd></div>
        <div><dt className="text-xs text-muted-foreground">状态</dt><dd className="mt-1">
          <AdminStatus active={provider.enabled}>{provider.enabled ? "已启用" : "已停用"}</AdminStatus>
        </dd></div>
        <div><dt className="text-xs text-muted-foreground">超时</dt><dd className="mt-1 tabular-nums">{provider.timeoutMs / 1000} 秒</dd></div>
        <div><dt className="text-xs text-muted-foreground">并发上限</dt><dd className="mt-1 tabular-nums">{provider.concurrency}</dd></div>
      </dl>
    </section>
    <section className="grid gap-3" aria-label="模型">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">模型 <span className="ml-1 font-normal text-muted-foreground tabular-nums">{models.length}</span></h3>
        <Button type="button" className="max-sm:min-h-10" size="sm" onClick={() => onModel()}><PlusIcon />添加模型</Button>
      </div>
      {models.length ? <AdminList label="已配置模型" detailLabel="能力">
        {models.map(model => {
          const chat = model.enabled && provider.enabled && model.capabilities.text && model.capabilities.stream;
          const state = !model.enabled ? "已停用" : !provider.enabled ? "连接已停用" : chat ? "开放聊天" : "未开放聊天";
          const capabilities = capabilityFields.filter(([key]) => model.capabilities[key]).map(([, label]) => label);
          return <AdminRow key={model.id} icon={CpuIcon} name={model.name} summary={model.modelId} detail={capabilities.join(" · ") || "未声明能力"}
            status={<AdminStatus active={chat}>{state}</AdminStatus>} onOpen={() => onModel(model.id)} />;
        })}
      </AdminList> : <AdminEmpty icon={CpuIcon} title="此连接还没有模型" description="添加 API 模型 ID 并声明模型支持的能力。" />}
    </section>
  </>;
}

function ProviderEditor({ provider, action, onSaved, onCancel }: {
  provider?: Provider; action: Action; onSaved: () => Promise<void>; onCancel: () => void;
}) {
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? "openai");
  return <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void action.run("save-provider", async () => {
      await post("/api/admin/providers", {
        id: provider?.id, name: fields.get("name"), kind, enabled: fields.has("enabled"),
        endpoint: fields.get("endpoint") || undefined, apiKey: fields.get("apiKey") || undefined,
        timeoutMs: Number(fields.get("timeoutMs")), concurrency: Number(fields.get("concurrency")),
      });
      await onSaved();
      return "Provider 连接已保存。";
    });
  }}>
    <AdminSheetBody>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-4">
        <div className={adminFields}>
          <Label className={adminField}>连接名称<Input name="name" data-admin-focus defaultValue={provider?.name} maxLength={80} required /></Label>
          <Label className={adminField}>接口类型<NativeSelect value={kind} disabled={Boolean(provider)} onChange={event => setKind(event.target.value as ProviderKind)}>
            <option value="openai">{typeLabels.openai}</option><option value="deepseek">{typeLabels.deepseek}</option>
          </NativeSelect></Label>
        </div>
        <div className={adminField}>
          <Label htmlFor="provider-endpoint">API Base URL</Label>
          <Input id="provider-endpoint" name="endpoint" type="url" defaultValue={provider?.endpoint} placeholder={providerEndpoints[kind]} aria-describedby="provider-endpoint-hint" />
          <FieldHint id="provider-endpoint-hint">{kind === "openai" ? "留空使用 OpenAI 官方地址。兼容服务填写 HTTPS API 基础地址。" : "留空使用 DeepSeek 官方地址。"}</FieldHint>
        </div>
        <div className={adminField}>
          <Label htmlFor="provider-key">API Key</Label>
          <Input id="provider-key" name="apiKey" type="password" autoComplete="new-password" minLength={8} maxLength={500} required={!provider}
            placeholder={provider ? "已配置" : undefined} aria-describedby={provider ? "provider-key-hint" : undefined} />
          {provider && <FieldHint id="provider-key-hint">留空保留已保存的密钥。更换地址时请重新填写。</FieldHint>}
        </div>
        <Label className={adminCheck}><Checkbox name="enabled" defaultChecked={provider?.enabled ?? true} />启用连接</Label>
        <details className="rounded-lg border bg-card px-3">
          <summary className="min-h-11 cursor-pointer content-center rounded-md text-sm font-medium outline-ring focus-visible:outline-2">高级设置</summary>
          <div className={`${adminFields} pb-3`}>
            <Label className={adminField}>超时（毫秒）<Input name="timeoutMs" type="number" defaultValue={provider?.timeoutMs ?? 60000} min={2000} max={180000} required /></Label>
            <Label className={adminField}>并发上限<Input name="concurrency" type="number" defaultValue={provider?.concurrency ?? 5} min={1} max={20} required /></Label>
          </div>
        </details>
      </fieldset>
    </AdminSheetBody>
    <AdminSheetActions feedback={action.feedback}>
      <Button type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={onCancel}>取消</Button>
      <Button type="submit" className="min-h-10" disabled={Boolean(action.busy)}>{action.busy ? "保存中…" : "保存连接"}</Button>
    </AdminSheetActions>
  </form>;
}

function ModelEditor({ provider, model, action, onSaved, onCancel }: {
  provider: Provider; model?: Model; action: Action; onSaved: () => Promise<void>; onCancel: () => void;
}) {
  const [modelId, setModelId] = useState(model?.modelId ?? "");
  return <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void action.run("save-model", async () => {
      const contextWindow = Number(fields.get("contextWindow"));
      const outputTokens = Number(fields.get("outputTokens"));
      if (outputTokens >= contextWindow / 2) throw new Error("输出 Token 必须小于上下文 Token 的一半。");
      await post("/api/admin/models", {
        id: model?.id, name: fields.get("name"), providerId: provider.id, modelId, enabled: fields.has("enabled"),
        capabilities: { text: fields.has("text"), stream: fields.has("stream"), tools: fields.has("tools"),
          image: fields.has("image"), structured: fields.has("structured"), publicReasoningSummary: model?.capabilities.publicReasoningSummary,
          contextWindow, outputTokens },
      });
      await onSaved();
      return "模型配置已保存。";
    });
  }}>
    <AdminSheetBody>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-4">
        <Label className={adminField}>模型名称<Input name="name" data-admin-focus defaultValue={model?.name} maxLength={80} required /></Label>
        <Label className={adminField}>API 模型 ID<Input name="modelId" value={modelId} maxLength={120} required onChange={event => setModelId(event.target.value)} /></Label>
        {provider.kind === "deepseek" && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          DeepSeek 预设{deepSeekModelIds.map(id => <Button type="button" key={id} variant="outline" size="sm" onClick={() => setModelId(id)}>{id}</Button>)}
        </div>}
        <div className={adminFields}>
          <Label className={adminField}>上下文 Token<Input type="number" name="contextWindow" min={2048} max={2000000} defaultValue={model?.capabilities.contextWindow ?? 32768} required /></Label>
          <Label className={adminField}>输出 Token<Input type="number" name="outputTokens" min={128} max={32768} defaultValue={model?.capabilities.outputTokens ?? 4096} required /></Label>
        </div>
        <Label className={adminCheck}><Checkbox name="enabled" defaultChecked={model?.enabled ?? true} />开放给用户</Label>
      </fieldset>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-2 border-t pt-3">
        <legend className="pr-2 text-sm font-semibold">模型能力</legend>
        <div className="grid grid-cols-2 gap-x-4">
          {capabilityFields.map(([key, label]) => <Label key={key} className={adminCheck}>
            <Checkbox name={key} defaultChecked={model?.capabilities[key] ?? (key === "text" || key === "stream")} />{label}
          </Label>)}
        </div>
        {model?.capabilities.publicReasoningSummary && <FieldHint>此模型已启用公开推理摘要。</FieldHint>}
        <FieldHint>开放聊天需要启用连接，并勾选开放给用户、文本和流式。</FieldHint>
      </fieldset>
      {model && <section className="grid gap-2 border-t pt-4" aria-label="模型探测">
        <Button type="button" variant="outline" className="min-h-10 justify-self-start" disabled={Boolean(action.busy) || !provider.enabled || !model.enabled}
          onClick={() => void action.run("probe", async () => {
            const result = await post<{ textAndStream: boolean }>("/api/admin/models", { action: "probe", id: model.id });
            if (!result.textAndStream) throw new Error("探测未通过，请检查地址、API Key、模型 ID 和服务状态。");
            return "文本和流式探测通过。";
          })}><ActivityIcon />{action.busy === "probe" ? "正在探测…" : "探测模型"}</Button>
        <FieldHint>{provider.enabled && model.enabled ? "验证已保存配置的文本和流式响应。" : "启用连接并开放模型后可探测。"}</FieldHint>
      </section>}
    </AdminSheetBody>
    <AdminSheetActions feedback={action.feedback}>
      <Button type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={onCancel}>取消</Button>
      <Button type="submit" className="min-h-10" disabled={Boolean(action.busy)}>{action.busy === "save-model" ? "保存中…" : "保存模型"}</Button>
    </AdminSheetActions>
  </form>;
}
