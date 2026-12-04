"use client";

import { useRef, useState, type PointerEvent } from "react";
import { GripVerticalIcon } from "lucide-react";

export const replyWidthMin = 324;
const replyWidthMax = 720;
const defaultWidth = 444;
const channelWidthMin = 328;
const separatorWidth = 12;
const widthKey = "botbot.reply-width";

export function useReplyWidth(available: number) {
  const [preferred, setPreferred] = useState(() => {
    try { return Number(localStorage.getItem(widthKey)) || defaultWidth; }
    catch { return defaultWidth; }
  });
  const max = Math.max(replyWidthMin, Math.min(replyWidthMax, Math.floor(available) - channelWidthMin - separatorWidth));
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(replyWidthMin, value)));
  return {
    width: clamp(preferred), max,
    setWidth(value: number, save = false) {
      const next = clamp(value);
      setPreferred(next);
      if (save) {
        try { localStorage.setItem(widthKey, String(next)); } catch { /* The current conversation still keeps the new width. */ }
      }
    },
  };
}

export function ReplyResize({ width, max, setWidth }: ReturnType<typeof useReplyWidth>) {
  const drag = useRef<{ id: number; x: number; start: number; last: number }>(null);
  const [dragging, setDragging] = useState(false);
  function finish(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    setWidth(drag.current.last, true);
    drag.current = null;
    setDragging(false);
  }
  return <div role="separator" aria-label="调整回复线程宽度" aria-orientation="vertical" aria-controls="reply-thread"
    aria-valuemin={replyWidthMin} aria-valuemax={max} aria-valuenow={width} aria-valuetext={`${width} 像素`}
    tabIndex={0} data-dragging={dragging || undefined} className="reply-resize hidden shrink-0 lg:grid"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || drag.current) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, start: width, last: width };
      setDragging(true);
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (current?.id !== event.pointerId) return;
      current.last = current.start + current.x - event.clientX;
      setWidth(current.last);
    }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onKeyDown={event => {
      const step = event.shiftKey ? 64 : 16;
      const targets: Record<string, number> = { ArrowLeft: width + step, ArrowRight: width - step, Home: replyWidthMin, End: max };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      setWidth(targets[event.key], true);
    }}>
    <GripVerticalIcon aria-hidden="true" />
  </div>;
}
