"use client";

import { useState } from "react";
import type { Execution } from "@/shared/contracts/activity";
import { request } from "../api";
import type { History } from "./assistant-messages";
import type { ConversationSnapshot } from "./conversation";

export function useConversationHistory(snapshot: ConversationSnapshot, onError: (error: unknown) => void) {
  const [older, setOlder] = useState<{ anchor: string; history: History[]; executions: Execution[]; hasEarlier: boolean }>();
  const anchor = snapshot.history[0]?.id;
  const earlier = older && older.anchor === anchor ? older : undefined;
  const history = earlier ? [...earlier.history, ...snapshot.history] : snapshot.history;
  const executions = earlier
    ? [...new Map([...earlier.executions, ...(snapshot.executions ?? [])].map(row => [row.id, row])).values()]
    : snapshot.executions;
  return {
    history, executions, hasEarlier: earlier?.hasEarlier ?? snapshot.hasEarlier,
    async onLoadEarlier() {
      const first = history[0]?.seq;
      if (!first || !anchor) return;
      try {
        const page = await request<ConversationSnapshot>(`/api/threads/${snapshot.thread.id}?before=${first}`);
        setOlder({ anchor, history: [...page.history, ...(earlier?.history ?? [])],
          executions: [...(page.executions ?? []), ...(earlier?.executions ?? [])], hasEarlier: Boolean(page.hasEarlier) });
      } catch (error) { onError(error); }
    },
  };
}
