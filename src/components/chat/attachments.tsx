"use client";

import { useCallback, useEffect, useState } from "react";
import { PaperclipIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isImageAsset, type ChatAsset } from "@/shared/contracts/chat";
import { message, request } from "../api";

type MaterialsStatus = { assets: ChatAsset[]; referenceAvailable: boolean };
type Results = { url: string; status?: MaterialsStatus; failed?: boolean };
export const acceptsImage = (file: File) => ["image/png", "image/jpeg", "image/webp"].includes(file.type);
export function uploadMaterial(threadId: string, file: File, draftBotId?: string) {
  const body = new FormData();
  body.set("file", file);
  return request<ChatAsset>(`/api/threads/${threadId}/assets${draftBotId ? "?draftFor=" + draftBotId : ""}`, { method: "POST", body });
}

export function useDraftMaterials(threadId: string, ids: string[], reference?: string, draftBotId?: string) {
  const params = new URLSearchParams();
  for (const id of ids) params.append("asset", id);
  if (reference) params.set("reference", reference);
  const needsCheck = params.size > 0;
  if (draftBotId) params.set("draftFor", draftBotId);
  const url = needsCheck ? `/api/threads/${threadId}/assets?${params}` : "";
  const [result, setResult] = useState<Results>();
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount(value => value + 1), []);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void request<MaterialsStatus>(url, { signal: controller.signal }).then(status => {
      if (!controller.signal.aborted) setResult({ url, status });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ url, failed: true });
    });
    return () => controller.abort();
  }, [url, refreshCount]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  const current = result?.url === url ? result : undefined;
  const loaded = current?.status;
  return { refresh, assets: loaded?.assets ?? [], checking: Boolean(url && !current), failed: current?.failed === true,
    unavailable: loaded ? ids.filter(id => !loaded.assets.some(asset => asset.id === id)) : [], referenceAvailable: loaded?.referenceAvailable,
  };
}

function Materials({ id, draftBotId, selected, chosen, canSelectImages, toggle, onFiles, uploading, uploadErrors }: {
  id: string; selected: string[]; chosen: ChatAsset[]; canSelectImages: boolean; toggle: (id: string, checked: boolean) => void;
  draftBotId?: string; onFiles: (files: File[]) => Promise<void>; uploading: boolean; uploadErrors?: React.ReactNode;
}) {
  const [assets, setAssets] = useState<ChatAsset[]>([]);
  const [error, setError] = useState("");
  const endpoint = "/api/threads/" + id + "/assets" + (draftBotId ? "?draftFor=" + draftBotId : "");
  useEffect(() => {
    const controller = new AbortController();
    void request<ChatAsset[]>(endpoint, { signal: controller.signal }).then(setAssets).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [endpoint]);
  const items = [...assets, ...chosen.filter(item => !assets.some(asset => asset.id === item.id))];
  const canUpload = canSelectImages && selected.length < 8;
  return <div className="grid min-w-0 gap-4 px-4 pb-5 text-sm">
    {error && <p role="alert" className="error">{error}</p>}
    {uploadErrors}
    <form className="grid gap-2" onSubmit={async event => {
      event.preventDefault();
      event.stopPropagation();
      if (!canUpload || uploading) return;
      const element = event.currentTarget;
      const files = new FormData(element).getAll("file").filter((file): file is File => file instanceof File);
      element.reset();
      await onFiles(files);
    }}>
      <Label className="field">上传图片<Input name="file" type="file" disabled={!canUpload || uploading} required multiple
        accept="image/png,image/jpeg,image/webp" /></Label>
      <Button className="justify-self-start" disabled={!canUpload || uploading}>{uploading ? "上传中…" : "上传并选中"}</Button>
    </form>
    {items.length > 0 && <fieldset className="check-group"><legend>本次消息引用的素材</legend>{items.map(asset =>
      <Label className="check wrap-anywhere" key={asset.id}><Checkbox checked={selected.includes(asset.id)}
        disabled={!selected.includes(asset.id) && (selected.length >= 8 || (isImageAsset(asset.type) && !canSelectImages))}
        onCheckedChange={checked => toggle(asset.id, checked === true)} />{asset.name}</Label>)}</fieldset>}
  </div>;
}

export function Attachments({ threadId, draftBotId, ids, reference, canSelectImages, imageHint, status, toggle, clearReference,
  onFiles, uploading, uploadErrors }: {
  threadId: string; ids: string[]; reference?: { versionId: string; title: string }; canSelectImages: boolean; imageHint: string;
  status: ReturnType<typeof useDraftMaterials>; toggle: (id: string, checked: boolean) => void; clearReference: () => void;
  draftBotId?: string; onFiles: (files: File[]) => Promise<void>; uploading: boolean; uploadErrors?: React.ReactNode;
}) {
  const imageCount = status.assets.filter(asset => isImageAsset(asset.type)).length;
  const materialCount = status.assets.length;
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Sheet onOpenChange={open => { if (open) status.refresh(); }}>
        <SheetTrigger asChild><Button variant="ghost" size="icon-sm" type="button" aria-label="添加素材" title="添加素材" className="max-md:size-11">
          <PaperclipIcon />
        </Button></SheetTrigger>
        <SheetContent className="w-full gap-0 sm:max-w-sm">
          <SheetHeader><SheetTitle>添加素材</SheetTitle><SheetDescription>{imageHint}</SheetDescription></SheetHeader>
          <div className="min-h-0 overflow-y-auto"><Materials id={threadId} draftBotId={draftBotId} selected={ids} chosen={status.assets}
            canSelectImages={canSelectImages} toggle={toggle} onFiles={onFiles} uploading={uploading} uploadErrors={uploadErrors} /></div>
        </SheetContent>
      </Sheet>
      {materialCount > 0 && <span className="text-xs text-muted-foreground" role="status">
        {imageCount === materialCount ? `已选择 ${imageCount} 张图片` : `已选择 ${materialCount} 项素材`}
      </span>}
    </div>
    {(ids.length > 0 || reference) && <div className="order-last col-span-full flex max-h-20 basis-full flex-wrap items-center gap-1.5 overflow-y-auto" aria-label="已选素材">
      {ids.map((id, index) => {
        const asset = status.assets.find(asset => asset.id === id);
        const name = asset?.name;
        const missing = status.unavailable.includes(id);
        const label = name ?? (missing ? `素材 ${index + 1} 不可用` : `素材 ${index + 1}`);
        return <span key={id} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-muted pl-2 text-xs">
          {asset && isImageAsset(asset.type) ? <a href={`/api/assets/${id}/content`} target="_blank" rel="noreferrer"
            className="flex min-w-0 items-center gap-1.5 hover:underline" aria-label={"预览 " + asset.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/assets/${id}/content`} alt="" className="size-7 shrink-0 rounded object-cover" />
            <span className="truncate">{label}</span>
          </a> : <span title={label} className="truncate">{label}</span>}
          <Button variant="ghost" size="icon-xs" type="button" className="shrink-0 max-md:size-9" aria-label={`移除 ${label}`}
            onClick={() => toggle(id, false)}><XIcon aria-hidden="true" /></Button>
        </span>;
      })}
      {reference && <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-muted pl-2 text-xs">
        <span className="truncate">{status.referenceAvailable === false ? "引用版本不可用" : `引用 ${reference.title}`}</span>
        <Button variant="ghost" size="xs" type="button" className="shrink-0 max-md:h-9" onClick={clearReference}>移除引用</Button>
      </span>}
    </div>}
  </>;
}

export function MessageAsset({ asset }: { asset: ChatAsset }) {
  const [unavailable, setUnavailable] = useState(false);
  const href = `/api/assets/${asset.id}/content`;
  if (unavailable) return <span className="text-xs text-muted-foreground">{asset.name}（素材暂不可用）</span>;
  if (!isImageAsset(asset.type)) return <a className="underline underline-offset-2" href={href}>{asset.name}</a>;
  return <a className="grid min-w-0 gap-1 rounded-md text-xs underline-offset-2 hover:underline" href={href} target="_blank" rel="noreferrer">
    {/* The authenticated asset route checks access for each request. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="max-h-48 w-auto max-w-full rounded-md object-contain" src={href} alt={asset.name}
      width={asset.width} height={asset.height} loading="lazy" onError={() => setUnavailable(true)} />
    <span>{asset.name}</span>
  </a>;
}
