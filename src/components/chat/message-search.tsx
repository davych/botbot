"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import type { MessageSearchHit } from "@/shared/contracts/channels";
import { message, request } from "../api";

function useSearchTerm(key: string) {
  const [query, setQuery] = useState(() => {
    try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; }
  });
  return { query, update(value: string) {
    setQuery(value);
    try { sessionStorage.setItem(key, value); } catch { /* Search still works without storage. */ }
  } };
}

export function MessageSearch({ actorId, threadId, title, label = "搜索历史", onOpen }: {
  actorId: string; threadId: string; title: string; label?: string; onOpen: (hit: MessageSearchHit) => void;
}) {
  const { query, update } = useSearchTerm(`botbot.search.${actorId}.${threadId}`);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ term: string; rows?: MessageSearchHit[]; error?: string }>();
  const input = useRef<HTMLInputElement>(null);
  const selecting = useRef(false);
  const term = query.trim();
  useEffect(() => {
    if (!open || !term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const rows = await request<MessageSearchHit[]>(`/api/threads/${threadId}/search?query=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ term, rows });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ term, error: message(error) });
      }
    }, 180);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open, retry, term, threadId]);
  const current = result?.term === term ? result : undefined;

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" size="icon" variant="ghost" className="max-md:size-11" aria-label={label} title={label}><SearchIcon /></Button>
    </DialogTrigger>
    <DialogContent onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }}
      onCloseAutoFocus={event => { if (selecting.current) event.preventDefault(); selecting.current = false; }}
      className="grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden">
      <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{title}</DialogDescription></DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`message-search-${threadId}`}>消息或会话标题</Label>
        <Input id={`message-search-${threadId}`} type="search" value={query} maxLength={120} ref={input}
          onChange={event => update(event.target.value)} className="max-md:min-h-11" />
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {term && !current && <p role="status" className="p-2 text-sm text-muted-foreground">正在搜索…</p>}
        {current?.error && <Alert variant="destructive"><AlertDescription>{current.error}
          <Button type="button" size="sm" variant="outline" onClick={() => { setResult(undefined); setRetry(value => value + 1); }}>重试搜索</Button>
        </AlertDescription></Alert>}
        {current?.rows && (current.rows.length ? <ul className="divide-y" aria-label="搜索结果">
          {current.rows.map(hit => <li key={hit.id}>
            <Button type="button" variant="ghost" className="grid h-auto min-h-11 w-full justify-items-start gap-1 p-2
              text-left whitespace-normal wrap-anywhere" onClick={() => { selecting.current = true; setOpen(false); onOpen(hit); }}>
              <span className="font-medium">{hit.threadName} · {hit.authorName}</span>
              <span className="line-clamp-3 text-sm font-normal text-muted-foreground">{hit.snippet}</span>
            </Button>
          </li>)}
        </ul> : <p role="status" className="p-2 text-sm text-muted-foreground">没有匹配的消息。</p>)}
      </div>
    </DialogContent>
  </Dialog>;
}
