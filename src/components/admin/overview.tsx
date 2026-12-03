"use client";

import { Button } from "@/components/ui/button";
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
  const load = useCallback(async () => { setData(await request<Data>("/api/admin/overview")); }, []);
  useEffect(() => { void Promise.resolve().then(load).catch(error => setError(message(error))); }, [load]);

  return <section id="accounts" className="settings-section">
    <div className="settings-heading">
      <h2>账号与运行状态</h2>
      <Link href="/?view=bots">管理系统 Bot</Link>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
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
  </section>;
}
