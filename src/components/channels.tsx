"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useEffect, useRef, useState } from "react";
import { message, post, request } from "./api";
import { ConnectionsPanel } from "./connections";

export type Channel = { id: string; threadId: string; name: string; description: string; ownerId: string };
export type Invite = { id: string; channelId: string; name: string; from: string };
export type ChannelBot = { id: string; name: string; kind: "private" | "system"; modelId?: string | null };
export type BindableBot = Pick<ChannelBot, "id" | "name">;
export type ChannelMember = { id: string; name: string; enabled: boolean };

export function ChannelsPanel({ channels, invites, open, refresh, focusForm }: {
  channels: Channel[]; invites: Invite[]; open: (threadId: string) => Promise<void>; refresh: () => Promise<void>; focusForm?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusForm) name.current?.focus(); }, [focusForm]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <div className="settings">
    {error && <p className="error" role="alert">{error}</p>}
    <section className="settings-section">
      <h2>站内邀请</h2>
      {invites.length ? <ul className="settings-list">{invites.map(invite => <li key={invite.id}>
        <div><strong>{invite.name}</strong><p className="muted">{invite.from} 邀请你加入</p></div>
        <div className="row-actions">
          <Button variant="default" disabled={busy} onClick={() => void run(async () => {
            const row = await post<{ threadId: string }>("/api/channels/invitations", { id: invite.id, accept: true });
            await refresh();
            await open(row.threadId);
          })}>加入频道</Button>
          <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
            await post("/api/channels/invitations", { id: invite.id, accept: false });
            await refresh();
          })}>婉拒</Button>
        </div>
      </li>)}</ul> : <p className="muted">当前没有待处理邀请。</p>}
    </section>
    <section className="settings-section">
      <h2>我的频道</h2>
      {channels.length ? <ul className="settings-list">{channels.map(channel => <li key={channel.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start">
        <div className="min-w-0"><strong>{channel.name}</strong>{channel.description && <p className="muted">{channel.description}</p>}</div>
        <Button variant="outline" className="max-md:min-h-11" onClick={() => void run(() => open(channel.threadId))}>打开频道</Button>
      </li>)}</ul> : <p className="muted">创建频道可和其他账号讨论，并调用绑定的 Bot。</p>}
      <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void run(async () => {
          const row = await post<{ threadId: string }>("/api/channels", { name: data.get("name"), description: data.get("description") });
          await refresh();
          await open(row.threadId);
        });
      }}>
        <h3>创建频道</h3>
        <Label className="field">频道名称<Input ref={name} data-creation-input name="name" maxLength={80} required /></Label>
        <Label className="field">频道说明<Input name="description" maxLength={400} /></Label>
        <div className="row-actions"><Button variant="default" disabled={busy}>创建频道</Button></div>
      </form>
    </section>
  </div>;
}

type Details = { channel: Channel; members: ChannelMember[]; bots: ChannelBot[]; canManage: boolean };

function BotBindingForm({ bots, busy, onBind, onCancel }: {
  bots: BindableBot[]; busy: boolean; onBind: (botId: string) => void; onCancel?: () => void;
}) {
  if (!bots.length) return <p className="muted">暂无可加入的 Bot。</p>;
  return <form className="inline-form" onSubmit={event => {
    event.preventDefault();
    const botId = new FormData(event.currentTarget).get("botId");
    if (!busy && typeof botId === "string" && bots.some(bot => bot.id === botId)) onBind(botId);
  }}>
    <Label className="field">选择 Bot<NativeSelect name="botId" required defaultValue="" disabled={busy} className="max-md:h-11">
      <option value="">选择可加入的 Bot</option>
      {bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
    </NativeSelect></Label>
    <div className="ml-auto flex flex-wrap gap-2">
      {onCancel && <Button type="button" variant="outline" className="max-md:min-h-11" disabled={busy} onClick={onCancel}>取消</Button>}
      <Button type="submit" className="max-md:min-h-11" disabled={busy}>{busy ? "正在添加…" : "加入 Bot"}</Button>
    </div>
  </form>;
}

export function ChannelBotBinding({ channelId, bots, onBound, onCancel }: {
  channelId: string; bots: BindableBot[]; onBound: () => Promise<void>; onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function bind(botId: string) {
    setBusy(true);
    setError("");
    try {
      await post("/api/channels/" + channelId, { action: "bind", botId });
      await onBound();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <div className="grid min-w-0 gap-3">
    {error && <p className="error" role="alert">{error}</p>}
    <BotBindingForm bots={bots} busy={busy} onBind={botId => void bind(botId)} onCancel={onCancel} />
  </div>;
}

export function ChannelSettings({ channelId, bindable, online, onChanged, onLeave }: {
  channelId: string; bindable: BindableBot[]; online: string[]; onChanged: () => Promise<void>; onLeave: () => void;
}) {
  const [details, setDetails] = useState<Details>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const url = "/api/channels/" + channelId;
  useEffect(() => {
    const controller = new AbortController();
    void request<Details>(url, { signal: controller.signal }).then(setDetails).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [url]);

  async function send(data: object, result: string, leave = false) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await post(url, data);
      if (leave) onLeave();
      else {
        setDetails(await request(url));
        await onChanged();
        setStatus(result);
      }
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }

  return <section className="channel-settings" aria-label="频道设置">
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {!details && !error && <p className="muted" role="status">正在读取成员与 Bot…</p>}
    {details && <>
      {details.canManage ? <form className="inline-form" onSubmit={event => {
        event.preventDefault();
        const element = event.currentTarget;
        const email = new FormData(element).get("email");
        void send({ action: "invite", email }, "邀请已发送。");
      }}>
        <Label className="field">成员邮箱<Input name="email" type="email" required placeholder="已注册账号的邮箱" /></Label>
        <Button variant="default" disabled={busy}>发送邀请</Button>
      </form> : <Button variant="outline" disabled={busy} onClick={() => void send({ action: "leave" }, "", true)}>退出频道</Button>}
      <h3>真人成员</h3>
      <ul className="settings-list" aria-label="频道成员">{details.members.map(member => <li key={member.id}>
        <div className="min-w-0">
          <span>{member.name}{member.id === details.channel.ownerId ? " · 创建者" : ""}</span>
          <p className="text-xs text-muted-foreground">{member.enabled ? online.includes(member.id) ? "在线" : "离线" : "停用"}</p>
        </div>
        {details.canManage && member.id !== details.channel.ownerId &&
          <Button variant="outline" disabled={busy} onClick={() => void send({ action: "remove-member", userId: member.id }, "成员已移除。")}>移除成员</Button>}
      </li>)}</ul>
      <h3>智能体</h3>
      {details.canManage && <BotBindingForm bots={bindable.filter(bot => !details.bots.some(bound => bound.id === bot.id))}
        busy={busy} onBind={botId => void send({ action: "bind", botId }, "Bot 已加入频道。")} />}
      <ul className="settings-list" aria-label="已绑定的 Bot">{details.bots.map(bot => <li key={bot.id}>
        <span>@{bot.name}</span>
        {details.canManage && <Button variant="outline" disabled={busy} onClick={() => void send({ action: "unbind", botId: bot.id }, "Bot 已移除。")}>移除 Bot</Button>}
      </li>)}</ul>
      {details.canManage && <div className="flex flex-wrap items-start gap-2 border-t pt-4">
        <ConnectionsPanel scope="channel" channelId={channelId} onSaved={onChanged} />
        {confirmDelete ? <div className="w-full space-y-2" role="group" aria-label="确认删除频道">
          <p className="text-sm">删除「{details.channel.name}」后，所有成员都将失去对频道及其线程的访问。</p>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void send({ action: "delete" }, "", true)}>确认删除频道</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</Button>
        </div> : <Button type="button" variant="outline" onClick={() => setConfirmDelete(true)}>删除频道</Button>}
      </div>}
    </>}
  </section>;
}
