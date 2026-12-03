"use client";

import { useRef, useState, type ReactNode } from "react";
import { AssistantRuntimeProvider, ThreadListItemMorePrimitive, ThreadListItemPrimitive,
  ThreadListPrimitive, useAui, useExternalStoreRuntime, type ThreadMessage } from "@assistant-ui/react";
import { ArchiveIcon, EllipsisIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { TaskBadge } from "./details";
import { message } from "../api";
import { ConfirmDialog } from "../confirm-dialog";

export type ThreadChange = { action: "rename"; name: string } | { action: "archive" | "restore" | "delete" };
const noMessages = [] as const;
const time = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const timeWithSeconds = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const menuItem = "flex min-h-9 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent [&_svg]:size-4";

function ThreadRow({ row, actor, onEdit }: {
  row: ThreadListRow; actor?: string; onEdit: (row: ThreadListRow, action: "rename" | "delete") => void;
}) {
  return <ThreadListItemPrimitive.Root data-thread-id={row.id}
    className="group flex min-w-0 items-start gap-0.5 rounded-md hover:bg-sidebar-accent/75 data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground">
    <ThreadListItemPrimitive.Trigger aria-label={row.name} aria-describedby={"thread-summary-" + row.id} title={row.name}
      className="grid min-h-11 min-w-0 flex-1 gap-0.5 rounded-md p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
      <span className="truncate text-sm font-medium"><ThreadListItemPrimitive.Title fallback="新线程" /></span>
      <span id={"thread-summary-" + row.id} className="grid gap-0.5">
        {actor && <span className="truncate text-xs text-muted-foreground">{actor} ↔ {row.botName ?? "演示 Bot"}</span>}
        <span className="flex min-w-0 justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{row.latest ?? "暂无消息"}</span>
          <time className="shrink-0 tabular-nums" dateTime={row.lastAt}>{(row.latest ? time : timeWithSeconds).format(new Date(row.lastAt))}</time>
        </span>
        {(row.activity || row.unread) && <span className="flex flex-wrap gap-1">
          {row.unread && <Badge variant="outline">未读</Badge>}
          {row.activity && <TaskBadge state={row.activity} />}
        </span>}
      </span>
    </ThreadListItemPrimitive.Trigger>
    {row.canManage && <ThreadListItemMorePrimitive.Root sharedFocusGroup>
      <ThreadListItemMorePrimitive.Trigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 md:size-8"
          aria-label={"线程操作 · " + row.name}><EllipsisIcon /></Button>
      </ThreadListItemMorePrimitive.Trigger>
      <ThreadListItemMorePrimitive.Content align="end" sideOffset={4}
        className="z-50 min-w-32 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
        <ThreadListItemMorePrimitive.Item className={menuItem} onSelect={() => onEdit(row, "rename")}>
          <PencilIcon />重命名
        </ThreadListItemMorePrimitive.Item>
        {row.archived ? <ThreadListItemPrimitive.Unarchive asChild><ThreadListItemMorePrimitive.Item className={menuItem}>
          <RotateCcwIcon />恢复</ThreadListItemMorePrimitive.Item></ThreadListItemPrimitive.Unarchive>
          : <ThreadListItemPrimitive.Archive asChild><ThreadListItemMorePrimitive.Item className={menuItem}>
            <ArchiveIcon />归档</ThreadListItemMorePrimitive.Item></ThreadListItemPrimitive.Archive>}
        <ThreadListItemMorePrimitive.Separator className="my-1 h-px bg-border" />
        <ThreadListItemMorePrimitive.Item className={menuItem + " text-destructive"} onSelect={() => onEdit(row, "delete")}>
          <Trash2Icon />删除
        </ThreadListItemMorePrimitive.Item>
      </ThreadListItemMorePrimitive.Content>
    </ThreadListItemMorePrimitive.Root>}
  </ThreadListItemPrimitive.Root>;
}

function ThreadManagement({ edit, onClose, restoreFocus }: {
  edit: { row: ThreadListRow; action: "rename" | "delete" } | undefined;
  onClose: () => void; restoreFocus: () => void;
}) {
  const aui = useAui();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const close = () => { setError(""); onClose(); };
  const focus = (event: Event) => { event.preventDefault(); restoreFocus(); };
  return <>
    <Dialog open={edit?.action === "rename"} onOpenChange={open => { if (!open && !pending.current) close(); }}>
      <DialogContent showClose={!busy} onCloseAutoFocus={focus}>
        <DialogHeader><DialogTitle>重命名线程</DialogTitle>
          <DialogDescription>新名称会显示在私聊历史中。</DialogDescription></DialogHeader>
        {edit && <form className="grid gap-4" onSubmit={async event => {
          event.preventDefault();
          if (pending.current) return;
          const title = new FormData(event.currentTarget).get("title");
          pending.current = true;
          setBusy(true);
          setError("");
          try { await aui.threads.item({ id: edit.row.id }).rename(String(title)); close(); }
          catch (error) { setError(message(error)); }
          finally { pending.current = false; setBusy(false); }
        }}>
          <Label className="field">线程名称<Input name="title" required maxLength={80} defaultValue={edit.row.name} /></Label>
          {error && <p className="error" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "正在保存…" : "保存名称"}</Button>
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={edit?.action === "delete"} title="删除线程" description={`你将无法再打开「${edit?.row.name ?? ""}」及其消息。`}
      confirm="确认删除线程" onClose={close}
      onCloseAutoFocus={focus} onConfirm={async () => { if (edit) await aui.threads.item({ id: edit.row.id }).delete(); }} />
  </>;
}

export function ThreadHistoryList({ rows, active, actor, title, onOpen, onNew, onChange, children }: {
  rows: ThreadListRow[]; active?: string; actor?: string; title: string; onOpen: (id: string) => void;
  onNew?: () => void; onChange: (id: string, change: ThreadChange) => Promise<void>; children?: ReactNode;
}) {
  const [edit, setEdit] = useState<{ row: ThreadListRow; action: "rename" | "delete" }>();
  const editedId = useRef<string | undefined>(undefined);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const onError = (error: unknown) => setError(message(error));
  const change = (id: string, action: ThreadChange) => {
    setError("");
    return onChange(id, action);
  };
  const runtime = useExternalStoreRuntime<ThreadMessage>({
    messages: noMessages, onNew: async () => {},
    adapters: { threadList: {
      threadId: active && rows.some(row => row.id === active) ? active : undefined,
      threads: rows.filter(row => !row.archived).map(row => ({ id: row.id, title: row.name, status: "regular" })),
      archivedThreads: rows.filter(row => row.archived).map(row => ({ id: row.id, title: row.name, status: "archived" })),
      onSwitchToThread: onOpen, onSwitchToNewThread: onNew,
      onRename: (id, name) => change(id, { action: "rename", name }),
      onArchive: id => change(id, { action: "archive" }).catch(onError),
      onUnarchive: id => change(id, { action: "restore" }).catch(onError),
      onDelete: id => change(id, { action: "delete" }),
    } },
  });
  const byId = new Map(rows.map(row => [row.id, row]));
  const openEditor = (row: ThreadListRow, action: "rename" | "delete") => {
    editedId.current = row.id;
    setEdit({ row, action });
  };
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadListPrimitive.Root ref={list} className="grid min-w-0 gap-1" aria-label={title}>
      {onNew && <div className="flex flex-wrap items-center justify-between gap-1 px-1 py-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        <ThreadListPrimitive.New asChild><Button data-thread-list-new type="button" size="sm" variant="outline"
          className="min-h-10 px-2 max-md:min-h-11"><PlusIcon />新建线程</Button></ThreadListPrimitive.New>
      </div>}
      {error && <p role="alert" className="error px-2">{error}</p>}
      {children}
      <ThreadListPrimitive.Items>{({ threadListItem }) => {
        const row = byId.get(threadListItem.id);
        return row && <ThreadRow row={row} actor={actor} onEdit={openEditor} />;
      }}</ThreadListPrimitive.Items>
      {onNew && !rows.some(row => !row.archived) && <p className="px-2 py-1 text-xs text-muted-foreground">暂无线程</p>}
      {rows.some(row => row.archived) && <details className="px-1 py-1">
        <summary className="min-h-8 cursor-pointer content-center rounded-sm px-1 text-xs text-muted-foreground">已归档</summary>
        <ThreadListPrimitive.Items archived>{({ threadListItem }) => {
          const row = byId.get(threadListItem.id);
          return row && <ThreadRow row={row} actor={actor} onEdit={openEditor} />;
        }}</ThreadListPrimitive.Items>
      </details>}
    </ThreadListPrimitive.Root>
    <ThreadManagement edit={edit} onClose={() => setEdit(undefined)} restoreFocus={() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-thread-id="${editedId.current}"] button:last-child`);
      (row ?? document.querySelector<HTMLElement>("[data-chat-search]") ?? list.current?.querySelector<HTMLElement>("[data-thread-list-new]"))?.focus();
    }} />
  </AssistantRuntimeProvider>;
}
