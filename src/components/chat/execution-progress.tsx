"use client";

import { ChevronDownIcon, WrenchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EventSchema } from "@ag-ui/core/schemas";
import { applyTaskEvent, terminalTask, type Execution, type TaskProgress } from "@/shared/contracts/activity";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/markdown";
import { post, message } from "../api";
import { chatErrorText } from "./chat-error";
import { TaskBadge } from "./details";

const toolLabels = {
  pending: "等待执行", started: "调用中", waiting_approval: "需审批", approved: "已批准，等待执行",
  succeeded: "成功", denied: "已拒绝", failed: "失败", cancelled: "已停止",
};

async function* frames(source: ReadableStream<Uint8Array>) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      buffer += decoder.decode(part.value, { stream: true });
      if (buffer.length > 1_000_000) throw new Error("Event stream frame too large");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const data = buffer.slice(0, boundary).split("\n").filter(line => line.startsWith("data:"));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
        if (data.length) yield JSON.parse(data.map(line => line.slice(5).trimStart()).join("\n"));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function useExecution(execution: Execution, follow: boolean, onChanged: () => void) {
  const { id, progress: seed } = execution;
  const [live, setLive] = useState<TaskProgress>();
  const [reconnecting, setReconnecting] = useState(false);
  const initial = useRef(seed);
  const active = follow && !terminalTask(seed.state);
  useEffect(() => { initial.current = seed; }, [seed]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let progress = initial.current;
    void (async () => {
      let attempts = 0;
      while (!signal.aborted && !terminalTask(progress.state)) {
        try {
          const response = await fetch(`/api/tasks/${id}/events?follow=true&afterSeq=${progress.seq}`, { signal, cache: "no-store" });
          if ([401, 404].includes(response.status)) { onChanged(); return; }
          if (!response.ok || !response.body) throw new Error("Event stream unavailable");
          let connected = false;
          for await (const frame of frames(response.body)) {
            if (frame.version !== 1 || !Number.isSafeInteger(frame.seq)) throw new Error("Invalid event cursor");
            if (frame.seq <= progress.seq) continue;
            if (frame.previousSeq !== progress.seq) throw new Error("Missing earlier task event");
            const before = progress.state;
            progress = applyTaskEvent(progress, frame.seq, EventSchema.parse(frame.event));
            setLive(progress);
            if (!connected) { connected = true; setReconnecting(false); attempts = 0; }
            if (before !== progress.state) onChanged();
            if (terminalTask(progress.state)) return;
          }
        } catch {
          if (signal.aborted) return;
        }
        if (signal.aborted) return;
        setReconnecting(true);
        await new Promise(resolve => setTimeout(resolve, Math.min(++attempts * 350, 2500)));
      }
    })();
    return () => controller.abort();
  }, [active, id, onChanged]);

  return { progress: live && live.seq > seed.seq ? live : seed, reconnecting: active && reconnecting };
}

export function ExecutionProgress({ execution, onChanged, onRetry, reply, follow = false }: {
  execution: Execution; onChanged: () => void; onRetry: () => Promise<void>; reply?: boolean; follow?: boolean;
}) {
  const { progress, reconnecting } = useExecution(execution, follow, onChanged);
  const { state, tools, model, skills, summaries, text } = progress;
  const [open, setOpen] = useState(!terminalTask(state));
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const retryInFlight = useRef(false);
  const hasProcess = model || !!skills?.length || !!tools.length || !!summaries.length;
  if (reply && !hasProcess && !execution.retryOf) return null;

  return <div className="grid w-full min-w-0 gap-2 text-sm" data-task-id={execution.id}>
    {!reply && <div className="flex min-w-0 flex-wrap items-center gap-2" role="status">
      <strong className="wrap-anywhere">{execution.botName ?? "Bot"}</strong>
      <TaskBadge state={state} />
      {reconnecting && <span className="text-xs text-muted-foreground">正在重新连接…</span>}
    </div>}
    {execution.retryOf && <p className="text-xs text-muted-foreground">重试同一请求</p>}
    {hasProcess && <details className="w-full max-w-lg rounded-md border bg-muted/25 text-xs" open={open}
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-2.5 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 max-md:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} aria-hidden="true" />
        运行过程
      </summary>
      <div className="grid gap-2 border-t px-3 py-2.5 text-muted-foreground">
        {skills?.length ? <div>
          <p className="font-medium text-foreground">已加载 Skill</p>
          <ul className="mt-1 grid gap-0.5">{skills.map(skill => <li key={skill.id} className="wrap-anywhere">{skill.name} · v{skill.version}</li>)}</ul>
        </div> : null}
        {summaries.length > 0 && <div>
          <p className="font-medium text-foreground">公开推理摘要</p>
          {summaries.map(summary => <p key={summary.id} className="mt-1 whitespace-pre-wrap wrap-anywhere">{summary.text}</p>)}
        </div>}
        {model && !summaries.length && <p>{!terminalTask(state) && state === "running" && !tools.length ? "模型正在生成回复" : "已进入模型生成阶段"}</p>}
        {tools.length > 0 && <ul className="grid gap-1.5" aria-label="工具调用">
          {tools.map(tool => {
            const unfinished = ["pending", "started", "waiting_approval", "approved"].includes(tool.state);
            const failed = state === "failed" || state === "needs_attention";
            const status = unfinished && state === "cancelled" ? "cancelled" : tool.state === "started" && failed ? "failed" : tool.state;
            const label = unfinished && tool.state !== "started" && failed ? "未执行" : toolLabels[status];
            return <li key={tool.id} className="flex min-w-0 items-start gap-2" role="status">
              <WrenchIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere"><span className="font-medium text-foreground">{tool.name}</span> · {label}
                {status === "succeeded" && tool.name === "整理需求" ? " · 需求已读取" : ""}</span>
            </li>;
          })}
        </ul>}
      </div>
    </details>}
    {!reply && text?.body && <div className="message-markdown min-w-0 max-w-full whitespace-normal wrap-anywhere" data-streamed-reply>
      <Markdown text={text.body} />
    </div>}
    {!reply && execution.detail && state !== "cancelled" && <p className="text-xs text-muted-foreground wrap-anywhere">{chatErrorText(execution.detail)}</p>}
    {execution.canRetry && <Button type="button" variant="outline" size="sm" className="w-fit max-md:min-h-11" disabled={retrying}
      onClick={async () => {
        if (retryInFlight.current) return;
        retryInFlight.current = true;
        setRetrying(true);
        setError("");
        try { await post(`/api/tasks/${execution.id}/retry`, {}); await onRetry(); }
        catch (error) { setError(message(error)); }
        finally { setRetrying(false); retryInFlight.current = false; }
      }}>{retrying ? "正在重试…" : "重试同一请求"}</Button>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}
