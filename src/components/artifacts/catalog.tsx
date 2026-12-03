"use client";

import { useId, useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PreviewLink } from "@/components/chat/details";
import { artifactKinds, type ArtifactListing } from "@/shared/contracts/artifacts";
import { artifactTypes } from "./links";

const updateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

export function ArtifactCatalog({ items, ...actions }: {
  items: ArtifactListing[];
} & Pick<ComponentProps<typeof PreviewLink>, "onPreview" | "onReference" | "onSource" | "review">) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("");
  const [bot, setBot] = useState("");
  const [from, setFrom] = useState("");
  const id = useId();
  const publishers = new Map(items.flatMap(item => item.source?.botId && item.source.botName
    ? [[item.source.botId, item.source.botName] as const] : []));
  const term = title.trim().normalize("NFKC").toLocaleLowerCase();
  const lowerBound = from ? new Date(from + "T00:00:00").valueOf() : 0;
  const found = items.filter(item => (!kind || item.kind === kind) && (!bot || item.source?.botId === bot)
    && (!from || new Date(item.updatedAt).valueOf() >= lowerBound) && item.title.normalize("NFKC").toLocaleLowerCase().includes(term));

  if (!items.length) return <div className="px-5 py-8 text-sm">
    <p className="font-medium">此会话还没有产物。</p>
    <p className="mt-1.5 leading-relaxed text-muted-foreground">在消息中描述你需要的文档、表格或演示文稿。</p>
  </div>;

  return <div className="grid gap-3 p-3 sm:p-4">
    <div className="grid min-w-0 gap-2 rounded-lg border bg-background p-3 @sm:grid-cols-2">
      <Label htmlFor={id + "-title"} className="grid min-w-0 gap-1 @sm:col-span-2">搜索标题
        <Input id={id + "-title"} type="search" value={title} onChange={event => setTitle(event.target.value)} className="max-md:min-h-11" />
      </Label>
      <Label htmlFor={id + "-kind"} className="grid min-w-0 gap-1">类型
        <NativeSelect id={id + "-kind"} value={kind} onChange={event => setKind(event.target.value)} className="max-md:min-h-11">
          <option value="">全部类型</option>
          {artifactKinds.map(item => <option key={item} value={item}>{artifactTypes[item].label}</option>)}
        </NativeSelect>
      </Label>
      {publishers.size > 0 && <Label htmlFor={id + "-bot"} className="grid min-w-0 gap-1">来源 Bot
        <NativeSelect id={id + "-bot"} value={bot} onChange={event => setBot(event.target.value)} className="max-md:min-h-11">
          <option value="">所有 Bot</option>
          {[...publishers].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </NativeSelect>
      </Label>}
      <Label htmlFor={id + "-date"} className="grid min-w-0 gap-1">更新日期起
        <Input id={id + "-date"} type="date" value={from} onChange={event => setFrom(event.target.value)} className="min-w-0 max-md:min-h-11" />
      </Label>
    </div>
    {found.length ? <ul className="divide-y rounded-lg border bg-background text-sm" aria-label="产物结果">
      {found.map(item => <li key={item.id}>
        <PreviewLink item={item} kind={item.kind} {...actions} />
        <p className="px-3 pb-2.5 text-xs text-muted-foreground sm:px-4">
          <time dateTime={item.updatedAt}>{updateTime.format(new Date(item.updatedAt))}</time>
        </p>
      </li>)}
    </ul> : <p className="px-2 py-3 text-sm text-muted-foreground" role="status">没有匹配的产物。</p>}
  </div>;
}
