"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { useCallback, useEffect, useState } from "react";
import { message, post, request } from "../api";
import type { ModelCapabilities } from "@/server/db/schema";
import type { ModelChoice } from "../bots";

type Provider = {
  id: string; name: string; kind: "openai" | "deepseek"; enabled: boolean; endpoint: string;
  version: number; timeoutMs: number; concurrency: number;
};
type Model = ModelChoice & { providerId: string; enabled: boolean; capabilities: ModelCapabilities };

export function ProviderPanel() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [providerEdit, setProviderEdit] = useState<Provider>();
  const [modelEdit, setModelEdit] = useState<Model>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [providers, models] = await Promise.all([request<Provider[]>("/api/admin/providers"), request<Model[]>("/api/admin/models")]);
    setProviders(providers);
    setModels(models);
  }, []);

  useEffect(() => { void Promise.resolve().then(load).catch(error => setError(message(error))); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setStatus("");
    try { await action(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  };

  return <section id="providers" className="settings-section" aria-labelledby="provider-heading">
    <div className="settings-heading"><h2 id="provider-heading">Provider 与模型</h2><p className="muted">分别配置 OpenAI、DeepSeek 的 API Key，再开放模型给 Bot 使用。</p></div>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <ul className="settings-list">{providers.map(provider => <li key={provider.id}>
      <div><strong>{provider.name}</strong><p className="muted">{provider.kind} · v{provider.version} · {provider.enabled ? "启用" : "停用"} · 密钥已配置</p></div>
      <Button variant="outline" type="button" onClick={() => setProviderEdit(provider)}>编辑连接</Button>
    </li>)}</ul>
    <form className="settings-form" key={providerEdit?.id ?? "new-provider"} onSubmit={event => {
      event.preventDefault();
      const element = event.currentTarget;
      const fields = new FormData(element);
      void run(async () => {
        await post("/api/admin/providers", {
          id: providerEdit?.id, name: fields.get("name"), kind: fields.get("kind"), enabled: fields.has("enabled"),
          endpoint: fields.get("endpoint") || undefined, apiKey: fields.get("apiKey") || undefined,
          timeoutMs: Number(fields.get("timeoutMs")), concurrency: Number(fields.get("concurrency")),
        });
        element.reset();
        setProviderEdit(undefined);
        await load();
        setStatus("Provider 连接已保存。");
      });
    }}>
      <h3>{providerEdit ? "编辑连接" : "添加连接"}</h3>
      <div className="settings-grid">
        <Label className="field">连接名称<Input name="name" defaultValue={providerEdit?.name} required /></Label>
        <Label className="field">Provider<NativeSelect name="kind" defaultValue={providerEdit?.kind ?? "openai"}><option value="openai">OpenAI</option><option value="deepseek">DeepSeek</option></NativeSelect></Label>
        <Label className="field">官方 API 地址<Input name="endpoint" type="url" defaultValue={providerEdit?.endpoint} placeholder="留空使用官方默认地址" /></Label>
        <Label className="field">API Key<Input name="apiKey" type="password" autoComplete="new-password" minLength={8} required={!providerEdit} /></Label>
        <Label className="field">超时（毫秒）<Input name="timeoutMs" type="number" defaultValue={providerEdit?.timeoutMs ?? 60000} min={2000} max={180000} required /></Label>
        <Label className="field">并发上限<Input name="concurrency" type="number" defaultValue={providerEdit?.concurrency ?? 5} min={1} max={20} required /></Label>
      </div>
      <Label className="check"><Checkbox name="enabled" defaultChecked={providerEdit?.enabled ?? true} />启用连接</Label>
      <div className="row-actions"><Button variant="default" disabled={busy}>保存连接</Button>
        {providerEdit && <Button variant="outline" type="button" onClick={() => setProviderEdit(undefined)}>取消编辑</Button>}</div>
    </form>
    <ul className="settings-list">{models.map(model => <li key={model.id}>
      <div><strong>{model.name}</strong><p className="muted">{model.provider} · {model.modelId} · {model.enabled ? "开放" : "停用"}</p></div>
      <div className="row-actions">
        <Button type="button" variant="outline" onClick={() => setModelEdit(model)}>编辑模型</Button>
        <Button type="button" variant="outline" disabled={busy || !model.enabled} onClick={() => void run(async () => {
          const result = await post<{ textAndStream: boolean }>("/api/admin/models", { action: "probe", id: model.id });
          setStatus(result.textAndStream ? "文本和流式探测通过。" : "探测未通过，请检查凭据、模型 ID 和服务状态。");
        })}>探测模型</Button>
      </div>
    </li>)}</ul>
    <form className="settings-form" key={modelEdit?.id ?? "new-model"} onSubmit={event => {
      event.preventDefault();
      const element = event.currentTarget;
      const fields = new FormData(element);
      void run(async () => {
        await post("/api/admin/models", {
          id: modelEdit?.id, name: fields.get("name"), providerId: fields.get("providerId"), modelId: fields.get("modelId"),
          enabled: fields.has("enabled"), capabilities: {
            text: fields.has("text"), stream: fields.has("stream"), tools: fields.has("tools"),
            image: fields.has("image"), structured: fields.has("structured"),
            contextWindow: Number(fields.get("contextWindow")), outputTokens: Number(fields.get("outputTokens")),
          },
        });
        element.reset();
        setModelEdit(undefined);
        await load();
        setStatus("模型配置已保存。");
      });
    }}>
      <h3>{modelEdit ? "编辑模型" : "添加模型"}</h3>
      <div className="settings-grid">
        <Label className="field">模型名称<Input name="name" defaultValue={modelEdit?.name} required /></Label>
        <Label className="field">所属连接<NativeSelect name="providerId" defaultValue={modelEdit?.providerId ?? ""} required>
          <option value="">选择 Provider</option>{providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </NativeSelect></Label>
        <Label className="field">API 模型 ID<Input name="modelId" defaultValue={modelEdit?.modelId} required /></Label>
        <Label className="field">上下文 Token<Input type="number" name="contextWindow" min={2048} defaultValue={modelEdit?.capabilities.contextWindow ?? 32768} required /></Label>
        <Label className="field">输出 Token<Input type="number" name="outputTokens" min={128} defaultValue={modelEdit?.capabilities.outputTokens ?? 4096} required /></Label>
      </div>
      <div className="row-actions">
        <Label className="check"><Checkbox name="enabled" defaultChecked={modelEdit?.enabled ?? true} />开放给 Bot</Label>
        <Label className="check"><Checkbox name="text" defaultChecked={modelEdit?.capabilities.text ?? true} />文本</Label>
        <Label className="check"><Checkbox name="stream" defaultChecked={modelEdit?.capabilities.stream ?? true} />流式</Label>
        <Label className="check"><Checkbox name="tools" defaultChecked={modelEdit?.capabilities.tools} />工具调用</Label>
        <Label className="check"><Checkbox name="structured" defaultChecked={modelEdit?.capabilities.structured} />结构化输出</Label>
        <Label className="check"><Checkbox name="image" defaultChecked={modelEdit?.capabilities.image} />图片输入</Label>
      </div>
      <div className="row-actions"><Button variant="default" disabled={busy || !providers.length}>保存模型</Button>
        {modelEdit && <Button variant="outline" type="button" onClick={() => setModelEdit(undefined)}>取消编辑</Button>}</div>
    </form>
  </section>;
}
