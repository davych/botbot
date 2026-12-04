"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { AuiIf, ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { useComposedRefs } from "radix-ui/internal";
import { ArrowUpIcon, AtSignIcon, MicIcon, MicOffIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChannelBot } from "../channels";
import { BotAvatar } from "../bot-cards";
import { mentionCodeRanges } from "@/shared/contracts/channels";
import type { DraftMention } from "./conversation-inputs";

type Quote = { messageId: string; text: string };
type Choice = { id: string; title: string; text: string; bot?: ChannelBot; context?: string };

function findTrigger(text: string, cursor: number) {
  const found = /(?:^|\s)(@)([^@/\n\t]{0,80})$/u.exec(text.slice(0, cursor));
  if (!found || found[2].endsWith("  ")) return;
  return { query: found[2].trim().toLowerCase(), from: cursor - found[1].length - found[2].length };
}

export function ComposerInput({ composer, channel, bots, text, mentions = [], pending, paused, blocked, stopAction, dictation, placeholder, statusId,
  quote, onQuote, onEdit, onSend, onFiles, status, toolbar, children }: {
  composer: Ref<HTMLTextAreaElement>; channel: boolean; bots: ChannelBot[]; text: string;
  mentions?: DraftMention[];
  pending: boolean; paused: boolean; blocked: boolean; stopAction?: ReactNode; dictation: boolean;
  placeholder?: string; statusId: string; quote?: Quote; onQuote: (quote?: Quote) => void; onEdit: (text: string, selected?: DraftMention) => void;
  onSend: () => void; onFiles: (files: File[]) => void; status?: ReactNode; toolbar: ReactNode; children: ReactNode;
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
  const [focused, setFocused] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const inputRef = useComposedRefs(composer, textarea);
  const listId = useId();
  const located = channel && !dismissed && focused ? findTrigger(text, cursor) : undefined;
  const trigger = located && (mentions.some(item => item.start === located.from)
    || mentionCodeRanges(text).some(range => located.from >= range.start && located.from < range.end)) ? undefined : located;
  const matches = trigger ? bots.filter(bot => (bot.name + " " + (bot.description ?? "")).toLowerCase().includes(trigger.query)) : [];
  const choices: Choice[] = matches.slice(0, 8).map(bot => {
    const namesakes = bots.filter(item => item.name === bot.name);
    const context = namesakes.length > 1 ? bot.description || ((bot.kind === "system" ? "平台 Bot " : "频道 Bot ") + (namesakes.indexOf(bot) + 1)) : bot.description;
    return { id: bot.id, title: "@" + bot.name, text: "@" + bot.name + " ", bot, context };
  });
  const choice = choices.length ? Math.min(choiceIndex, choices.length - 1) : 0;
  const canSend = Boolean(text.trim()) && !blocked && !pending;
  const noMentions = Boolean(trigger && choices.length === 0);
  const showDictation = dictation && (!channel || focused || listening);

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
    onEdit(next, option.bot ? { id: option.id, start: trigger.from, token: option.title } : undefined);
    requestAnimationFrame(() => {
      textarea.current?.focus({ preventScroll: true });
      textarea.current?.setSelectionRange(trigger.from + option.text.length, trigger.from + option.text.length);
    });
  }
  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if ((choices.length || noMentions) && event.key === "Escape") { event.preventDefault(); setDismissed(true); return; }
    if (choices.length) {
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

  return <ComposerPrimitive.Root data-composer
    className={`chat-composer relative grid min-w-0 gap-1 rounded-xl border border-input p-2 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring ${dragging ? "ring-2 ring-ring" : ""}`}
    onFocusCapture={() => setFocused(true)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
    onSubmit={event => {
      event.preventDefault();
      if (!paused && canSend) onSend();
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
    <ComposerPrimitive.Quote className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs">
      <ComposerPrimitive.QuoteText className="line-clamp-2 min-w-0 flex-1 break-words" />
      <ComposerPrimitive.QuoteDismiss asChild><Button type="button" variant="ghost" size="icon-xs" aria-label="移除引用消息"><XIcon /></Button></ComposerPrimitive.QuoteDismiss>
    </ComposerPrimitive.Quote>
    <AuiIf condition={state => state.composer.dictation != null}><ComposerPrimitive.DictationTranscript className="text-xs text-muted-foreground" /></AuiIf>
    <div className="relative flex min-w-0 items-end gap-2">
      {noMentions && <p role="status" className="absolute inset-x-0 bottom-full z-10 mb-1 rounded-md border bg-popover px-3 py-2 text-sm shadow-md">
        {bots.length ? "没有匹配的 Bot。" : "频道里暂时没有可提及的 Bot。"}
      </p>}
      {choices.length > 0 && <ul id={listId} role="listbox" aria-label="可提及的 Bot"
        className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-52 overflow-auto rounded-md border bg-popover p-1 shadow-md">
        {choices.map((option, index) => <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={choice === index}
          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-sm aria-selected:bg-accent"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
          {option.bot && <BotAvatar compact name={option.bot.name} url={option.bot.avatarUrl} />}
          <span className="min-w-0"><span className="block wrap-anywhere">{option.title}</span>
            {option.context && <span className="block truncate text-xs text-muted-foreground">{option.context}</span>}</span>
        </li>)}
      </ul>}
      <ComposerPrimitive.Input asChild submitMode="none" unstable_focusOnRunStart={false}>
        <Textarea ref={inputRef} aria-label="消息" aria-autocomplete="list" aria-controls={choices.length ? listId : undefined}
          aria-activedescendant={choices.length ? `${listId}-${choice}` : undefined} aria-describedby={statusId}
          className="max-h-[min(10rem,30dvh)] min-h-12 min-w-0 resize-none overflow-y-auto border-0 bg-transparent px-2 shadow-none focus-visible:ring-0"
          placeholder={placeholder ?? (channel ? "发消息给频道…" : "输入消息…")} rows={2} maxLength={16000} onChange={event => {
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
    </div>
    {children}
    <div className="flex min-w-0 items-start justify-between gap-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1">
        {toolbar}
        {channel && bots.length > 0 && <Button type="button" variant="ghost" size="icon" className="size-11" aria-label="提及 Bot"
          onClick={() => {
            const next = text + (text && !/\s$/u.test(text) ? " @" : "@");
            if (next.length > 16_000) return;
            onEdit(next);
            setDismissed(false);
            setChoiceIndex(0);
            setCursor(next.length);
            requestAnimationFrame(() => {
              textarea.current?.focus();
              textarea.current?.setSelectionRange(next.length, next.length);
            });
          }}><AtSignIcon /></Button>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {showDictation && (listening ? <ComposerPrimitive.StopDictation asChild>
          <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label="停止听写"><MicOffIcon /></Button>
        </ComposerPrimitive.StopDictation> : <ComposerPrimitive.Dictate asChild>
          <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label="听写"><MicIcon /></Button>
        </ComposerPrimitive.Dictate>)}
        {stopAction ?? <Button type="submit" className="min-h-11 shrink-0 disabled:bg-secondary disabled:text-secondary-foreground disabled:opacity-100"
          aria-describedby={statusId} disabled={paused || !canSend}>
          <ArrowUpIcon aria-hidden="true" />发送
        </Button>}
      </div>
    </div>
  </ComposerPrimitive.Root>;
}
