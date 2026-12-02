"use client";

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

  return <section className="settings-section" aria-labelledby="provider-heading">
    <div className="settings-heading"><h2 id="provider-heading">Provider 与模型</h2><p className="muted">分别配置 OpenAI、DeepSeek 的 API Key，再开放模型给 Bot 使用。</p></div>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <ul className="settings-list">{providers.map(provider => <li key={provider.id}>
      <div><strong>{provider.name}</strong><p className="muted">{provider.kind} · v{provider.version} · {provider.enabled ? "启用" : "停用"} · 密钥已配置</p></div>
      <button className="quiet" type="button" onClick={() => setProviderEdit(provider)}>编辑连接</button>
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
        <label>连接名称<input name="name" defaultValue={providerEdit?.name} required /></label>
        <label>Provider<select name="kind" defaultValue={providerEdit?.kind ?? "openai"}><option value="openai">OpenAI</option><option value="deepseek">DeepSeek</option></select></label>
        <label>官方 API 地址<input name="endpoint" type="url" defaultValue={providerEdit?.endpoint} placeholder="留空使用官方默认地址" /></label>
        <label>API Key<input name="apiKey" type="password" autoComplete="new-password" minLength={8} required={!providerEdit} /></label>
        <label>超时（毫秒）<input name="timeoutMs" type="number" defaultValue={providerEdit?.timeoutMs ?? 60000} min={2000} max={180000} required /></label>
        <label>并发上限<input name="concurrency" type="number" defaultValue={providerEdit?.concurrency ?? 5} min={1} max={20} required /></label>
      </div>
      <label className="check"><input type="checkbox" name="enabled" defaultChecked={providerEdit?.enabled ?? true} />启用连接</label>
      <div className="row-actions"><button className="primary" disabled={busy}>保存连接</button>
        {providerEdit && <button className="quiet" type="button" onClick={() => setProviderEdit(undefined)}>取消编辑</button>}</div>
    </form>
    <ul className="settings-list">{models.map(model => <li key={model.id}>
      <div><strong>{model.name}</strong><p className="muted">{model.provider} · {model.modelId} · {model.enabled ? "开放" : "停用"}</p></div>
      <div className="row-actions">
        <button type="button" className="quiet" onClick={() => setModelEdit(model)}>编辑模型</button>
        <button type="button" className="quiet" disabled={busy || !model.enabled} onClick={() => void run(async () => {
          const result = await post<{ textAndStream: boolean }>("/api/admin/models", { action: "probe", id: model.id });
          setStatus(result.textAndStream ? "文本和流式探测通过。" : "探测未通过，请检查凭据、模型 ID 和服务状态。");
        })}>探测模型</button>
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
        <label>模型名称<input name="name" defaultValue={modelEdit?.name} required /></label>
        <label>所属连接<select name="providerId" defaultValue={modelEdit?.providerId ?? ""} required>
          <option value="">选择 Provider</option>{providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select></label>
        <label>API 模型 ID<input name="modelId" defaultValue={modelEdit?.modelId} required /></label>
        <label>上下文 Token<input type="number" name="contextWindow" min={2048} defaultValue={modelEdit?.capabilities.contextWindow ?? 32768} required /></label>
        <label>输出 Token<input type="number" name="outputTokens" min={128} defaultValue={modelEdit?.capabilities.outputTokens ?? 4096} required /></label>
      </div>
      <div className="row-actions">
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={modelEdit?.enabled ?? true} />开放给 Bot</label>
        <label className="check"><input type="checkbox" name="text" defaultChecked={modelEdit?.capabilities.text ?? true} />文本</label>
        <label className="check"><input type="checkbox" name="stream" defaultChecked={modelEdit?.capabilities.stream ?? true} />流式</label>
        <label className="check"><input type="checkbox" name="tools" defaultChecked={modelEdit?.capabilities.tools} />工具调用</label>
        <label className="check"><input type="checkbox" name="structured" defaultChecked={modelEdit?.capabilities.structured} />结构化输出</label>
        <label className="check"><input type="checkbox" name="image" defaultChecked={modelEdit?.capabilities.image} />图片输入</label>
      </div>
      <div className="row-actions"><button className="primary" disabled={busy || !providers.length}>保存模型</button>
        {modelEdit && <button className="quiet" type="button" onClick={() => setModelEdit(undefined)}>取消编辑</button>}</div>
    </form>
  </section>;
}
