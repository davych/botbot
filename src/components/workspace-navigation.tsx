"use client";

import type { ComponentProps } from "react";

export function openWorkspace(href: string, replace = false) {
  // Workspace views share one server page and fetch their own data.
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
}

export function WorkspaceLink({ href, onNavigate, onClick, ...props }: ComponentProps<"a"> & { href: string; onNavigate?: () => void }) {
  return <a {...props} href={href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || (event.currentTarget.target && event.currentTarget.target !== "_self")) return;
    event.preventDefault();
    onNavigate?.();
    openWorkspace(href);
  }} />;
}
