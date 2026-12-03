"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { AuiIf, ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { CornerDownLeftIcon, ListEndIcon, MicIcon, MicOffIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChannelBot } from "../channels";

export const chatPrompts = [
  { title: "总结", prompt: "请总结这段对话的要点，列出尚未确认的问题。" },
  { title: "列出待办", prompt: "请根据对话列出待办事项、负责人和截止时间。" },
  { title: "梳理方案", prompt: "请给出三个可执行的方案，说明各自的成本和下一步。" },
] as const;

type Quote = { messageId: string; text: string };
type Choice = { id: string; title: string; text: string };

function findTrigger(text: string, cursor: number) {
  const found = /(?:^|\s)([@/])([^@/\n\t]{0,48})$/u.exec(text.slice(0, cursor));
  if (!found || found[2].endsWith("  ")) return;
  return { kind: found[1], query: found[2].trim().toLowerCase(), from: cursor - found[1].length - found[2].length };
}

export function ComposerInput({ composer, channel, bots, text, hidden, pending, paused, blocked, canQueue, dictation, placeholder, statusId,
  quote, onQuote, onEdit, onSend, onFiles, status, children }: {
  composer: Ref<HTMLTextAreaElement>; channel: boolean; bots: ChannelBot[]; text: string; hidden: boolean;
  pending: boolean; paused: boolean; blocked: boolean; canQueue: boolean; dictation: boolean;
  placeholder?: string; statusId: string; quote?: Quote; onQuote: (quote?: Quote) => void; onEdit: (text: string) => void;
  onSend: (queue: boolean) => void; onFiles: (files: File[]) => void; status?: ReactNode; children: ReactNode;
}) {
  const aui = useAui();
  const composedText = useAuiState(state => state.composer.text);
  const selection = useAuiState(state => state.composer.quote);
  const listening = useAuiState(state => state.composer.dictation != null);
  const lastText = useRef("");
  const lastQuote = useRef<Quote>(undefined);
  const onUpdate = useRef({ onEdit, onQuote });
  const [cursor, setCursor] = useState(0);
  const [choiceIndex, setChoiceIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const listId = useId();
  const trigger = !dismissed ? findTrigger(text, cursor) : undefined;
  const choices: Choice[] = trigger?.kind === "@" && channel
    ? bots.filter(bot => bot.name.toLowerCase().includes(trigger.query)).slice(0, 8)
      .map(bot => ({ id: bot.id, title: "@" + bot.name, text: "@" + bot.name + " " }))
    : trigger?.kind === "/" ? chatPrompts.filter(prompt => prompt.title.includes(trigger.query))
      .map(prompt => ({ id: prompt.title, title: "/" + prompt.title, text: prompt.prompt })) : [];
  const choice = choices.length ? Math.min(choiceIndex, choices.length - 1) : 0;
  const canSend = Boolean(text.trim()) && !blocked && !pending;

  useEffect(() => { onUpdate.current = { onEdit, onQuote }; }, [onEdit, onQuote]);
  useEffect(() => {
    lastText.current = text;
    if (aui.composer().getState().text !== text) aui.composer().setText(text);
  }, [aui, text]);
  useEffect(() => {
    const latest = aui.composer().getState().text;
    if (latest !== lastText.current && latest === composedText) {
      lastText.current = latest;
      onUpdate.current.onEdit(latest);
    }
  }, [aui, composedText]);
  useEffect(() => {
    lastQuote.current = quote;
    aui.composer().setQuote(quote);
  }, [aui, quote]);
  useEffect(() => {
    const current = aui.composer().getState().quote ?? undefined;
    if (current?.text !== lastQuote.current?.text || current?.messageId !== lastQuote.current?.messageId) {
      const valid = current && /^[0-9a-f-]{36}$/i.test(current.messageId)
        ? { messageId: current.messageId, text: current.text.slice(0, 2000) } : undefined;
      lastQuote.current = valid;
      onUpdate.current.onQuote(valid);
    }
  }, [aui, selection]);

  function choose(option: Choice) {
    if (!trigger) return;
    const next = (text.slice(0, trigger.from) + option.text + text.slice(cursor)).slice(0, 16_000);
    setCursor(trigger.from + option.text.length);
    setDismissed(true);
    onEdit(next);
  }
  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (choices.length) {
      if (event.key === "Escape") { event.preventDefault(); setDismissed(true); return; }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setChoiceIndex((choice + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        choose(choices[choice]);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey || window.matchMedia("(pointer: coarse) and (not (any-pointer: fine))").matches) return;
    event.preventDefault();
    if (!paused && canSend && !event.repeat) event.currentTarget.form?.requestSubmit();
  }

  return <ComposerPrimitive.Root hidden={hidden}
    className={hidden ? "hidden" : `relative grid min-w-0 gap-2 rounded-lg border bg-background p-2.5 focus-within:border-ring ${dragging ? "ring-2 ring-ring" : ""}`}
    onSubmit={event => {
      event.preventDefault();
      if (!hidden && !paused && canSend) onSend(false);
    }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    }}
    onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    }}
    onDrop={event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      setDragging(false);
      onFiles(Array.from(event.dataTransfer.files));
    }}>
    {status}
    {children}
    <ComposerPrimitive.Quote className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs">
      <ComposerPrimitive.QuoteText className="line-clamp-2 min-w-0 flex-1 break-words" />
      <ComposerPrimitive.QuoteDismiss asChild><Button type="button" variant="ghost" size="icon-xs" aria-label="移除引用消息"><XIcon /></Button></ComposerPrimitive.QuoteDismiss>
    </ComposerPrimitive.Quote>
    <AuiIf condition={state => state.composer.dictation != null}><ComposerPrimitive.DictationTranscript className="text-xs text-muted-foreground" /></AuiIf>
    <div className="relative flex min-w-0 items-end gap-2">
      {choices.length > 0 && <ul id={listId} role="listbox" aria-label={trigger?.kind === "@" ? "可提及的 Bot" : "斜杠命令"}
        className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-52 overflow-auto rounded-md border bg-popover p-1 shadow-md">
        {choices.map((option, index) => <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={choice === index}
          className="min-h-10 cursor-pointer content-center rounded-sm px-2 text-sm aria-selected:bg-accent"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>{option.title}</li>)}
      </ul>}
      <ComposerPrimitive.Input asChild submitMode="none" unstable_focusOnRunStart={false}>
        <Textarea ref={composer} aria-label="消息" aria-autocomplete="list" aria-controls={choices.length ? listId : undefined}
          aria-activedescendant={choices.length ? `${listId}-${choice}` : undefined} aria-describedby={statusId}
          className="max-h-[min(10rem,30dvh)] min-h-12 min-w-0 resize-none overflow-y-auto border-0 shadow-none focus-visible:ring-1"
          placeholder={placeholder ?? (channel ? "发送消息给频道…" : "输入消息…")} rows={2} maxLength={16000} onChange={event => {
            setDismissed(false);
            setChoiceIndex(0);
            setCursor(event.target.selectionStart);
            onEdit(event.target.value);
          }} onSelect={event => setCursor(event.currentTarget.selectionStart)} onKeyDown={keydown} onPaste={event => {
            const files = Array.from(event.clipboardData.files);
            if (!files.length) return;
            event.preventDefault();
            onFiles(files);
          }} />
      </ComposerPrimitive.Input>
      {dictation && (listening ? <ComposerPrimitive.StopDictation asChild>
        <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label="停止听写"><MicOffIcon /></Button>
      </ComposerPrimitive.StopDictation> : <ComposerPrimitive.Dictate asChild>
        <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label="听写"><MicIcon /></Button>
      </ComposerPrimitive.Dictate>)}
      {paused && canQueue && canSend && <Button className="min-h-11 shrink-0" variant="outline" type="button" onClick={() => onSend(true)}>
        <ListEndIcon />加入队列
      </Button>}
      <Button type="submit" className="min-h-11 min-w-16 shrink-0" aria-describedby={statusId} disabled={paused || !canSend}>
        <CornerDownLeftIcon className="hidden sm:block" />发送
      </Button>
    </div>
  </ComposerPrimitive.Root>;
}
