"use client";

import { useEffect, useState } from "react";
import { PaperclipIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { TaskOptions } from "@/shared/contracts/chat";
import { message, request } from "../api";

type Asset = { id: string; name: string };

function Materials({ id, selected, update }: { id: string; selected: string[]; update: (ids: string[]) => void }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = "/api/threads/" + id + "/assets";
  useEffect(() => {
    const controller = new AbortController();
    void request<Asset[]>(endpoint, { signal: controller.signal }).then(setAssets).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [endpoint]);
  return <div className="grid gap-4 px-4 pb-5 text-sm">
    {error && <p role="alert" className="error">{error}</p>}
    <form className="grid gap-2" onSubmit={async event => {
      event.preventDefault();
      event.stopPropagation();
      const element = event.currentTarget;
      setBusy(true);
      setError("");
      try {
        const asset = await request<Asset>(endpoint, { method: "POST", body: new FormData(element) });
        setAssets(values => [asset, ...values]);
        update([...selected, asset.id]);
        element.reset();
      } catch (error) { setError(message(error)); }
      finally { setBusy(false); }
    }}>
      <Label className="field">上传图片<Input name="file" type="file" required accept="image/png,image/jpeg,image/webp" /></Label>
      <Button className="justify-self-start" disabled={busy || selected.length >= 8}>{busy ? "上传中…" : "上传并选中"}</Button>
    </form>
    {!!assets.length && <fieldset className="check-group"><legend>本次消息引用的图片</legend>{assets.map(asset =>
      <Label className="check break-all" key={asset.id}><Checkbox checked={selected.includes(asset.id)}
        disabled={!selected.includes(asset.id) && selected.length >= 8} onCheckedChange={checked =>
          update(checked ? [...selected, asset.id] : selected.filter(id => id !== asset.id))} />{asset.name}</Label>)}</fieldset>}
  </div>;
}

export function Attachments({ threadId, options, referenceTitle, onAssets, clearReference }: {
  threadId: string; options?: TaskOptions; referenceTitle?: string;
  onAssets: (ids: string[]) => void; clearReference: () => void;
}) {
  const selected = options?.assetIds ?? [];
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <Sheet>
      <SheetTrigger asChild><Button variant="ghost" size="icon-sm" type="button" aria-label="添加素材" title="添加素材" className="max-md:size-11">
        <PaperclipIcon />
      </Button></SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-sm">
        <SheetHeader><SheetTitle>添加素材</SheetTitle><SheetDescription>选择要随下一条消息发送的图片。</SheetDescription></SheetHeader>
        <div className="min-h-0 overflow-y-auto"><Materials id={threadId} selected={selected} update={onAssets} /></div>
      </SheetContent>
    </Sheet>
    {selected.length > 0 && <span className="text-xs text-muted-foreground" role="status">已选择 {selected.length} 张图片</span>}
    {referenceTitle && <div className="flex max-w-full items-center gap-2 rounded-md bg-muted px-2 text-xs" role="status">
      <span className="min-w-0 truncate">引用 {referenceTitle}</span>
      <Button variant="ghost" size="xs" type="button" onClick={clearReference}>移除</Button>
    </div>}
  </div>;
}
