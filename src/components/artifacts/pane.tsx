"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

export function ArtifactPane({ docked, title, subtitle, closeLabel, bodyLabel, onClose, action, controls, children }: {
  docked: boolean; title: string; subtitle?: string; closeLabel: string; bodyLabel: string; onClose: () => void;
  action?: ReactNode; controls?: ReactNode; children: ReactNode;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (docked) heading.current?.focus({ preventScroll: true });
  }, [docked]);

  const titleClass = "line-clamp-2 rounded-sm text-base font-semibold wrap-anywhere focus-visible:outline-2";
  const body = <>
    {controls && <div className="shrink-0 border-t px-4 py-2.5">{controls}</div>}
    <div className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain border-t bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2"
      tabIndex={0} role="region" aria-label={bodyLabel}>
      {children}
    </div>
  </>;

  if (docked) return <aside id="thread-artifacts" aria-labelledby={titleId}
    className="flex min-h-0 min-w-0 grow-0 basis-[52%] flex-col border-l bg-background"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.fullscreenElement) {
        event.preventDefault();
        onClose();
      }
    }}>
    <header className="flex min-h-16 shrink-0 items-center gap-1 px-4 py-2">
      <div className="min-w-0 flex-1">
        <h2 ref={heading} id={titleId} tabIndex={-1} className={titleClass}>{title}</h2>
        {subtitle && <p className="truncate text-xs text-muted-foreground" title={subtitle}>{subtitle}</p>}
      </div>
      {action}
      <Button type="button" variant="ghost" size="icon" aria-label={closeLabel} title={closeLabel} onClick={onClose}><XIcon /></Button>
    </header>
    {body}
  </aside>;

  return <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent id="thread-artifacts" showCloseButton={false} side="right" aria-describedby={undefined}
      className="h-dvh w-full gap-0 border-l-0 data-[state=open]:duration-200 sm:max-w-2xl sm:border-l"
      onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus({ preventScroll: true }); }}
      onCloseAutoFocus={event => event.preventDefault()}>
      <header className="shrink-0 px-4 pt-1 pb-3">
        <div className="-ml-2 flex items-center justify-between">
          <Button type="button" variant="ghost" className="min-h-11" onClick={onClose}><ArrowLeftIcon />返回会话</Button>
          {action}
        </div>
        <SheetTitle ref={heading} tabIndex={-1} className={titleClass}>{title}</SheetTitle>
        {subtitle && <p className="truncate text-xs text-muted-foreground" title={subtitle}>{subtitle}</p>}
      </header>
      {body}
    </SheetContent>
  </Sheet>;
}
