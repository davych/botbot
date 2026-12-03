"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ListIcon, PlusIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { message, request } from "../api";
import { ThreadHistoryList, type ThreadChange } from "./thread-list";
import { readChatCursor } from "./conversation-inputs";

export type BotChats = {
  bot: { id: string; name: string; available: boolean };
  onNew: () => void;
  onOpen: (id: string) => void;
  onChange: (id: string, action: ThreadChange) => Promise<void>;
};

export function BotChatControls({ bot, actorId, active, onNew, onOpen, onChange }: BotChats & { actorId: string; active?: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ThreadListRow[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const selecting = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const currentRequest = useRef<AbortController>(null);
  const load = useCallback(async () => {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    setError("");
    try {
      const next = await request<ThreadListRow[]>("/api/threads?bot=" + encodeURIComponent(bot.id), { signal: controller.signal });
      if (!controller.signal.aborted) setRows(next.map(row => {
        const seen = readChatCursor(actorId, row.id);
        return { ...row, unread: seen !== undefined && Boolean(row.latestSeq && row.latestSeq > seen) };
      }));
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    }
  }, [actorId, bot.id]);

  useEffect(() => {
    if (!open) return;
    const refresh = () => { void load(); };
    const timer = window.setInterval(refresh, 7000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      currentRequest.current?.abort();
    };
  }, [load, open]);

  const term = query.trim().normalize("NFKC").toLocaleLowerCase();
  const match = rows?.filter(row => row.name.normalize("NFKC").toLocaleLowerCase().includes(term)) ?? [];

  return <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5" role="group" aria-label={bot.name + " 的 Chat"}>
    <Button type="button" size="sm" variant="ghost" className="min-h-9 px-2 max-md:min-h-11" disabled={!bot.available}
      onClick={onNew}><PlusIcon />新建 Chat</Button>
    <Dialog open={open} onOpenChange={value => {
      setOpen(value);
      if (value) {
        setQuery("");
        setRows(undefined);
        void load();
      }
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="min-h-9 px-2 max-md:min-h-11">
          <ListIcon />Chat 列表
        </Button>
      </DialogTrigger>
      <DialogContent onOpenAutoFocus={event => { event.preventDefault(); search.current?.focus(); }}
        onCloseAutoFocus={event => { if (selecting.current) event.preventDefault(); selecting.current = false; }}
        className="max-h-[min(44rem,calc(100dvh-2rem))] grid-rows-[auto_auto_minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle>Chat 列表</DialogTitle>
          <DialogDescription className="wrap-anywhere">{bot.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="bot-chat-search">搜索 Chat 标题</Label>
          <Input id="bot-chat-search" type="search" value={query} onChange={event => setQuery(event.target.value)}
            ref={search} data-chat-search className="max-md:min-h-11" />
        </div>
        <div className="min-h-20 overflow-y-auto overscroll-contain">
          {error && <Alert variant="destructive"><AlertDescription>{error}
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => void load()}>重试加载 Chat</Button>
          </AlertDescription></Alert>}
          {!rows && !error && <p className="p-3 text-sm text-muted-foreground" role="status">正在加载 Chat…</p>}
          {rows && !match.length && <p className="p-3 text-sm text-muted-foreground" role="status">
            {term ? "没有匹配的 Chat。" : "还没有 Chat。发送第一条消息后会显示在这里。"}
          </p>}
          {match.length > 0 && <ThreadHistoryList title={bot.name + " 的历史"} rows={match} active={active}
            onOpen={id => {
              selecting.current = id !== active;
              setOpen(false);
              onOpen(id);
            }}
            onChange={async (id, action) => { await onChange(id, action); await load(); }} />}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
