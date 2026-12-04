"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronRightIcon, DownloadIcon, FileTextIcon, FolderOpenIcon, PencilIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "@/components/markdown";
import type { Publication } from "@/shared/contracts/artifacts";
import { botFiles, type BotContent, type BotDocument, type BotFile } from "@/shared/contracts/bot-content";
import { uuid } from "@/shared/contracts/chat";
import { message, request } from "../api";
import { BotAvatar, type BotCardData } from "../bot-cards";
import { artifactTypes } from "./links";
import { ArtifactPane } from "./pane";
import { Preview } from "./preview";

const roleLabels = { private: "私人会话", owner: "频道创建者", member: "频道成员" };
const fileLabels = { "MEMORY.md": "记忆与交付记录", "SOUL.md": "Bot 人格与场景" };
const entry = "botbotContentEntry";
type Selection = { botId: string; file?: string; version?: string };

export function useBotContentView(active: boolean, trigger: RefObject<HTMLButtonElement | null>) {
  const search = useSearchParams();
  const bot = uuid.safeParse(search.get("content"));
  const opened = active && bot.success;
  const selection = opened ? { botId: bot.data, file: search.get("file") ?? undefined, version: search.get("version") ?? undefined } : undefined;
  const wasOpen = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active && wasOpen.current && !opened) {
      (opener.current?.isConnected ? opener.current : trigger.current)?.focus({ preventScroll: true });
      opener.current = null;
    }
    wasOpen.current = opened;
  }, [active, opened, trigger]);

  function write(next: Selection | undefined, push = false) {
    const url = new URL(window.location.href);
    for (const key of ["content", "file", "version"]) url.searchParams.delete(key);
    if (next) {
      url.searchParams.set("content", next.botId);
      if (next.file) url.searchParams.set("file", next.file);
      if (next.version) url.searchParams.set("version", next.version);
    }
    const managed = push || window.history.state?.[entry] === true;
    if (push) window.history.pushState({ [entry]: true }, "", url);
    else window.history.replaceState(managed && next ? { [entry]: true } : null, "", url);
  }

  return {
    selection,
    open: (botId: string, file?: string, version?: string, source?: HTMLButtonElement) => {
      if (!opened) opener.current = source ?? trigger.current;
      write({ botId, file, version }, !opened);
    },
    select: (file?: string, version?: string) => { if (selection) write({ botId: selection.botId, file, version }); },
    close: () => {
      if (window.history.state?.[entry] === true) window.history.back();
      else write(undefined);
    },
  };
}

export function BotContentButton({ bots, preferred, trigger, view }: {
  bots: BotCardData[]; preferred?: string; trigger: RefObject<HTMLButtonElement | null>; view: ReturnType<typeof useBotContentView>;
}) {
  if (!bots.length) return null;
  const current = bots.find(bot => bot.id === preferred) ?? (bots.length === 1 ? bots[0] : undefined);
  const props = {
    ref: trigger, type: "button" as const, size: "sm" as const, variant: "secondary" as const,
    className: "min-h-10 gap-1.5 px-2.5 max-md:min-h-11", "aria-controls": view.selection ? "bot-content" : undefined,
  };
  const label = <><FolderOpenIcon aria-hidden="true" className="max-[360px]:hidden" />查看内容</>;
  if (current) return <Button {...props} aria-expanded={Boolean(view.selection)} title={current.name}
    onClick={() => view.selection ? view.close() : view.open(current.id)}>{label}</Button>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button {...props}>{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="max-h-[60dvh] min-w-44 overflow-y-auto" aria-label="选择要查看的 Bot">
      {bots.map((bot, index) => <DropdownMenuItem key={bot.id} className="min-h-11 gap-2"
        onSelect={() => view.open(bot.id)}>
        <BotAvatar compact name={bot.name} url={bot.avatarUrl} />
        <span className="min-w-0">
          <span className="block truncate">{bot.name}</span>
          {bots.filter(other => other.name === bot.name).length > 1 &&
            <span className="block truncate text-xs text-muted-foreground">{bot.description || "频道 Bot " + (index + 1)}</span>}
        </span>
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

type PaneProps = {
  threadId: string; draft?: boolean; docked: boolean; refreshKey?: number;
  view: ReturnType<typeof useBotContentView>;
  onReference?: (item: Publication, botId: string) => void;
  onSource?: (threadId: string, messageId: string) => void;
};

export function BotContentPane({ view, ...props }: PaneProps) {
  const selected = view.selection;
  if (!selected) return null;
  return <Content key={props.threadId + ":" + selected.botId + ":" + (selected.file ?? "")}
    {...props} view={view} selected={selected} />;
}

function Content({ selected, threadId, draft, docked, refreshKey, view, onReference, onSource }: PaneProps & { selected: Selection }) {
  const target = useMemo(() => ({ threadId, botId: selected.botId }), [threadId, selected.botId]);
  const query = new URLSearchParams({ thread: threadId, bot: selected.botId });
  if (draft) query.set("draft", "1");
  const file = botFiles.find(name => name === selected.file);
  if (file) query.set("file", file);
  if (file === "MEMORY.md" && typeof window !== "undefined") {
    query.set("timeZone", Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  const endpoint = "/api/bot-content?" + query;
  const artifactId = uuid.safeParse(selected.file);
  if (artifactId.success && !draft) {
    const version = uuid.safeParse(selected.version);
    return <Preview id={artifactId.data} initialVersion={version.data} target={target}
      pane={{ title: "文件预览", docked, onClose: view.close, onBack: () => view.select(), onSource,
        onReference: onReference && (item => { view.close(); onReference(item, selected.botId); }),
        onVersion: id => view.select(artifactId.data, id) }} />;
  }
  return <ContentDocuments docked={docked} file={file} endpoint={endpoint} view={view} refreshKey={refreshKey} />;
}

function ContentDocuments({ docked, file, endpoint, view, refreshKey }: {
  docked: boolean; file?: BotFile; endpoint: string; view: PaneProps["view"]; refreshKey?: number;
}) {
  const [result, setResult] = useState<BotContent | BotDocument>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [edit, setEdit] = useState<BotDocument["editable"]>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [editError, setEditError] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void request<BotContent | BotDocument>(endpoint, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setResult(value); setFailure(""); } })
      .catch(error => { if (!controller.signal.aborted) { setResult(undefined); setFailure(message(error)); } });
    return () => controller.abort();
  }, [endpoint, retry, refreshKey]);

  const subtitle = result && [result.botName, result.context, result.role === "private" ? undefined : roleLabels[result.role]].filter(Boolean).join(" · ");
  return <ArtifactPane docked={docked} title={file ?? "内容"} subtitle={subtitle} closeLabel="关闭内容" onClose={view.close}
    onBack={file ? () => view.select() : undefined} bodyLabel={file ? "文档预览" : "内容列表"}
    action={file && result && <>
      {"editable" in result && result.editable && <Button ref={editButton} size="sm" variant="ghost" type="button"
        className="max-md:min-h-11" disabled={Boolean(edit)} onClick={() => {
          setEdit(result.editable); setSaved(false); setEditError("");
        }}><PencilIcon />编辑<span className="sr-only"> SOUL.md</span></Button>}
      <Button asChild size="sm" variant="outline" className="max-md:min-h-11">
        <a href={endpoint + "&download=1"} download={file}><DownloadIcon />下载<span className="sr-only"> {file}</span></a>
      </Button>
    </>}>
    {failure && <Alert variant="destructive" className="m-4 w-auto"><AlertDescription>{failure}
      <Button type="button" variant="link" onClick={() => { setFailure(""); setRetry(value => value + 1); }}>重试</Button>
    </AlertDescription></Alert>}
    {!result && !failure && <div role="status" aria-label="正在读取内容" className="grid gap-3 p-5">
      <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-3/4" />
    </div>}
    {saved && <p role="status" className="px-5 pt-4 text-sm">SOUL.md 已保存。</p>}
    {edit && <form className="mx-auto grid max-w-[70ch] gap-3 p-5" onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      const soul = new FormData(event.currentTarget).get("soul");
      setSaving(true);
      setEditError("");
      try {
        await request(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ soul, versionId: edit.versionId }) });
        setEdit(undefined);
        setSaved(true);
        setRetry(value => value + 1);
        requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
      } catch (error) { setEditError(message(error)); }
      finally { setSaving(false); }
    }}>
      <Label className="field">SOUL.md<Textarea name="soul" autoFocus rows={10} disabled={saving} maxLength={8000} defaultValue={edit.soul} /></Label>
      {editError && <p role="alert" className="error">{editError}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" type="button" disabled={saving} className="max-md:min-h-11" onClick={() => {
          setEdit(undefined);
          requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
        }}>取消</Button>
        <Button type="submit" className="max-md:min-h-11" disabled={saving}>{saving ? "保存中…" : "保存 SOUL.md"}</Button>
      </div>
    </form>}
    {!edit && result && "markdown" in result && <article className="artifact-document mx-auto max-w-[70ch] px-5 py-5 text-sm leading-relaxed wrap-anywhere">
      <Markdown text={result.markdown.replace(/^# [^\n]+\n\n/, "")} document />
    </article>}
    {result && "artifacts" in result && <div className="grid gap-5 p-4 sm:p-5">
      <section aria-label="Bot 文档">
        <ul className="divide-y">
          {botFiles.map(name => <li key={name}><ContentItem title={name} detail={fileLabels[name]} icon={FileTextIcon} onOpen={() => view.select(name)} /></li>)}
        </ul>
      </section>
      <section aria-labelledby="bot-files-heading">
        <h3 id="bot-files-heading" className="mb-1.5 px-2.5 text-sm font-semibold">文件</h3>
        {result.artifacts.length ? <ul className="divide-y">
          {result.artifacts.map(item => <li key={item.id}><ContentItem title={item.title}
            detail={artifactTypes[item.kind].label + " · 第 " + item.version + " 版"} icon={artifactTypes[item.kind].Icon}
            onOpen={() => view.select(item.id, item.versionId)} /></li>)}
        </ul> : <p className="px-2.5 py-2 text-sm text-muted-foreground">这个场景还没有生成文件。</p>}
      </section>
    </div>}
  </ArtifactPane>;
}

function ContentItem({ title, detail, icon: Icon, onOpen }: {
  title: string; detail: string; icon: typeof FileTextIcon; onOpen: () => void;
}) {
  return <button className="content-item" type="button" onClick={onOpen}>
    <span className="bot-avatar grid size-9 shrink-0 place-items-center rounded-md"><Icon className="size-4" aria-hidden="true" /></span>
    <span className="grid min-w-0 flex-1 gap-0.5"><span className="font-medium wrap-anywhere">{title}</span>
      <span className="text-xs text-muted-foreground">{detail}</span></span>
    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </button>;
}
