"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { deepSeekModelIds, providerEndpoints, type ModelChoice, type ProviderKind } from "@/shared/contracts/config";
import type { ModelCapabilities } from "@/server/db/schema";
import { message, post, request } from "../api";

type Provider = {
  id: string; name: string; kind: ProviderKind; enabled: boolean; endpoint: string;
  timeoutMs: number; concurrency: number;
};
type Model = ModelChoice & { modelId: string; enabled: boolean; capabilities: ModelCapabilities };
type Feedback = { target: string; text: string; failed: boolean };
const typeLabels = { openai: "OpenAI / 兼容接口", deepseek: "DeepSeek" };

function Result({ feedback, target }: { feedback?: Feedback; target: string }) {
  if (feedback?.target !== target) return null;
  return <p className={feedback.failed ? "error" : "muted"} role={feedback.failed ? "alert" : "status"}>{feedback.text}</p>;
}

export function ProviderPanel() {
  const [settings, setSettings] = useState<{ providers: Provider[]; models: Model[] }>();
  const [providerEdit, setProviderEdit] = useState<Provider>();
  const [modelEdit, setModelEdit] = useState<Model>();
  const [providerOpen, setProviderOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [kind, setKind] = useState<ProviderKind>("openai");
  const [modelProviderId, setModelProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);

  const load = useCallback(async () => {
    const [providers, models] = await Promise.all([request<Provider[]>("/api/admin/providers"), request<Model[]>("/api/admin/models")]);
    setSettings({ providers, models });
  }, []);
  useEffect(() => {
    void Promise.resolve().then(load).catch(error => setFeedback({ target: "load", text: message(error), failed: true }));
  }, [load]);

  async function run(target: string, action: () => Promise<string>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(target);
    setFeedback(undefined);
    try { setFeedback({ target, text: await action(), failed: false }); }
    catch (error) { setFeedback({ target, text: message(error), failed: true }); }
    finally { pending.current = false; setBusy(undefined); }
  }

  const providers = settings?.providers ?? [];
  const models = settings?.models ?? [];
  const modelProvider = providers.find(provider => provider.id === modelProviderId);
  function openProvider(element: HTMLButtonElement, provider?: Provider) {
    trigger.current = element;
    setKind(provider?.kind ?? "openai");
    setProviderEdit(provider);
    setProviderOpen(true);
    setFeedback(undefined);
  }
  function openModel(element: HTMLButtonElement, model?: Model) {
    trigger.current = element;
    setModelEdit(model);
    setModelProviderId(model?.providerId ?? (providers.some(row => row.id === modelProviderId) ? modelProviderId : ""));
    setModelId(model?.modelId ?? "");
    setModelOpen(true);
    setFeedback(undefined);
  }
  function restoreFocus(event: Event) { event.preventDefault(); trigger.current?.focus(); }

  return <section id="providers" className="settings-section scroll-mt-3" aria-labelledby="provider-heading">
    <div className="settings-heading">
      <h2 id="provider-heading">Provider 与模型</h2>
      <p className="muted">添加连接并开放模型后，用户可以在聊天中选择 Provider。</p>
    </div>
    <Result feedback={feedback} target="load" />
    {!settings && !feedback && <Skeleton role="status" aria-label="正在读取连接和模型" className="h-16 w-full" />}
    <section className="grid gap-3" aria-labelledby="provider-connections-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="provider-connections-heading" className="font-semibold">Provider 连接</h3>
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={event => openProvider(event.currentTarget)}>添加连接</Button>
      </div>
      {providers.length > 0 && <ul className="settings-list" aria-label="已配置连接">
        {providers.map(provider => <li className="gap-x-4" key={provider.id}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{provider.name}</strong>
              <Badge variant={provider.enabled ? "secondary" : "outline"}>{provider.enabled ? "启用" : "停用"}</Badge>
            </div>
            <p className="mt-1 text-sm wrap-anywhere">{provider.endpoint}</p>
            <p className="muted mt-1">{typeLabels[provider.kind]} · 密钥已配置</p>
          </div>
          <Button variant="outline" size="sm" type="button" disabled={Boolean(busy)}
            onClick={event => openProvider(event.currentTarget, provider)}>编辑连接</Button>
        </li>)}
      </ul>}
      {!providerOpen && <Result feedback={feedback} target="provider" />}
      <Dialog open={providerOpen} onOpenChange={open => { if (!pending.current) setProviderOpen(open); }}>
        <DialogContent className="sm:max-w-2xl" showClose={!busy} onCloseAutoFocus={restoreFocus}>
          <DialogHeader><DialogTitle>{providerEdit ? "编辑连接" : "添加连接"}</DialogTitle>
            <DialogDescription>{providerEdit?.name ?? "配置模型服务的地址和密钥。"}</DialogDescription>
          </DialogHeader>
      <form aria-label={providerEdit ? "编辑连接" : "添加连接"} className="grid gap-4"
        key={providerEdit?.id ?? "new-provider"} onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void run("provider", async () => {
            const saved = await post<{ id: string }>("/api/admin/providers", {
              id: providerEdit?.id, name: fields.get("name"), kind, enabled: fields.has("enabled"),
              endpoint: fields.get("endpoint") || undefined, apiKey: fields.get("apiKey") || undefined,
              timeoutMs: Number(fields.get("timeoutMs")), concurrency: Number(fields.get("concurrency")),
            });
            await load();
            setModelProviderId(saved.id);
            setProviderOpen(false);
            return "Provider 连接已保存。";
          });
        }}>
        <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
          <Label className="field">连接名称<Input name="name" defaultValue={providerEdit?.name} maxLength={80} required /></Label>
          <Label className="field">接口类型<NativeSelect name="kind" value={kind} disabled={Boolean(providerEdit)}
            onChange={event => setKind(event.target.value as ProviderKind)}>
            <option value="openai">{typeLabels.openai}</option><option value="deepseek">{typeLabels.deepseek}</option>
          </NativeSelect></Label>
          <Label className="field">API Base URL<Input name="endpoint" type="url" defaultValue={providerEdit?.endpoint} placeholder={providerEndpoints[kind]} />
            <span className="text-xs font-normal leading-relaxed text-muted-foreground">{kind === "openai"
              ? "留空使用 OpenAI 官方地址。也可以填写兼容服务的 HTTPS 基础地址。"
              : "留空使用 DeepSeek 官方地址。"}</span>
          </Label>
          <Label className="field">API Key<Input name="apiKey" type="password" autoComplete="new-password" minLength={8} maxLength={500} required={!providerEdit} />
            {providerEdit && <span className="text-xs font-normal leading-relaxed text-muted-foreground">留空保留已保存的密钥。更换地址时请重新填写。</span>}
          </Label>
        </div>
        <details className="disclosure">
          <summary>高级设置</summary>
          <div className="settings-grid">
            <Label className="field">超时（毫秒）<Input name="timeoutMs" type="number" defaultValue={providerEdit?.timeoutMs ?? 60000} min={2000} max={180000} required /></Label>
            <Label className="field">并发上限<Input name="concurrency" type="number" defaultValue={providerEdit?.concurrency ?? 5} min={1} max={20} required /></Label>
          </div>
        </details>
        <Label className="check"><Checkbox name="enabled" defaultChecked={providerEdit?.enabled ?? true} />启用连接</Label>
        <Result feedback={feedback} target="provider" />
        <DialogFooter>
          <Button variant="outline" type="button" disabled={Boolean(busy)} onClick={() => setProviderOpen(false)}>取消</Button>
          <Button disabled={Boolean(busy)}>{busy === "provider" ? "保存中…" : "保存连接"}</Button>
        </DialogFooter>
      </form>
        </DialogContent>
      </Dialog>
    </section>
    <section className="grid gap-3" aria-labelledby="provider-models-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="provider-models-heading" className="font-semibold">可用模型</h3>
        <Button variant="outline" size="sm" disabled={Boolean(busy) || !providers.length} onClick={event => openModel(event.currentTarget)}>添加模型</Button>
      </div>
      {models.length > 0 && <ul className="settings-list" aria-label="已配置模型">
        {models.map(model => {
          const available = model.enabled && providers.some(provider => provider.id === model.providerId && provider.enabled);
          return <li key={model.id}>
            <div className="min-w-0">
              <strong className="text-sm">{model.name}</strong>
              <p className="muted">{model.provider} · {model.modelId} · {available ? (model.capabilities.text && model.capabilities.stream ? "开放聊天" : "未开放聊天") : "停用"}</p>
              <Result feedback={feedback} target={model.id} />
            </div>
            <div className="row-actions">
              <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)}
                onClick={event => openModel(event.currentTarget, model)}>编辑模型</Button>
              <Button type="button" variant="outline" size="sm" disabled={Boolean(busy) || !available}
                onClick={() => void run(model.id, async () => {
                  const result = await post<{ textAndStream: boolean }>("/api/admin/models", { action: "probe", id: model.id });
                  if (!result.textAndStream) throw new Error("探测未通过，请检查地址、API Key、模型 ID 和服务状态。");
                  return "文本和流式探测通过。";
                })}>{busy === model.id ? "正在探测…" : "探测模型"}</Button>
            </div>
          </li>;
        })}
      </ul>}
      {!modelOpen && <Result feedback={feedback} target="model" />}
      <Dialog open={modelOpen} onOpenChange={open => { if (!pending.current) setModelOpen(open); }}>
        <DialogContent className="sm:max-w-2xl" showClose={!busy} onCloseAutoFocus={restoreFocus}>
          <DialogHeader><DialogTitle>{modelEdit ? "编辑模型" : "添加模型"}</DialogTitle>
            <DialogDescription>{modelEdit?.name ?? "选择连接，并声明模型支持的能力。"}</DialogDescription>
          </DialogHeader>
      <form aria-label={modelEdit ? "编辑模型" : "添加模型"} className="grid gap-4"
        key={modelEdit?.id ?? "new-model"} onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void run("model", async () => {
            await post("/api/admin/models", {
              id: modelEdit?.id, name: fields.get("name"), providerId: modelProviderId, modelId,
              enabled: fields.has("enabled"), capabilities: {
                text: fields.has("text"), stream: fields.has("stream"), tools: fields.has("tools"),
                image: fields.has("image"), structured: fields.has("structured"),
                publicReasoningSummary: modelEdit?.capabilities.publicReasoningSummary,
                contextWindow: Number(fields.get("contextWindow")), outputTokens: Number(fields.get("outputTokens")),
              },
            });
            await load();
            setModelOpen(false);
            return "模型配置已保存。";
          });
        }}>
        <div className="settings-grid">
          <Label className="field">模型名称<Input name="name" defaultValue={modelEdit?.name} maxLength={80} required /></Label>
          <Label className="field">所属连接<NativeSelect name="providerId" value={modelProviderId}
            disabled={Boolean(modelEdit)} required onChange={event => setModelProviderId(event.target.value)}>
            <option value="">选择 Provider</option>{providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </NativeSelect></Label>
          <Label className="field">API 模型 ID<Input name="modelId" value={modelId} maxLength={120} required onChange={event => setModelId(event.target.value)} /></Label>
          <Label className="field">上下文 Token<Input type="number" name="contextWindow" min={2048} max={2000000} defaultValue={modelEdit?.capabilities.contextWindow ?? 32768} required /></Label>
          <Label className="field">输出 Token<Input type="number" name="outputTokens" min={128} max={32768} defaultValue={modelEdit?.capabilities.outputTokens ?? 4096} required /></Label>
        </div>
        {modelProvider?.kind === "deepseek" && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          DeepSeek 预设{deepSeekModelIds.map(id => <Button type="button" key={id} variant="outline" size="sm" onClick={() => setModelId(id)}>{id}</Button>)}
        </div>}
        <div className="row-actions">
          <Label className="check"><Checkbox name="enabled" defaultChecked={modelEdit?.enabled ?? true} />开放给用户</Label>
          <Label className="check"><Checkbox name="text" defaultChecked={modelEdit?.capabilities.text ?? true} />文本</Label>
          <Label className="check"><Checkbox name="stream" defaultChecked={modelEdit?.capabilities.stream ?? true} />流式</Label>
          <Label className="check"><Checkbox name="tools" defaultChecked={modelEdit?.capabilities.tools} />工具调用</Label>
          <Label className="check"><Checkbox name="structured" defaultChecked={modelEdit?.capabilities.structured} />结构化输出</Label>
          <Label className="check"><Checkbox name="image" defaultChecked={modelEdit?.capabilities.image} />图片输入</Label>
        </div>
        <Result feedback={feedback} target="model" />
        <DialogFooter>
          <Button variant="outline" type="button" disabled={Boolean(busy)} onClick={() => setModelOpen(false)}>取消</Button>
          <Button disabled={Boolean(busy) || !providers.length}>{busy === "model" ? "保存中…" : "保存模型"}</Button>
        </DialogFooter>
      </form>
        </DialogContent>
      </Dialog>
    </section>
  </section>;
}
