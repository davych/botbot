"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { HashIcon, PlusIcon, Settings2Icon, UserRoundIcon, UserRoundPlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { message, post, request } from "./api";
import { BotAvatar, BotGrid, type BotCardData } from "./bot-cards";
import { ConfirmDialog } from "./confirm-dialog";
import { ConnectionsPanel } from "./connections";
import type { TaskState } from "@/shared/contracts/activity";
import { TaskBadge } from "./chat/details";

export type Channel = { id: string; threadId: string; name: string; description: string; ownerId: string };
export type Invite = { id: string; channelId: string; name: string; from: string };
export type ChannelBot = BotCardData & { kind: "private" | "system"; modelId?: string | null; activity?: TaskState };
export type BindableBot = BotCardData;
export type ChannelMember = { id: string; name: string; enabled: boolean };
type ChannelFields = Pick<Channel, "name" | "description">;

function ChannelEditor({ open, channel, onClose, onSave, restoreFocus }: {
  open: boolean; channel?: ChannelFields; onClose: () => void; onSave: (data: ChannelFields) => Promise<void>;
  restoreFocus: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const title = channel ? "编辑频道" : "创建频道";
  function close() { setError(""); onClose(); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave({ name: String(fields.get("name")).trim(), description: String(fields.get("description")).trim() });
      close();
    } catch (error) { setError(message(error)); }
    finally { pending.current = false; setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!next && !pending.current) close(); }}>
    <DialogContent showClose={!busy} onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription>{channel ? "更新频道的名称与说明。" : "创建后可以邀请成员和添加 Bot。"}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={submit}>
        <Label className="field">频道名称<Input data-creation-input name="name" defaultValue={channel?.name} maxLength={80} required /></Label>
        <Label className="field">频道说明<Textarea name="description" defaultValue={channel?.description} maxLength={400} /></Label>
        {error && <p className="error" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button disabled={busy}>{busy ? "正在保存…" : channel ? "保存频道" : title}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function ChannelsPanel({ channels, invites, open, refresh, focusForm }: {
  channels: Channel[]; invites: Invite[]; open: (threadId: string) => Promise<void>; refresh: () => Promise<void>; focusForm?: boolean;
}) {
  const [creating, setCreating] = useState(Boolean(focusForm));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const create = useRef<HTMLButtonElement>(null);
  async function answer(invite: Invite, accept: boolean) {
    if (pending.current) return;
    setBusy(true);
    setError("");
    pending.current = true;
    try {
      const row = await post<{ threadId?: string }>("/api/channels/invitations", { id: invite.id, accept });
      await refresh();
      if (row.threadId) await open(row.threadId);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); pending.current = false; }
  }
  return <div className="settings">
    {error && <p className="error" role="alert">{error}</p>}
    <section className="settings-section">
      <h2>站内邀请</h2>
      {invites.length ? <ul className="settings-list">{invites.map(invite => <li key={invite.id}>
        <div><strong>{invite.name}</strong><p className="muted">{invite.from} 邀请你加入</p></div>
        <div className="row-actions">
          <Button disabled={busy} onClick={() => void answer(invite, true)}>加入频道</Button>
          <Button variant="outline" disabled={busy} onClick={() => void answer(invite, false)}>婉拒</Button>
        </div>
      </li>)}</ul> : <p className="muted">当前没有待处理邀请。</p>}
    </section>
    <section className="settings-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>我的频道</h2>
        <Button ref={create} type="button" className="max-md:min-h-11" onClick={() => setCreating(true)}><PlusIcon />创建频道</Button>
      </div>
      {channels.length ? <ul className="settings-list">{channels.map(channel => <li key={channel.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center">
        <div className="min-w-0"><strong className="flex items-center gap-1.5 wrap-anywhere"><HashIcon className="size-4 shrink-0" />{channel.name}</strong>
          {channel.description && <p className="muted">{channel.description}</p>}</div>
        <Button variant="outline" className="max-md:min-h-11" onClick={() => void open(channel.threadId)}>打开频道</Button>
      </li>)}</ul> : <p className="muted">你还未加入频道。</p>}
      <ChannelEditor open={creating} restoreFocus={() => create.current?.focus()} onClose={() => setCreating(false)} onSave={async data => {
        const row = await post<{ threadId: string }>("/api/channels", data);
        await refresh();
        await open(row.threadId);
      }} />
    </section>
  </div>;
}

type Details = { channel: Channel; members: ChannelMember[]; bots: ChannelBot[]; canManage: boolean };

export function ChannelBotBinding({ channelId, bots, onBound, onCancel }: {
  channelId: string; bots: BindableBot[]; onBound: () => Promise<void>; onCancel: () => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const pending = useRef(false);
  async function bind(botId: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(botId);
    setError("");
    try {
      await post("/api/channels/" + channelId, { action: "bind", botId });
      await onBound();
    } catch (error) { setError(message(error)); }
    finally { setBusy(undefined); pending.current = false; }
  }
  return <div className="grid min-w-0 gap-3">
    {error && <p className="error" role="alert">{error}</p>}
    {bots.length ? <BotGrid bots={bots} label="可加入的 Bot" action={bot => <Button disabled={Boolean(busy)} size="sm" className="max-md:min-h-11"
      onClick={() => void bind(bot.id)}>{busy === bot.id ? "正在添加…" : "加入 Bot"}</Button>} />
      : <p className="muted">暂无可加入的 Bot。</p>}
    <DialogFooter><Button type="button" variant="outline" onClick={onCancel} disabled={Boolean(busy)}>取消</Button></DialogFooter>
  </div>;
}

export function InviteMember({ channelId }: { channelId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const pending = useRef(false);
  return <><span className="sr-only" role="status">{status}</span><Dialog open={open} onOpenChange={value => {
    if (!pending.current) { setOpen(value); setError(""); if (value) setStatus(""); }
  }}>
    <DialogTrigger asChild><Button aria-label="邀请成员" variant="outline" size="sm" className="max-md:min-h-11"><UserRoundPlusIcon />邀请</Button></DialogTrigger>
    <DialogContent showClose={!busy}>
      <DialogHeader><DialogTitle>邀请成员</DialogTitle><DialogDescription>向已注册的账号发送站内邀请。</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={async event => {
        event.preventDefault();
        if (pending.current) return;
        const email = new FormData(event.currentTarget).get("email");
        if (typeof email !== "string") return;
        pending.current = true;
        setBusy(true);
        setError("");
        try { await post("/api/channels/" + channelId, { action: "invite", email: email.trim() }); setStatus("邀请已发送。"); setOpen(false); }
        catch (error) { setError(message(error)); }
        finally { pending.current = false; setBusy(false); }
      }}>
        <Label className="field">成员邮箱<Input name="email" type="email" maxLength={250} required /></Label>
        {error && <p className="error" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>取消</Button>
          <Button disabled={busy}>{busy ? "正在发送…" : "发送邀请"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog></>;
}

type Removal = { title: string; description: string; data: object; notice?: string };

export function ChannelSettings({ channelId, bindable, members, bots, online, onChanged, onLeave }: {
  channelId: string; bindable: BindableBot[]; members?: ChannelMember[]; bots: ChannelBot[];
  online: string[]; onChanged: () => Promise<void>; onLeave: () => void;
}) {
  const [details, setDetails] = useState<Details>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState(false);
  const [binding, setBinding] = useState(false);
  const [removal, setRemoval] = useState<Removal>();
  const removalTrigger = useRef<HTMLButtonElement>(null);
  const actionArea = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const url = "/api/channels/" + channelId;
  useEffect(() => {
    const controller = new AbortController();
    void request<Details>(url, { signal: controller.signal }).then(setDetails).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [url]);

  async function refresh(result: string) {
    setDetails(await request(url));
    await onChanged();
    setStatus(result);
  }

  function confirm(trigger: HTMLButtonElement, action: Removal) {
    removalTrigger.current = trigger;
    setRemoval(action);
  }

  return <section className="channel-settings" aria-label="频道管理">
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {!details && !error && <p className="muted" role="status">正在读取成员与 Bot…</p>}
    {details && <>
      <div ref={actionArea} className="flex flex-wrap gap-2">
        {details.canManage ? <>
          <Button ref={edit} variant="outline" size="sm" className="max-md:min-h-11" onClick={() => setEditing(true)}><Settings2Icon />编辑频道</Button>
          <ChannelEditor open={editing} channel={details.channel} restoreFocus={() => edit.current?.focus()} onClose={() => setEditing(false)} onSave={async data => {
            await post(url, { action: "settings", ...data });
            await refresh("频道已保存。");
          }} />
        </> : <Button variant="outline" onClick={event => confirm(event.currentTarget, {
          title: "退出频道", description: `退出「${details.channel.name}」后，你需要新的邀请才能重新加入。`, data: { action: "leave" },
        })}>退出频道</Button>}
      </div>
      <h3>真人成员</h3>
      <ul className="settings-list" aria-label="频道成员">{(members ?? details.members).map(member => <li key={member.id}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><UserRoundIcon className="size-4" aria-hidden /></span>
          <div className="min-w-0">
            <span>{member.name}{member.id === details.channel.ownerId ? " · 创建者" : ""}</span>
            <p className="text-xs text-muted-foreground">{member.enabled ? online.includes(member.id) ? "在线" : "离线" : "停用"}</p>
          </div>
        </div>
        {details.canManage && member.id !== details.channel.ownerId &&
          <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={event => confirm(event.currentTarget, {
            title: "移除成员", description: `「${member.name}」将无法访问此频道及回复线程。`,
            data: { action: "remove-member", userId: member.id }, notice: "成员已移除。",
          })}>移除成员</Button>}
      </li>)}</ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>智能体</h3>
        {details.canManage && <Dialog open={binding} onOpenChange={setBinding}>
          <DialogTrigger asChild><Button variant="outline" size="sm" className="max-md:min-h-11"><PlusIcon />添加 Bot</Button></DialogTrigger>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader><DialogTitle>添加 Bot</DialogTitle><DialogDescription>成员可以通过 @Bot 在回复线程中调用智能体。</DialogDescription></DialogHeader>
            <ChannelBotBinding channelId={channelId} bots={bindable.filter(bot => !bots.some(bound => bound.id === bot.id))}
              onCancel={() => setBinding(false)} onBound={async () => { await refresh("Bot 已加入频道。"); setBinding(false); }} />
          </DialogContent>
        </Dialog>}
      </div>
      {bots.length ? <ul className="settings-list" aria-label="已绑定的 Bot">{bots.map(bot => <li key={bot.id}>
        <div className="flex min-w-0 items-center gap-2 wrap-anywhere"><BotAvatar name={bot.name} url={bot.avatarUrl} />
          <div className="min-w-0">
            <div>{bot.name}</div>
            {bot.activity ? <TaskBadge state={bot.activity} /> : <p className="text-xs text-muted-foreground">可用</p>}
          </div>
        </div>
        {details.canManage && <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={event => confirm(event.currentTarget, {
          title: "移除 Bot", description: `「${bot.name}」将无法在这个频道继续处理消息。`,
          data: { action: "unbind", botId: bot.id }, notice: "Bot 已移除。",
        })}>移除 Bot</Button>}
      </li>)}</ul> : <p className="muted">频道还没有智能体。</p>}
      {details.canManage && <div className="flex flex-wrap items-start gap-2 border-t pt-4">
        <ConnectionsPanel scope="channel" channelId={channelId} onSaved={onChanged} />
        <Button type="button" variant="outline" onClick={event => confirm(event.currentTarget, {
          title: "删除频道", description: `删除「${details.channel.name}」后，成员将失去对频道和回复线程的访问。`, data: { action: "delete" },
        })}>删除频道</Button>
      </div>}
      <ConfirmDialog open={Boolean(removal)} title={removal?.title ?? ""} description={removal?.description ?? ""}
        confirm={removal ? "确认" + removal.title : ""} onClose={() => setRemoval(undefined)} onConfirm={async () => {
          if (!removal) return;
          await post(url, removal.data);
          if (removal.notice) await refresh(removal.notice);
          else onLeave();
        }} onCloseAutoFocus={event => {
          event.preventDefault();
          (removalTrigger.current?.isConnected ? removalTrigger.current : actionArea.current?.querySelector("button"))?.focus();
        }} />
    </>}
  </section>;
}
