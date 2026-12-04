import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { ModelChoice } from "@/shared/contracts/config";
import type { Publication } from "@/shared/contracts/artifacts";
import { findBotMentions } from "@/shared/contracts/channels";
import { ApiError, request } from "../api";

const mention = z.object({ id: z.uuid(), start: z.number().int().min(0).max(16_000), token: z.string().max(81) });
export type DraftMention = z.infer<typeof mention>;
const draftSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/), text: z.string().max(16000),
  assetIds: z.array(z.uuid()).max(8), botIds: z.array(z.uuid()).max(8),
  mentions: z.array(mention).max(20).optional(),
  reference: z.object({ versionId: z.uuid(), title: z.string() }).optional(),
  quote: z.object({ messageId: z.uuid(), text: z.string().max(2000) }).optional(),
});
type Draft = z.infer<typeof draftSchema>;
const empty: Draft = { id: "", text: "", assetIds: [], botIds: [] };

function chatReadKey(actorId: string, threadId: string) {
  return `botbot.chat-read.${actorId}.${threadId}`;
}

export function readChatCursor(actorId: string, threadId: string) {
  try {
    const raw = localStorage.getItem(chatReadKey(actorId, threadId));
    const seq = raw === null ? NaN : Number(raw);
    if (Number.isSafeInteger(seq) && seq > 0) return seq;
  } catch { /* The browser can restrict storage. */ }
}

export const threadReadEvent = "botbot:thread-read";

export function useChatRead(actorId: string, threadId: string, seq: number) {
  const confirmed = useRef<{ threadId: string; seq: number }>(null);
  useEffect(() => {
    if (!seq) return;
    let stopped = false;
    let sending = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function observe() {
      if (stopped || sending || document.hidden || !navigator.onLine ||
        (confirmed.current?.threadId === threadId && confirmed.current.seq >= seq)) return;
      sending = true;
      void request("/api/threads/" + threadId, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", throughSeq: seq }), keepalive: true,
      }).then(() => {
        if (!stopped) confirmed.current = { threadId, seq };
        if (seq > (readChatCursor(actorId, threadId) ?? 0)) {
          try { localStorage.setItem(chatReadKey(actorId, threadId), String(seq)); }
          catch { /* The server retains the read position. */ }
        }
        window.dispatchEvent(new CustomEvent(threadReadEvent, { detail: { actorId, threadId } }));
      }).catch(error => {
        if (!stopped && !(error instanceof ApiError && error.status < 500)) retry = setTimeout(observe, 3000);
      }).finally(() => { sending = false; });
    }
    observe();
    document.addEventListener("visibilitychange", observe);
    window.addEventListener("online", observe);
    return () => {
      stopped = true;
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", observe);
      window.removeEventListener("online", observe);
    };
  }, [actorId, threadId, seq]);
}

export function submissionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function chatDraftId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64;
  bytes[8] = bytes[8] & 63 | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function editDraftText(draft: Draft, text: string, selected?: DraftMention): Draft {
  let prefix = 0;
  while (prefix < Math.min(draft.text.length, text.length) && draft.text[prefix] === text[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(draft.text.length, text.length) - prefix
    && draft.text[draft.text.length - 1 - suffix] === text[text.length - 1 - suffix]) suffix++;
  const delta = text.length - draft.text.length;
  const mentions = (draft.mentions ?? []).flatMap(mention => {
    if (mention.start + mention.token.length <= prefix) return [mention];
    if (mention.start >= draft.text.length - suffix) return [{ ...mention, start: mention.start + delta }];
    return [];
  }).filter(mention => !selected || mention.start !== selected.start);
  if (selected) mentions.push(selected);
  return { ...draft, text, mentions: mentions.slice(-20) };
}

export function referenceFile(draft: Draft, item: Publication, bot?: { id: string; name: string }) {
  const reference = { versionId: item.versionId, title: `${item.title} · 第 ${item.version} 版` };
  if (!bot || findBotMentions(draft.text, [bot]).length) return { ...draft, reference };
  const token = "@" + bot.name;
  const text = token + " " + draft.text;
  if (text.length > 16_000) return { ...draft, reference };
  return { ...editDraftText(draft, text, { id: bot.id, start: 0, token }), reference };
}
function readDraft(key: string): Draft {
  const id = localStorage.getItem(key);
  if (!id) return empty;
  return draftSchema.safeParse(JSON.parse(localStorage.getItem(`${key}.${id}`) ?? "null")).data ?? empty;
}

function loadDraft(key: string) {
  try { return { value: readDraft(key), saved: true }; }
  catch { return { value: empty, saved: false }; }
}

export function useConversationDraft(actorId: string, threadId: string) {
  const key = `botbot.draft.v1.${actorId}.${threadId}`;
  const [state, setState] = useState(() => loadDraft(key));
  const current = useRef(state);
  const publish = useCallback((next: typeof state) => { current.current = next; setState(next); }, []);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!current.current.saved) return;
      if (event.key === key && event.oldValue) {
        // Another tab can supersede a revision before this tab sees its storage event.
        try { localStorage.removeItem(`${key}.${event.oldValue}`); } catch { /* Storage is unavailable. */ }
      }
      if (event.key === key || event.key === `${key}.${current.current.value.id}` || event.key === null) publish(loadDraft(key));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, publish]);

  const edit = useCallback((update: (draft: Draft) => Omit<Draft, "id">, submittedId?: string) => {
    const previous = current.current.saved ? loadDraft(key) : current.current;
    const basis = previous.saved ? previous.value : current.current.value;
    const id = submittedId && /^[0-9a-f]{32}$/.test(submittedId) ? submittedId : submissionId();
    const next = { ...update(basis), id };
    try {
      const oldId = localStorage.getItem(key);
      localStorage.setItem(`${key}.${id}`, JSON.stringify(next));
      localStorage.setItem(key, id);
      if (oldId && oldId !== id) localStorage.removeItem(`${key}.${oldId}`);
      publish({ value: next, saved: true });
    } catch {
      try { localStorage.removeItem(`${key}.${id}`); } catch { /* Storage is unavailable. */ }
      publish({ value: next, saved: false });
    }
  }, [key, publish]);

  const forSend = useCallback(() => {
    const visible = current.current;
    if (!visible.saved) return visible.value;
    const latest = loadDraft(key);
    if (!latest.saved) return visible.value;
    if (latest.value.id === visible.value.id) return latest.value;
    publish(latest);
    return undefined;
  }, [key, publish]);

  const sent = useCallback((id: string) => {
    // Remove only the submitted revision. A newer draft may already be the head in either tab.
    try { localStorage.removeItem(`${key}.${id}`); } catch { /* Other tabs can reconcile with message history. */ }
    if (!current.current.saved) {
      if (current.current.value.id === id) publish({ value: empty, saved: false });
      return;
    }
    const latest = loadDraft(key);
    if (latest.saved) publish(latest);
    else if (current.current.value.id === id) publish({ value: empty, saved: false });
  }, [key, publish]);

  return { ...state, edit, forSend, sent };
}

const modelPreference = z.object({ id: z.uuid(), name: z.string().max(80) });

export function useModelPreference(actorId: string, threadId: string) {
  const key = `botbot.model.v1.${actorId}.${threadId}`;
  const load = useCallback(() => {
    try { return modelPreference.safeParse(JSON.parse(localStorage.getItem(key) ?? "null")).data; }
    catch { return undefined; }
  }, [key]);
  const [choice, setChoice] = useState(load);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setChoice(load());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, load]);
  function select(model?: ModelChoice) {
    const next = model && { id: model.id, name: model.name };
    setChoice(next);
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }
  return { choice, select, unsaved };
}
