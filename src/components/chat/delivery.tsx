"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/markdown";
import { MessageAvatar, type ChatIdentity } from "./message-avatar";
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
  return <span className="inline-flex items-center text-primary" aria-label="发送状态" title="已发送">
    <CheckIcon className="size-3.5" aria-hidden="true" /><span className="sr-only">已发送</span>
  </span>;
}

export function OutboxMessage({ row, actor, retrying, onRetry, onRestore }: {
  row: PendingMessage; actor: ChatIdentity; retrying: boolean; onRetry: () => void; onRestore: () => void;
}) {
  const reason = row.state === "failed" || row.state === "unknown";
  return <div className="chat-message" aria-label="待确认的消息" data-delivery={row.state} data-own="true">
    <MessageAvatar {...actor} />
    <div className="chat-message-body">
      <div className="chat-byline"><strong>{row.name}</strong></div>
      <div className="chat-bubble border-dashed">
        <div className="message-markdown min-w-0"><Markdown text={row.text} /></div>
        <p role="status" className={`text-xs ${reason ? "text-destructive" : "text-muted-foreground"}`}>{status[row.state]}
          {row.error && " · " + row.error}</p>
        {reason && <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="sm" disabled={retrying} className="max-md:min-h-11" onClick={onRestore}>恢复到输入框</Button>
          <Button type="button" variant="outline" size="sm" disabled={retrying} className="max-md:min-h-11" onClick={onRetry}>重试消息</Button>
        </div>}
      </div>
    </div>
  </div>;
}
