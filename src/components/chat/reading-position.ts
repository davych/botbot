"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { History } from "./assistant-messages";

type ReadingPosition = {
  top: number;
  messageId?: string;
  seq?: number;
  offset?: number;
  seenThrough?: number;
};

export function readingPositionKey(actorId: string, threadId: string) {
  return `botbot.reading.${actorId}.${threadId}`;
}

export function readPosition(key: string): ReadingPosition | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as ReadingPosition | number | null;
    // Read pixel-only checkpoints saved by earlier builds.
    if (typeof saved === "number" && saved > 0) return { top: saved };
    if (saved && typeof saved === "object" && Number.isFinite(saved.top)) return saved;
  } catch { /* The browser can restrict storage. */ }
}

function savePosition(key: string, position?: ReadingPosition) {
  try {
    if (position) sessionStorage.setItem(key, JSON.stringify(position));
    else sessionStorage.removeItem(key);
  } catch { /* The browser can restrict storage. */ }
}

function messageAtOffset(view: HTMLElement, position: ReadingPosition) {
  if (!position.messageId) return false;
  const node = view.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(position.messageId)}"]`);
  if (!node) return false;
  const offset = Math.max(-node.offsetHeight + 1, position.offset ?? 0);
  view.scrollTop += node.getBoundingClientRect().top - view.getBoundingClientRect().top - offset;
  return true;
}

function visiblePosition(view: HTMLElement, history: History[], seenThrough: number): ReadingPosition {
  const { top, bottom } = view.getBoundingClientRect();
  for (const node of view.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const bounds = node.getBoundingClientRect();
    if (bounds.top >= bottom) break;
    if (bounds.bottom <= top) continue;
    const row = history.find(message => message.id === node.dataset.messageId);
    if (row) return { top: view.scrollTop, messageId: row.id, seq: row.seq, offset: bounds.top - top, seenThrough };
  }
  return { top: view.scrollTop, seenThrough };
}

export function useThreadReading(key: string, history: History[], focus?: string, hasEarlier?: boolean, fetchEarlier?: () => Promise<void>) {
  const viewport = useRef<HTMLDivElement>(null);
  const [saved] = useState(() => readPosition(key));
  const [reading, setReading] = useState(Boolean(saved));
  const [lastSeen, setLastSeen] = useState(() => saved?.seenThrough ?? history.at(-1)?.seq ?? 0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const reader = useRef(saved);
  const restore = useRef(saved);
  const attemptedPage = useRef<string | undefined>(undefined);
  const prepend = useRef<{ firstId?: string; position: ReadingPosition } | null>(null);
  const previousFocus = useRef(focus);
  const returnToLatest = useRef(false);
  const gestureUntil = useRef(0);
  const newest = history.at(-1)?.seq ?? 0;
  const first = history[0];

  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;
    if (previousFocus.current && !focus) restore.current = reader.current;
    previousFocus.current = focus;
    if (prepend.current && prepend.current.firstId !== first?.id) {
      gestureUntil.current = 0;
      messageAtOffset(view, prepend.current.position);
      prepend.current = null;
    }
    const position = restore.current;
    if (focus || !position) return;
    if (position.seq && first?.seq && position.seq < first.seq && hasEarlier && fetchEarlier) {
      if (attemptedPage.current !== first.id) {
        attemptedPage.current = first.id;
        void fetchEarlier();
      }
      return;
    }
    const apply = () => {
      gestureUntil.current = 0;
      if (!messageAtOffset(view, position)) view.scrollTop = position.top;
      restore.current = undefined;
    };
    if (!position.messageId || view.querySelector(`[data-message-id="${CSS.escape(position.messageId)}"]`)) apply();
    else {
      // Assistant UI can mount its message nodes after the viewport's layout effect.
      const frame = requestAnimationFrame(apply);
      return () => cancelAnimationFrame(frame);
    }
  }, [fetchEarlier, first, focus, hasEarlier]);

  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    if (!focus) {
      if (!returnToLatest.current) return;
      returnToLatest.current = false;
      const frame = requestAnimationFrame(() => { view.scrollTop = view.scrollHeight; });
      return () => cancelAnimationFrame(frame);
    }
    const node = view.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focus)}"]`);
    if (!node) return;
    const frame = requestAnimationFrame(() => {
      gestureUntil.current = 0;
      node.scrollIntoView({ block: "center" });
      node.focus({ preventScroll: true });
      node.dataset.searchHit = "true";
    });
    const timer = setTimeout(() => { delete node.dataset.searchHit; }, 2500);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); delete node.dataset.searchHit; };
  }, [focus]);

  function noteScroll(duration = 350) {
    gestureUntil.current = performance.now() + duration;
  }

  async function loadEarlier() {
    const view = viewport.current;
    if (!view || !hasEarlier || !fetchEarlier || loadingEarlier || prepend.current) return;
    const position = visiblePosition(view, history, lastSeen);
    prepend.current = { firstId: first?.id, position };
    setLoadingEarlier(true);
    try { await fetchEarlier(); }
    finally {
      setLoadingEarlier(false);
      requestAnimationFrame(() => { prepend.current = null; });
    }
  }

  function handleScroll(view: HTMLDivElement) {
    if (!view.clientHeight || performance.now() > gestureUntil.current) return;
    const away = view.scrollHeight - view.scrollTop - view.clientHeight >= 40;
    setReading(away);
    if (focus) return;
    const seenThrough = reading && away ? lastSeen : newest;
    setLastSeen(seenThrough);
    reader.current = away ? visiblePosition(view, history, seenThrough) : undefined;
    restore.current = undefined;
    savePosition(key, reader.current);
    if (away && view.scrollTop < 20) void loadEarlier();
  }

  function latest(onViewLatest?: () => void) {
    reader.current = restore.current = undefined;
    gestureUntil.current = 0;
    savePosition(key);
    setReading(false);
    setLastSeen(newest);
    if (focus) {
      returnToLatest.current = true;
      onViewLatest?.();
    } else if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }

  return { viewport, reading, loadingEarlier, loadEarlier, noteScroll, handleScroll, latest,
    newMessages: reading ? history.filter(row => (row.seq ?? 0) > lastSeen).length : 0 };
}
