"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheckIcon, ListTodoIcon, UsersRoundIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { roles, roleLabels, collaborationInput, type CollaborationRole, type CollaborationSnapshot, type CollaborationStep } from "@/shared/contracts/collaboration";
import type { ChannelPacket } from "@/shared/contracts/channel-rtc";
import { message, post, request } from "../api";
import type { ChannelBot } from "../channels";
import { chatDraftId, submissionId } from "./conversation-inputs";
import { TaskBadge } from "./details";
import { sendMessage } from "./send-message";

export function CreateCollaboration({ threadId, bots, onCreated }: {
  threadId: string; bots: ChannelBot[]; onCreated: (replyId: string, packet?: ChannelPacket) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [brief, setBrief] = useState("");
  const [targets, setTargets] = useState<Partial<Record<CollaborationRole, string>>>({});
  const client = useRef<string>(undefined);
  const pending = useRef(false);
  const jump = useRef(false);
  return <Dialog open={open} onOpenChange={value => { if (!pending.current) setOpen(value); }}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" disabled={!bots.length}>
        <UsersRoundIcon />分配任务
      </Button>
    </DialogTrigger>
    <DialogContent onCloseAutoFocus={event => { if (jump.current) event.preventDefault(); jump.current = false; }} showClose={!busy}>
      <DialogHeader><DialogTitle>分配协作任务</DialogTitle><DialogDescription>选择交付负责人。也可以安排方案、预算和审阅。</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={async event => {
        event.preventDefault();
        if (pending.current) return;
        const result = collaborationInput.safeParse({
          brief, assignments: roles.flatMap(role => targets[role] ? [{ role, botId: targets[role] }] : []),
        });
        if (!result.success) { setError(result.error.issues[0]?.message ?? "请检查角色和任务要求。"); return; }
        const assigned = result.data.assignments.map(row => bots.find(bot => bot.id === row.botId));
        if (assigned.some(bot => !bot)) { setError("有 Bot 已离开频道，请重新分配。"); return; }
        pending.current = true;
        setBusy(true);
        setError("");
        client.current ??= submissionId();
        try {
          const names = assigned.map(bot => "@" + bot!.name).join(" ");
          const sent = await sendMessage(threadId, names + "\n\n" + result.data.brief, {
            clientId: client.current, botIds: result.data.assignments.map(row => row.botId),
            selectedMentions: true, options: { collaboration: result.data },
          });
          if (!sent.replyThreadId) throw new Error("未找到协作回复，请重试。");
          jump.current = true;
          setOpen(false);
          setBrief("");
          client.current = undefined;
          onCreated(sent.replyThreadId, sent.packet);
        } catch (error) { setError(message(error)); }
        finally { pending.current = false; setBusy(false); }
      }}>
        <Label className="field">任务要求<Textarea required autoFocus value={brief} maxLength={14_000} disabled={busy}
          onChange={event => { client.current = undefined; setBrief(event.target.value); }} /></Label>
        <div className="grid gap-2 sm:grid-cols-2">
          {(["lead", "proposal", "budget", "review"] as const).map(role => <Label className="field" key={role}>{roleLabels[role]}
            <NativeSelect required={role === "lead"} aria-label={roleLabels[role]} disabled={busy} value={targets[role] ?? ""}
              onChange={event => { client.current = undefined; setTargets({ ...targets, [role]: event.target.value }); }}>
              <NativeSelectOption value="">{role === "lead" ? "选择负责人" : "不分配"}</NativeSelectOption>
              {bots.map(bot => <NativeSelectOption key={bot.id} value={bot.id}
                disabled={roles.some(other => other !== role && targets[other] === bot.id)}>
                {bot.name}{bots.some(other => other.id !== bot.id && other.name === bot.name) && bot.description ? ` · ${bot.description}` : ""}
              </NativeSelectOption>)}
            </NativeSelect>
          </Label>)}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>取消</Button>
          <Button disabled={busy}>{busy ? "正在分配…" : "发送协作任务"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

type PlanAction = "revise" | "reassign" | "decide";

function decisionLabel(value: "accepted" | "needs_changes") {
  return value === "accepted" ? "已确认交付" : "需要调整";
}

export function CollaborationDetails({ threadId, mainId, version, bots, onNavigate, onChanged }: {
  threadId: string; mainId: string; version: number; bots: ChannelBot[];
  onNavigate: (threadId: string, messageId: string) => void; onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<CollaborationSnapshot>();
  const [selected, setSelected] = useState<number>();
  const [action, setAction] = useState<PlanAction>();
  const [step, setStep] = useState<CollaborationStep>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<"accepted" | "needs_changes">("accepted");
  const guard = useRef(false);
  const jumping = useRef(false);
  const endpoint = "/api/threads/" + threadId + "/collaboration";
  const fetchState = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await request<CollaborationSnapshot>(endpoint, { signal });
      if (!signal?.aborted) setPlan(result);
    } catch (error) { if (!signal?.aborted) setError(message(error)); }
  }, [endpoint]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => fetchState(controller.signal));
    const timer = setInterval(() => void fetchState(controller.signal), 2300);
    return () => { clearInterval(timer); controller.abort(); };
  }, [fetchState, open, version]);
  const current = plan?.revisions.find(row => row.version === (selected ?? plan.version));
  const replacements = new Set(current?.steps.map(row => row.replacementOf));
  const currentSteps = current?.steps.filter(row => !replacements.has(row.id)) ?? [];
  const canManage = Boolean(plan?.canManage && current?.version === plan.version);
  const canDecide = Boolean(canManage && !current?.decision && currentSteps.length && currentSteps.every(row => row.state === "succeeded"));
  const stepPending = step && currentSteps.some(item => item.id === step.id && item.state !== "succeeded");

  function jump(target: string, id: string) {
    jumping.current = true;
    setOpen(false);
    onNavigate(target, id);
  }

  return <Dialog open={open} onOpenChange={value => {
    if (guard.current) return;
    setOpen(value);
    if (value) { setAction(undefined); setError(""); setSelected(undefined); }
  }}>
    <DialogTrigger asChild><Button type="button" variant="outline" size="sm" className="max-md:min-h-11">
      <ListTodoIcon />协作任务
    </Button></DialogTrigger>
    <DialogContent className="sm:max-w-2xl" showClose={!busy}
      onCloseAutoFocus={event => { if (jumping.current) event.preventDefault(); jumping.current = false; }}>
      <DialogHeader><DialogTitle>协作任务</DialogTitle><DialogDescription>查看任务要求、各角色的结果和业务决定。</DialogDescription></DialogHeader>
      {error && <Alert variant="destructive"><AlertDescription>{error}
        {!plan && <Button type="button" variant="outline" size="sm" onClick={() => { setError(""); void fetchState(); }}>重试</Button>}
      </AlertDescription></Alert>}
      {!plan && !error && <p role="status" className="text-sm text-muted-foreground">正在读取协作任务…</p>}
      {plan && current && <>
        <div className="flex flex-wrap items-end gap-2">
          <Label className="field">执行版本<NativeSelect aria-label="执行版本" value={current.version} onChange={event => {
            setSelected(Number(event.target.value)); setAction(undefined); setError("");
          }}>
            {plan.revisions.map(row => <NativeSelectOption key={row.version} value={row.version}>
              第 {row.version} 版{row.version === plan.version ? " · 当前" : ""}
            </NativeSelectOption>)}
          </NativeSelect></Label>
          <Button type="button" size="sm" variant="ghost" onClick={() => jump(mainId, plan.sourceId)}>主对话原消息</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => jump(threadId, current.requestMessageId)}>当前版本要求</Button>
        </div>
        <p className="max-h-40 overflow-y-auto rounded-md bg-muted p-3 text-sm whitespace-pre-wrap wrap-anywhere">{current.brief}</p>
        <ul className="divide-y rounded-md border" aria-label="任务分工">
          {current.steps.map(item => {
            const old = replacements.has(item.id);
            const index = roles.indexOf(item.role);
            const blocked = item.state === "queued" && index >= 2
              && currentSteps.some(row => roles.indexOf(row.role) < index && row.state !== "succeeded");
            return <li className="grid gap-1.5 px-3 py-2.5 text-sm" key={item.id}>
              <div className="flex flex-wrap items-center gap-2">
                <strong className="wrap-anywhere">{roleLabels[item.role]} · {item.botName}</strong>
                <TaskBadge state={item.state} />{old && <span className="text-xs text-muted-foreground">已重新指派</span>}
              </div>
              {blocked && <p className="text-xs text-muted-foreground">等待前置步骤交接。</p>}
              {item.detail && <p className="text-xs text-muted-foreground">{item.detail}</p>}
              {(item.receiptSummary || item.role === "lead" && item.result) && <p className="line-clamp-3 text-xs whitespace-pre-wrap text-muted-foreground">
                {item.receiptSummary || item.result}
              </p>}
              <div className="flex flex-wrap items-center gap-1">
                {item.replacementOf && <span className="text-xs text-muted-foreground">重新指派后的执行</span>}
                {item.messageId && <Button type="button" size="sm" variant="ghost" onClick={() => jump(threadId, item.messageId!)}>查看交接回复</Button>}
                {canManage && !old && item.state !== "succeeded" && <Button type="button" size="sm" variant="ghost"
                  onClick={() => { setStep(item); setAction("reassign"); setError(""); }}>更改指派</Button>}
                {canManage && !old && ["queued", "running", "waiting_approval", "waiting_tool"].includes(item.state) && <Button type="button" size="sm"
                  variant="ghost" disabled={busy} onClick={async () => {
                    if (guard.current) return;
                    guard.current = true;
                    setBusy(true);
                    setError("");
                    try {
                      await post("/api/ag-ui", { threadId, runId: item.id, state: {}, tools: [], messages: [], context: [],
                        forwardedProps: { operation: "cancel", taskId: item.id } });
                      await Promise.all([fetchState(), onChanged()]);
                    } catch (error) { setError(message(error)); }
                    finally { guard.current = false; setBusy(false); }
                  }}>停止这一步</Button>}
              </div>
            </li>;
          })}
        </ul>
        {current.decision && <p role="status" className="flex items-center gap-2 text-sm"><CircleCheckIcon className="size-4" />{decisionLabel(current.decision)}</p>}
        {canManage && !action && <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setAction("revise"); setError(""); }}>更新当前任务</Button>
          {canDecide && <Button type="button" onClick={() => { setAction("decide"); setError(""); }}>记录业务决定</Button>}
        </DialogFooter>}
        {canManage && action && <form key={action + (step?.id ?? "")} className="grid gap-3 rounded-md border p-3"
          onSubmit={async event => {
            event.preventDefault();
            if (guard.current) return;
            const data = new FormData(event.currentTarget);
            const form = event.currentTarget;
            const requestId = form.dataset.requestId ?? chatDraftId();
            form.dataset.requestId = requestId;
            guard.current = true;
            setBusy(true);
            setError("");
            try {
              await post(endpoint, { action, version: current.version, ...(action === "revise" ? { requestId, brief: data.get("brief") }
                : action === "reassign" ? { taskId: step?.id, botId: data.get("bot") } : { decision }) });
              setAction(undefined);
              setSelected(undefined);
              await Promise.all([fetchState(), onChanged()]);
            } catch (error) { setError(message(error)); }
            finally { guard.current = false; setBusy(false); }
          }}>
          {action === "revise" && <Label className="field">更新后的任务要求
            <Textarea name="brief" defaultValue={current.brief} required autoFocus maxLength={14_000} disabled={busy}
              onChange={event => { delete event.target.form?.dataset.requestId; }} />
          </Label>}
          {action === "reassign" && <Label className="field">接收者 · {step?.role && roleLabels[step.role]}
            <NativeSelect aria-label="重新指派接收者" name="bot" required autoFocus defaultValue={step?.botId} disabled={busy || !stepPending}>
              {bots.map(bot => <NativeSelectOption key={bot.id} value={bot.id}
                disabled={currentSteps.some(item => item.id !== step?.id && item.botId === bot.id)}>{bot.name}</NativeSelectOption>)}
            </NativeSelect>
          </Label>}
          {action === "decide" && <Label className="field">交付结论
            <NativeSelect aria-label="交付结论" autoFocus value={decision} disabled={busy}
              onChange={event => setDecision(event.target.value as typeof decision)}>
              <NativeSelectOption value="accepted">确认交付</NativeSelectOption>
              <NativeSelectOption value="needs_changes">需要调整</NativeSelectOption>
            </NativeSelect>
          </Label>}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setAction(undefined)}>取消</Button>
            <Button disabled={busy || (action === "reassign" && !stepPending)}>{busy ? "正在保存…" : action === "revise" ? "发送新版要求" : "确认"}</Button>
          </DialogFooter>
        </form>}
      </>}
    </DialogContent>
  </Dialog>;
}
