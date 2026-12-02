"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { message, post, request } from "../api";

type Data = {
  accounts: { id: string; name: string; email: string; role: string; enabled: boolean }[];
  counts: { state: string; count: number }[];
  usage: { in: string | null; out: string | null };
  audit: { action: string; createdAt: string }[];
};

export function Overview() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const load = useCallback(async () => { setData(await request<Data>("/api/admin/overview")); }, []);
  useEffect(() => { void Promise.resolve().then(load).catch(error => setError(message(error))); }, [load]);

  return <section id="accounts" className="settings-section">
    <div className="settings-heading">
      <h2>账号与运行状态</h2>
      <Link href="/?view=bots">管理系统 Bot</Link>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {data && <>
      <ul className="row-actions meta-tasks" aria-label="任务状态">{data.counts.map(item => <li key={item.state}>
        <span>{item.state} · {item.count}</span></li>)}</ul>
      <p className="muted">模型用量 · 输入 {data.usage.in ?? "0"} Token · 输出 {data.usage.out ?? "0"} Token</p>
      <details className="disclosure"><summary>账号状态</summary><ul className="settings-list">{data.accounts.map(account => <li key={account.id}>
        <div><strong>{account.name}</strong><p className="muted">{account.email} · {account.role === "admin" ? "管理员" : account.enabled ? "启用" : "停用"}</p></div>
        {account.role !== "admin" && <Button type="button" variant="outline" onClick={async () => {
          setError("");
          try { await post("/api/admin/overview", { id: account.id, enabled: !account.enabled }); await load(); }
          catch (error) { setError(message(error)); }
        }}>{account.enabled ? "停用" : "启用"}</Button>}
      </li>)}</ul></details>
      <details className="disclosure"><summary>近期平台操作</summary><ul className="settings-list">{data.audit.map((item, index) =>
        <li key={index}><span>{item.action}</span><time className="muted" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString("zh-CN")}</time></li>)}</ul></details>
    </>}
    <details className="disclosure"><summary>发布 Skill 版本</summary>
      <form className="settings-form" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        setError("");
        try {
          await post("/api/admin/skills", { name: fields.get("name"), description: fields.get("description"), instructions: fields.get("instructions") });
          setStatus("Skill 已发布。");
          form.reset();
        } catch (error) { setError(message(error)); }
      }}>
        <Label className="field">Skill 名称<Input name="name" required /></Label>
        <Label className="field">描述<Input name="description" /></Label>
        <Label className="field">指令<Textarea name="instructions" required rows={3} /></Label>
        <div className="row-actions"><Button variant="default">发布 Skill</Button></div>
      </form>
    </details>
  </section>;
}
