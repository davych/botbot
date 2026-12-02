"use client";

import { useState } from "react";
import { message, request } from "../api";

export function DraftChecks({ taskId }: { taskId: string }) {
  const [rows, setRows] = useState<{ attempt: number; status: string; checks: { code: string; page?: number; detail: string }[] }[]>();
  const [error, setError] = useState("");
  return <details onToggle={event => {
    if (!event.currentTarget.open || rows) return;
    void request<typeof rows>("/api/tasks/" + taskId + "/drafts").then(setRows).catch(error => setError(message(error)));
  }}>
    <summary>草稿检查</summary>
    {error && <p className="error" role="alert">{error}</p>}
    {rows?.map(row => <div className="draft-check" key={row.attempt}>
      <strong>第 {row.attempt + 1} 次检查</strong>
      <ul>{row.checks.map((check, i) => <li key={i}>{check.page ? "第 " + check.page + " 页 · " : ""}{check.detail}</li>)}</ul>
    </div>)}
  </details>;
}
