import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { ModelChoice } from "@/shared/contracts/config";

const draftSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/), text: z.string().max(16000),
  assetIds: z.array(z.uuid()).max(8), botIds: z.array(z.uuid()).max(8),
  reference: z.object({ versionId: z.uuid(), title: z.string() }).optional(),
  quote: z.object({ messageId: z.uuid(), text: z.string().max(2000) }).optional(),
});
type Draft = z.infer<typeof draftSchema>;
const empty: Draft = { id: "", text: "", assetIds: [], botIds: [] };

export function submissionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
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

  const edit = useCallback((update: (draft: Draft) => Omit<Draft, "id">) => {
    const previous = current.current.saved ? loadDraft(key) : current.current;
    const basis = previous.saved ? previous.value : current.current.value;
    const id = submissionId();
    const next = { ...update(basis), id };
    try {
      const oldId = localStorage.getItem(key);
      localStorage.setItem(`${key}.${id}`, JSON.stringify(next));
      localStorage.setItem(key, id);
      if (oldId) localStorage.removeItem(`${key}.${oldId}`);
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
