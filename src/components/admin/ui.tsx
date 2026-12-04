"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { AlertCircleIcon, CheckCircle2Icon, ChevronRightIcon, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { message } from "../api";

export type AdminModuleProps = { id: string; title: string; description: string };

export function AdminModule({ id, title, description, action, children }: AdminModuleProps & {
  action?: ReactNode; children: ReactNode;
}) {
  return <section id={id} aria-labelledby="admin-module-title" className="grid min-w-0 gap-6">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 space-y-2">
        <h1 id="admin-module-title" tabIndex={-1} className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
    {children}
  </section>;
}

const listColumns = "grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 px-3 sm:px-4 @2xl:grid-cols-[2.5rem_minmax(0,1fr)_minmax(8.5rem,0.42fr)_6.5rem_1rem]";

export function AdminList({ label, detailLabel, children }: { label: string; detailLabel: string; children: ReactNode }) {
  return <div className="@container min-w-0 rounded-xl border bg-card">
    <div aria-hidden="true" className={cn(listColumns, "hidden rounded-t-xl border-b bg-muted/50 py-2.5 text-xs font-medium text-muted-foreground @2xl:grid")}>
      <span className="col-span-2">名称</span><span>{detailLabel}</span><span>状态</span>
    </div>
    <ul role="list" aria-label={label} className="divide-y">{children}</ul>
  </div>;
}

export function AdminRow({ icon: Icon, name, summary, detail, status, onOpen }: {
  icon: LucideIcon; name: string; summary: string; detail: ReactNode; status: ReactNode;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  const id = useId();
  return <li className="min-w-0 first:rounded-t-xl last:rounded-b-xl @2xl:first:rounded-t-none">
    <button type="button" aria-labelledby={id} aria-describedby={`${id}-summary ${id}-detail ${id}-status`}
      className={cn(listColumns, "group w-full min-w-0 gap-y-1 rounded-[inherit] py-3.5 text-left outline-none transition-colors hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset")}
      onClick={event => onOpen(event.currentTarget)}>
      <span className="row-span-2 grid size-10 place-items-center rounded-lg border bg-background text-muted-foreground group-hover:text-primary @2xl:row-span-1">
        <Icon aria-hidden="true" className="size-[1.125rem]" />
      </span>
      <span className="col-start-2 row-start-1 grid min-w-0 gap-0.5">
        <span id={id} className="line-clamp-2 text-sm leading-snug font-medium wrap-anywhere" title={name}>{name}</span>
        <span id={`${id}-summary`} className="line-clamp-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere @2xl:line-clamp-1" title={summary}>{summary}</span>
      </span>
      <span id={`${id}-detail`} className="col-start-2 row-start-2 flex min-w-0 flex-wrap gap-x-2 text-xs leading-relaxed text-muted-foreground @2xl:col-start-3 @2xl:row-start-1 @2xl:flex-col @2xl:pr-2">{detail}</span>
      <span id={`${id}-status`} className="col-start-3 row-span-2 row-start-1 @2xl:col-start-4 @2xl:row-span-1">{status}</span>
      <ChevronRightIcon aria-hidden="true" className="col-start-4 row-span-2 row-start-1 size-4 text-muted-foreground @2xl:col-start-5 @2xl:row-span-1" />
    </button>
  </li>;
}

export function AdminStatus({ active, children }: { active: boolean; children: ReactNode }) {
  return <Badge variant={active ? "secondary" : "outline"} className={cn(!active && "text-muted-foreground")}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{children}
  </Badge>;
}

export function AdminEmpty({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center">
    <Icon aria-hidden="true" className="mb-1 size-5 text-muted-foreground" />
    <p className="text-sm font-medium">{title}</p>
    <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</p>
  </div>;
}

export type AdminFeedback = { text: string; error?: boolean };

export function AdminNotice({ feedback }: { feedback?: AdminFeedback }) {
  if (!feedback) return null;
  return <Alert role={feedback.error ? "alert" : "status"} variant={feedback.error ? "destructive" : "default"} className="min-w-0 wrap-anywhere">
    {feedback.error ? <AlertCircleIcon /> : <CheckCircle2Icon className="text-[var(--chat-bot-ink)]" />}
    <AlertDescription className={cn(feedback.error ? "text-destructive" : "text-foreground")}>{feedback.text}</AlertDescription>
  </Alert>;
}

export function AdminLoading({ loading, error, retry }: { loading: boolean; error?: string; retry: () => Promise<void> }) {
  if (error) return <div className="grid justify-items-start gap-2">
    <AdminNotice feedback={{ text: "读取配置失败。" + error, error: true }} />
    <Button type="button" variant="outline" onClick={() => void retry()}>重试加载</Button>
  </div>;
  if (!loading) return null;
  return <div className="grid gap-1" role="status" aria-label="正在加载配置">
    <Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" />
  </div>;
}

export function useAdminData<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const active = useRef(false);
  const request = useRef<AbortController>(null);
  const reload = useCallback(async () => {
    if (!active.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setLoading(true);
    try {
      const latest = await read(controller.signal);
      if (!controller.signal.aborted) setData(latest);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [read]);
  useEffect(() => {
    active.current = true;
    void Promise.resolve().then(reload);
    return () => { active.current = false; request.current?.abort(); };
  }, [reload]);
  return { data, error, loading, reload };
}

export function useAdminAction() {
  const [busy, setBusy] = useState<string>();
  const [feedback, setFeedback] = useState<AdminFeedback>();
  const pending = useRef(false);
  async function run(action: string, execute: () => Promise<string>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setFeedback(undefined);
    try { setFeedback({ text: await execute() }); }
    catch (error) { setFeedback({ text: message(error), error: true }); }
    finally { pending.current = false; setBusy(undefined); }
  }
  return { busy, feedback, clear: () => setFeedback(undefined), run };
}

export function AdminSheet({ open, onClose, opener, title, description, view, busy, children }: {
  open: boolean; onClose: () => void; opener: RefObject<HTMLButtonElement | null>; title: string; description: ReactNode;
  view?: string; busy?: boolean; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const focusContent = useCallback(() => {
    const initial = heading.current?.closest("[data-slot=sheet-content]")?.querySelector<HTMLElement>("[data-admin-focus]");
    (initial ?? heading.current)?.focus({ preventScroll: true });
  }, []);
  useEffect(() => { if (open) focusContent(); }, [open, view, focusContent]);
  return <Sheet open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <SheetContent showCloseButton={!busy} className="w-full gap-0 border-l-0 sm:max-w-[38rem] sm:border-l data-[state=closed]:duration-200 data-[state=open]:duration-200 motion-reduce:animate-none"
      onOpenAutoFocus={event => { event.preventDefault(); focusContent(); }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const target = opener.current?.isConnected ? opener.current : document.getElementById("admin-module-title");
        target?.focus({ preventScroll: true });
      }}>
      <SheetHeader className="gap-1.5 border-b px-4 py-4 pr-14 sm:px-6 sm:pr-14">
        <SheetTitle ref={heading} tabIndex={-1} className="text-xl leading-snug wrap-anywhere focus:outline-none">{title}</SheetTitle>
        <SheetDescription className="leading-relaxed wrap-anywhere">{description}</SheetDescription>
      </SheetHeader>
      {children}
    </SheetContent>
  </Sheet>;
}

export function AdminSheetBody({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-5 [overflow-anchor:none] sm:px-6">{children}</div>;
}

export function AdminSheetActions({ children, feedback }: { children: ReactNode; feedback?: AdminFeedback }) {
  return <SheetFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t bg-card px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] sm:px-6">
    {feedback && <div className="w-full"><AdminNotice feedback={feedback} /></div>}
    {children}
  </SheetFooter>;
}

export const adminField = "grid min-w-0 gap-2 leading-normal [&_[data-slot=native-select-wrapper]]:w-full [&_[data-slot=input]]:h-10 [&_[data-slot=native-select]]:h-10";
export const adminFields = "grid min-w-0 gap-4 sm:grid-cols-2";
export const adminCheck = "flex min-h-8 items-center gap-2 leading-normal";

export function FieldHint({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className="text-xs leading-relaxed font-normal text-muted-foreground">{children}</p>;
}

export function AddResourceButton({ onOpen, children, disabled }: {
  onOpen: (trigger: HTMLButtonElement) => void; children: ReactNode; disabled?: boolean;
}) {
  return <Button onClick={event => onOpen(event.currentTarget)} disabled={disabled} type="button" className="min-h-10 max-sm:min-h-11">{children}</Button>;
}
