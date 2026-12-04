"use client";

import { useEffect, useRef, useState } from "react";
import { EllipsisIcon, MessageSquareIcon, PencilIcon, PlusIcon, UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ModelChoice, Skill } from "@/shared/contracts/config";
import { avatarIcon, avatarUploadLimit, botAvatarIcons, type BotAvatarIcon } from "@/shared/contracts/bot-avatar";
import { message, post, request } from "./api";
import { BotAvatar, BotGrid, botAvatarSymbols, type BotCardData } from "./bot-cards";
import { ConnectionsPanel, type Connection } from "./connections";
import { SkillCards, SkillsManager } from "./skills";

export type OwnBot = BotCardData & {
  kind: "private" | "system"; published: boolean; enabled: boolean;
  current: { id: string; description: string; soul: string; modelId: string | null };
  skillIds: string[]; mcpIds: string[];
};
export type SharedBot = BotCardData & { modelId?: string | null };
export type BotSettings = {
  bots: OwnBot[]; system: SharedBot[]; models: ModelChoice[]; skills: Skill[];
  demo: boolean; mcp: Connection[];
};

const avatarLabels: Record<BotAvatarIcon, string> = { bot: "机器人", sparkles: "星光", compass: "指南针", book: "书本", leaf: "叶子", rocket: "火箭" };

function BotEditor({ bot, settings, admin, busy, setBusy, onClose, onSaved }: {
  bot?: OwnBot; settings: BotSettings; admin: boolean; busy: boolean; setBusy: (value: boolean) => void;
  onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [kind, setKind] = useState(bot?.kind ?? "private");
  const [error, setError] = useState("");
  const [icon, setIcon] = useState<BotAvatarIcon | undefined>(() => avatarIcon(bot?.avatarUrl) ?? (bot?.avatarUrl ? undefined : "bot"));
  const [avatar, setAvatar] = useState<{ file: File; url: string }>();
  const upload = useRef<HTMLInputElement>(null);
  const avatarPreview = avatar?.url;
  useEffect(() => () => { if (avatarPreview) URL.revokeObjectURL(avatarPreview); }, [avatarPreview]);
  const choices = settings.skills.filter(skill => kind === "private" || skill.kind === "platform");
  const connections = settings.mcp.filter(row => row.enabled && row.scope === kind);
  return <>
    <DialogHeader><DialogTitle>{bot ? "编辑 Bot" : "创建 Bot"}</DialogTitle>
      <DialogDescription>{bot?.name ?? "选择头像和模型，可在 SOUL.md 中写下长期指令。"}</DialogDescription></DialogHeader>
    <form id="bot-form" className="grid min-w-0 gap-4" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(event.currentTarget);
      setBusy(true);
      setError("");
      try {
        const fields = {
          id: bot?.id, versionId: bot?.current.id, name: data.get("name"), kind,
          description: data.get("description") ?? undefined, soul: data.get("soul"),
          modelId: data.get("modelId") || null, avatarIcon: avatar ? undefined : icon,
          published: data.has("published"), enabled: data.has("enabled"), skillIds: data.getAll("skill"), mcpIds: data.getAll("mcp"),
        };
        if (avatar) {
          const body = new FormData();
          body.set("bot", JSON.stringify(fields));
          body.set("avatar", avatar.file);
          await request("/api/bots", { method: "POST", body });
        } else await post("/api/bots", fields);
        await onSaved();
      } catch (error) { setError(message(error)); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Label className="field">Bot 名称<Input autoFocus data-creation-input name="name" maxLength={80} defaultValue={bot?.name} required /></Label>
          <Label className="field">模型<NativeSelect name="modelId" required={!settings.demo} defaultValue={bot?.current.modelId ?? ""}>
            <option value="">{settings.demo ? "确定性演示模型" : "选择已启用的模型"}</option>
            {bot?.current.modelId && !settings.models.some(model => model.id === bot.current.modelId) &&
              <option value={bot.current.modelId}>已配置模型（当前不可用）</option>}
            {settings.models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.provider}</option>)}
          </NativeSelect></Label>
        </div>
        <fieldset className="min-w-0">
          <legend className="pb-2 text-sm font-medium">头像</legend>
          <div className="flex flex-wrap items-center gap-2.5">
            <BotAvatar name={bot?.name ?? "头像预览"} url={icon ? "bot-icon:" + icon : bot?.avatarUrl} preview={avatarPreview} />
            <div className="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label="内置头像">
              {botAvatarIcons.map(item => {
                const Icon = botAvatarSymbols[item];
                return <Button key={item} type="button" variant={icon === item && !avatar ? "secondary" : "ghost"}
                  size="icon" className="size-10 max-md:size-11" title={avatarLabels[item]} aria-label={avatarLabels[item]} aria-pressed={icon === item && !avatar}
                  onClick={() => { setIcon(item); setAvatar(undefined); setError(""); }}><Icon /></Button>;
              })}
            </div>
            <Input ref={upload} hidden aria-label="选择头像图片" type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file) return;
                if (!file.size || file.size > avatarUploadLimit) { setError("头像须在 1 MB 以内。"); return; }
                setAvatar({ file, url: URL.createObjectURL(file) });
                setError("");
              }} />
            <Button type="button" variant="outline" className="max-md:min-h-11" onClick={() => upload.current?.click()}><UploadIcon />上传图片</Button>
            {avatar && <span className="min-w-0 truncate text-xs text-muted-foreground" title={avatar.file.name}>{avatar.file.name}</span>}
          </div>
        </fieldset>
        <Label className="field">SOUL.md<Textarea name="soul" rows={6} maxLength={8000} defaultValue={bot?.current.soul} className="min-h-28 resize-y"
          placeholder="写下 Bot 在不同对话中应遵循的长期指令" /></Label>
        {admin && !bot && <Label className="field">类型<NativeSelect value={kind} onChange={event => setKind(event.target.value === "system" ? "system" : "private")}>
          <option value="private">私有 Bot</option><option value="system">系统 Bot</option>
        </NativeSelect></Label>}
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <Label className="check"><Checkbox name="enabled" defaultChecked={bot?.enabled ?? true} />启用</Label>
          {kind === "system" && <Label className="check"><Checkbox name="published" defaultChecked={bot?.published} />发布到系统 Bot 目录</Label>}
        </div>
        {choices.length > 0 && <fieldset className="min-w-0"><legend className="pb-2 text-sm font-medium">Skills</legend>
          <SkillCards skills={choices} selected={bot?.skillIds ?? []} />
        </fieldset>}
        {connections.length > 0 && <fieldset className="check-group"><legend>MCP 连接</legend>{connections.map(row =>
          <Label className="check" key={row.id}><Checkbox name="mcp" value={row.id} defaultChecked={bot?.mcpIds.includes(row.id)} />{row.name}</Label>)}
        </fieldset>}
        {bot && <details className="rounded-md border px-3 py-2">
          <summary className="min-h-8 cursor-pointer content-center text-sm font-medium">Bot 说明</summary>
          <Label className="field mt-3">说明<Textarea name="description" rows={3} maxLength={8000} defaultValue={bot.current.description} /></Label>
        </details>}
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <DialogFooter>
        <Button variant="outline" type="button" className="max-md:min-h-11" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" className="max-md:min-h-11" disabled={busy}>{busy ? "保存中…" : bot ? "保存 Bot" : "创建 Bot"}</Button>
      </DialogFooter>
    </form>
  </>;
}

export function BotPanel({ settings, admin, reload, open, focusForm }: {
  settings: BotSettings; admin: boolean; reload: () => Promise<void>; open: (botId: string) => Promise<void>; focusForm?: boolean;
}) {
  const [editor, setEditor] = useState<OwnBot | "new" | undefined>(focusForm ? "new" : undefined);
  const [opening, setOpening] = useState<string>();
  const [editorBusy, setEditorBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const create = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const active = (bot: BotCardData, disabled?: boolean) => <Button type="button" variant="outline" size="sm"
    className="max-md:min-h-11" disabled={disabled || Boolean(opening)} onClick={async () => {
      setOpening(bot.id);
      setError("");
      try { await open(bot.id); }
      catch (error) { setError(message(error)); }
      finally { setOpening(undefined); }
    }}><MessageSquareIcon />{opening === bot.id ? "正在打开…" : "打开 Chat"}</Button>;
  const catalog = settings.system.filter(bot => !settings.bots.some(own => own.id === bot.id));
  return <div className="settings">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav className="flex flex-wrap gap-1" aria-label="Bot 分区">
        <Button asChild variant="ghost" size="sm"><a href="#system-bots">系统 Bot</a></Button>
        <Button asChild variant="ghost" size="sm"><a href="#skills">Skills</a></Button>
        <Button asChild variant="ghost" size="sm"><a href="#mcp">MCP</a></Button>
      </nav>
      <Button ref={create} type="button" className="max-md:min-h-11" onClick={event => { trigger.current = event.currentTarget; setEditor("new"); }}><PlusIcon />创建 Bot</Button>
    </div>
    {status && <p role="status" className="mt-2 text-sm">{status}</p>}
    {error && <p role="alert" className="error mt-2">{error}</p>}
    <section className="settings-section" aria-label="可管理的 Bot">
      {settings.bots.length ? <BotGrid bots={settings.bots.map(bot => ({ ...bot, description: bot.current.description }))}
        label="可管理的 Bot" action={bot => active(bot, !bot.enabled || (bot.kind === "system" && !bot.published))}
        detail={bot => !bot.enabled || (bot.kind === "system" && !bot.published) ? <p className="mt-0.5 text-xs text-muted-foreground">
          {!bot.enabled ? "已停用" : "未公开"}</p> : undefined}
        menu={bot => <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className="max-md:size-10"
            data-bot-menu={bot.id} aria-label={"Bot 操作 · " + bot.name}><EllipsisIcon /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => {
            trigger.current = document.querySelector(`[data-bot-menu="${bot.id}"]`);
            setEditor(bot);
          }}><PencilIcon />编辑 Bot</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>} /> : <div className="rounded-xl border border-dashed px-5 py-7">
        <h2>还没有 Bot</h2><p className="mt-1 text-sm text-muted-foreground">创建自己的 Bot，或从系统 Bot 目录打开 Chat。</p>
      </div>}
    </section>
    <section id="system-bots" className="settings-section">
      <h2>系统 Bot</h2>
      {catalog.length ? <BotGrid bots={catalog} label="系统 Bot 目录" action={bot => active(bot)} />
        : <p className="muted">暂无其他可使用的系统 Bot。</p>}
    </section>
    <SkillsManager onSaved={reload} />
    <section className="settings-section" id="mcp"><h2>MCP</h2><ConnectionsPanel scope="private" onSaved={reload} /></section>
    <Dialog open={Boolean(editor)} onOpenChange={open => { if (!open && !editorBusy) setEditor(undefined); }}>
      <DialogContent className="max-w-2xl" showClose={!editorBusy} onCloseAutoFocus={event => {
        event.preventDefault();
        (trigger.current?.isConnected ? trigger.current : create.current)?.focus();
      }}>
        {editor && <BotEditor key={editor === "new" ? "new" : editor.id} bot={editor === "new" ? undefined : editor}
          settings={settings} admin={admin} busy={editorBusy} setBusy={setEditorBusy} onClose={() => setEditor(undefined)} onSaved={async () => {
            await reload();
            setEditor(undefined);
            setStatus("Bot 已保存。");
          }} />}
      </DialogContent>
    </Dialog>
  </div>;
}
