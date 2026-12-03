"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Execution } from "@/shared/contracts/activity";
import { request } from "../api";
import type { History } from "./assistant-messages";
import type { ConversationSnapshot } from "./conversation";

export function useConversationHistory(snapshot: ConversationSnapshot, onError: (error: unknown) => void) {
  const [older, setOlder] = useState<{ view: string; history: History[]; executions: Execution[]; hasEarlier: boolean }>();
  const pending = useRef(false);
  const view = snapshot.focus ?? (snapshot.variants?.length ? snapshot.history[0]?.id ?? "" : snapshot.thread.id);
  const target = useRef({ view });
  useLayoutEffect(() => { target.current = { view }; }, [view]);
  const earlier = older && older.view === view ? older : undefined;
  const history = earlier ? [...new Map([...earlier.history, ...snapshot.history].map(row => [row.id, row])).values()]
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) : snapshot.history;
  const executions = earlier
    ? [...new Map([...earlier.executions, ...(snapshot.executions ?? [])].map(row => [row.id, row])).values()]
    : snapshot.executions;
  return {
    history, executions, hasEarlier: earlier?.hasEarlier ?? snapshot.hasEarlier,
    async onLoadEarlier() {
      const first = history[0]?.seq;
      if (!first || pending.current) return false;
      const initial = target.current;
      pending.current = true;
      try {
        const page = await request<ConversationSnapshot>(`/api/threads/${snapshot.thread.id}?before=${first}${snapshot.focus ? "&message=" + snapshot.focus : ""}`);
        if (target.current !== initial) return false;
        setOlder({ view, history: [...page.history, ...history],
          executions: [...(page.executions ?? []), ...(earlier?.executions ?? [])], hasEarlier: Boolean(page.hasEarlier) });
        return true;
      } catch (error) {
        if (target.current === initial) onError(error);
        return false;
      }
      finally { pending.current = false; }
    },
  };
}
