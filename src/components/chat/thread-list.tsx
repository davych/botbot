"use client";

import { useState, type ReactNode } from "react";
import { AssistantRuntimeProvider, ThreadListItemMorePrimitive, ThreadListItemPrimitive,
  ThreadListPrimitive, useAui, useExternalStoreRuntime, type ThreadMessage } from "@assistant-ui/react";
import { ArchiveIcon, EllipsisIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { message } from "../api";

export type ThreadChange = { action: "rename"; name: string } | { action: "archive" | "restore" | "delete" };
const noMessages = [] as const;
const time = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
          <time className="shrink-0 tabular-nums" dateTime={row.lastAt}>{time.format(new Date(row.lastAt))}</time>
        </span>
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

function ChangeSheet({ edit, onClose, onError }: {
  edit: { row: ThreadListRow; action: "rename" | "delete" } | undefined;
  onClose: () => void; onError: (error: unknown) => void;
}) {
  const aui = useAui();
  const [busy, setBusy] = useState(false);
  const rename = edit?.action === "rename";
  return <Sheet open={Boolean(edit)} onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <SheetContent side="bottom" className="mx-auto max-w-md gap-0 sm:rounded-t-lg" onCloseAutoFocus={event => {
      event.preventDefault();
      const row = document.querySelector<HTMLElement>(`[data-thread-id="${edit?.row.id}"] button`);
      (row ?? document.querySelector<HTMLElement>("[data-thread-list-new]"))?.focus();
    }}>
      <SheetHeader>
        <SheetTitle>{rename ? "重命名线程" : "删除线程"}</SheetTitle>
        <SheetDescription>{rename ? "新名称会显示在历史列表中。" : `确认删除「${edit?.row.name ?? ""}」及其消息？`}</SheetDescription>
      </SheetHeader>
      {edit && <form className="grid gap-4 px-4 pb-5" onSubmit={async event => {
        event.preventDefault();
        const title = new FormData(event.currentTarget).get("title");
        const item = aui.threads.item({ id: edit.row.id });
        setBusy(true);
        try {
          if (rename) await item.rename(String(title));
          else await item.delete();
          onClose();
        } catch (error) { onError(error); }
        finally { setBusy(false); }
      }}>
        {rename && <Label className="field">线程名称<Input name="title" required maxLength={80} defaultValue={edit.row.name} /></Label>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="submit" variant={rename ? "default" : "destructive"} disabled={busy}>
            {busy ? "处理中…" : rename ? "保存名称" : "确认删除线程"}
          </Button>
        </div>
      </form>}
    </SheetContent>
  </Sheet>;
}

export function ThreadHistoryList({ rows, active, actor, title, onOpen, onNew, onChange, children }: {
  rows: ThreadListRow[]; active?: string; actor?: string; title: string; onOpen: (id: string) => void;
  onNew: () => void; onChange: (id: string, change: ThreadChange) => Promise<void>; children?: ReactNode;
}) {
  const [edit, setEdit] = useState<{ row: ThreadListRow; action: "rename" | "delete" }>();
  const [error, setError] = useState("");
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
  const openEditor = (row: ThreadListRow, action: "rename" | "delete") => setEdit({ row, action });
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadListPrimitive.Root className="grid min-w-0 gap-1" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-1 px-1 py-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        <ThreadListPrimitive.New asChild><Button data-thread-list-new type="button" size="sm" variant="outline"
          className="min-h-10 px-2 max-md:min-h-11"><PlusIcon />新建线程</Button></ThreadListPrimitive.New>
      </div>
      {error && <p role="alert" className="error px-2">{error}</p>}
      {children}
      <ThreadListPrimitive.Items>{({ threadListItem }) => {
        const row = byId.get(threadListItem.id);
        return row && <ThreadRow row={row} actor={actor} onEdit={openEditor} />;
      }}</ThreadListPrimitive.Items>
      {!rows.some(row => !row.archived) && <p className="px-2 py-1 text-xs text-muted-foreground">暂无线程</p>}
      {rows.some(row => row.archived) && <details className="px-1 py-1">
        <summary className="min-h-8 cursor-pointer content-center rounded-sm px-1 text-xs text-muted-foreground">已归档</summary>
        <ThreadListPrimitive.Items archived>{({ threadListItem }) => {
          const row = byId.get(threadListItem.id);
          return row && <ThreadRow row={row} actor={actor} onEdit={openEditor} />;
        }}</ThreadListPrimitive.Items>
      </details>}
    </ThreadListPrimitive.Root>
    <ChangeSheet edit={edit} onClose={() => setEdit(undefined)} onError={onError} />
  </AssistantRuntimeProvider>;
}
