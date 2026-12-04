"use client";

import { useRef, useState } from "react";
import { AssistantRuntimeProvider, ThreadListItemMorePrimitive, ThreadListItemPrimitive,
  ThreadListPrimitive, useAui, useExternalStoreRuntime, type ThreadMessage } from "@assistant-ui/react";
import { ArchiveIcon, EllipsisIcon, PencilIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { message } from "../api";
import { ConfirmDialog } from "../confirm-dialog";

export type ThreadChange = { action: "rename"; name: string } | { action: "archive" | "restore" | "delete" };
const noMessages = [] as const;
const menuItem = "flex min-h-9 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent [&_svg]:size-4";

function ThreadRow({ row, onEdit }: {
  row: ThreadListRow; onEdit: (row: ThreadListRow, action: "rename" | "delete") => void;
}) {
  return <ThreadListItemPrimitive.Root data-thread-id={row.id}
    className="rail-thread group flex min-w-0 items-center gap-0.5 rounded-md">
    <ThreadListItemPrimitive.Trigger aria-label={row.name} title={row.name}
      aria-describedby={row.unread ? "unread-" + row.id : undefined}
      className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring max-md:min-h-11">
      <span className="truncate text-sm"><ThreadListItemPrimitive.Title fallback="新对话" /></span>
      {row.unread && <span className="size-1.5 shrink-0 rounded-full bg-current" data-unread><span id={"unread-" + row.id} className="sr-only">未读</span></span>}
    </ThreadListItemPrimitive.Trigger>
    {row.canManage && <ThreadListItemMorePrimitive.Root sharedFocusGroup>
      <ThreadListItemMorePrimitive.Trigger asChild>
        <Button type="button" variant="ghost" size="icon" className="rail-control size-11 shrink-0 md:size-8"
          aria-label={"对话选项 · " + row.name}><EllipsisIcon /></Button>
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

export function ThreadHistoryList({ rows, active, title, onOpen, onChange }: {
  rows: ThreadListRow[]; active?: string; title: string; onOpen: (id: string) => void;
  onChange: (id: string, change: ThreadChange) => Promise<void>;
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
      onSwitchToThread: onOpen,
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
      {error && <p role="alert" className="px-2 text-sm text-rose-200">{error}</p>}
      <ThreadListPrimitive.Items>{({ threadListItem }) => {
        const row = byId.get(threadListItem.id);
        return row && <ThreadRow row={row} onEdit={openEditor} />;
      }}</ThreadListPrimitive.Items>
      {rows.some(row => row.archived) && <details className="px-1 py-1">
        <summary className="nav-detail min-h-9 cursor-pointer content-center rounded-sm px-1 text-sm max-md:min-h-11">已归档</summary>
        <ThreadListPrimitive.Items archived>{({ threadListItem }) => {
          const row = byId.get(threadListItem.id);
          return row && <ThreadRow row={row} onEdit={openEditor} />;
        }}</ThreadListPrimitive.Items>
      </details>}
    </ThreadListPrimitive.Root>
    <ThreadManagement edit={edit} onClose={() => setEdit(undefined)} restoreFocus={() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-thread-id="${editedId.current}"] button:last-child`);
      (row ?? list.current?.querySelector<HTMLElement>("button, summary"))?.focus();
    }} />
  </AssistantRuntimeProvider>;
}
