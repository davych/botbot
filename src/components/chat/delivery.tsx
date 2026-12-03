"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChatSubmission } from "./send-message";

type State = "sending" | "confirmed" | "failed" | "unknown";
export type PendingMessage = {
  text: string; submission: ChatSubmission; state: State; error?: string; name: string;
};
const status: Record<State, string> = { sending: "正在发送", confirmed: "已发送", failed: "发送失败", unknown: "发送结果待确认" };

function readOutbox(key: string): PendingMessage[] {
  try {
    const rows: PendingMessage[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const entry = localStorage.key(index);
      if (!entry?.startsWith(key + ".")) continue;
      const row: PendingMessage = JSON.parse(localStorage.getItem(entry) ?? "null");
      if (typeof row?.text === "string" && typeof row.submission?.clientId === "string") {
        rows.push(row.state === "sending" ? { ...row, state: "unknown" } : row);
      }
    }
    return rows;
  } catch { return []; }
}

export function useOutbox(actorId: string, threadId: string) {
  const key = `botbot.outbox.${actorId}.${threadId}`;
  const [rows, setRows] = useState(() => readOutbox(key));
  const put = useCallback((entry: PendingMessage) => {
    const id = entry.submission.clientId;
    try { localStorage.setItem(key + "." + id, JSON.stringify(entry)); } catch { /* The current tab can still retry. */ }
    setRows(rows => [...rows.filter(row => row.submission.clientId !== id), entry]);
  }, [key]);
  const clear = useCallback((ids: Set<string>) => {
    try { for (const id of ids) localStorage.removeItem(key + "." + id); } catch { /* The current tab still removes the receipt. */ }
    setRows(rows => rows.filter(row => !ids.has(row.submission.clientId)));
  }, [key]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(key + ".")) setRows(readOutbox(key));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  return { rows, put, clear };
}

export function DeliveryReceipt() {
  return <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground" aria-label="发送状态" title="服务器已确认发送">
    <CheckIcon className="size-3" aria-hidden="true" />已发送
  </span>;
}

export function OutboxMessage({ row, retrying, onRetry, onRestore }: {
  row: PendingMessage; retrying: boolean; onRetry: () => void; onRestore: () => void;
}) {
  const reason = row.state === "failed" || row.state === "unknown";
  return <div className="grid max-w-[min(100%,37rem)] justify-self-end gap-1 rounded-lg border border-dashed bg-muted px-3.5 py-2.5 text-sm wrap-anywhere"
    aria-label="待确认的消息" data-delivery={row.state}>
    <strong>{row.name}</strong>
    <p className="whitespace-pre-wrap">{row.text}</p>
    <p role="status" className={`text-xs ${reason
      ? "text-[color:color-mix(in_oklab,var(--destructive)_85%,var(--secondary-foreground))]"
      : "text-secondary-foreground"}`}>{status[row.state]}
      {row.error && " · " + row.error}</p>
    {reason && <div className="flex flex-wrap">
      <Button type="button" variant="ghost" size="sm" disabled={retrying} className="max-md:min-h-11" onClick={onRestore}>恢复到输入框</Button>
      <Button type="button" variant="outline" size="sm" disabled={retrying} className="max-md:min-h-11" onClick={onRetry}>重试消息</Button>
    </div>}
  </div>;
}
