"use client";

import { useEffect, useId, useState } from "react";
import { Columns2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { ArtifactVersionView } from "@/shared/contracts/artifacts";
import type { SlideSpec } from "@/shared/contracts/slides";
import { ArtifactContentView } from "./content";
import { DownloadVersion } from "./download";
import { artifactApiHref } from "./links";

function slideContent(slide: SlideSpec["slides"][number]) {
  switch (slide.layout) {
    case "cover": return [slide.subtitle];
    case "body": return slide.bullets;
    case "columns": return [...slide.left, ...slide.right];
    case "metrics": return slide.metrics.map(item => item.label + " " + item.value);
    case "table": return [slide.headers.join(" · "), ...slide.rows.map(row => row.join(" · "))];
    case "chart": return slide.bars.map(item => item.label + " " + item.value);
  }
}

function VersionContent({ item }: { item: ArtifactVersionView }) {
  if (item.kind !== "slide_deck") return <ArtifactContentView content={item} embedded />;
  return <ol className="grid gap-3 p-3 text-sm">
    {item.spec.slides.map((slide, index) => <li key={index} className="rounded-md border px-3 py-2 wrap-anywhere">
      <strong>{index + 1}. {slide.title}</strong>
      <ul className="mt-1 list-disc pl-4">{slideContent(slide).map((line, index) => <li key={index}>{line}</li>)}</ul>
      {slide.sources?.length ? <p className="mt-1 text-xs text-muted-foreground">来源 · {slide.sources.join("、")}</p> : null}
    </li>)}
  </ol>;
}

export function VersionComparison({ current, target }: { current: ArtifactVersionView; target?: { botId: string; threadId: string } }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [state, setState] = useState<{ version: string; value?: ArtifactVersionView; failed?: boolean }>();
  const [reload, setReload] = useState(0);
  const selectId = useId();
  const others = current.versions.filter(row => row.id !== current.versionId);
  const version = others.find(row => row.id === selected)?.id ?? others[0]?.id;
  useEffect(() => {
    if (!open || !version) return;
    const controller = new AbortController();
    void fetch(artifactApiHref(current.id, version, target), { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Comparison unavailable");
        const value: ArtifactVersionView = await response.json();
        if (!controller.signal.aborted) setState({ version, value });
      }).catch(() => { if (!controller.signal.aborted) setState({ version, failed: true }); });
    return () => controller.abort();
  }, [open, version, reload, current.id, target]);
  if (!others.length) return null;
  const comparison = state?.version === version ? state : undefined;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" variant="ghost" size="sm" className="max-md:min-h-11"><Columns2Icon />对比版本</Button></DialogTrigger>
    <DialogContent className="sm:max-w-5xl">
      <DialogHeader><DialogTitle>对比版本</DialogTitle><DialogDescription>{current.title}</DialogDescription></DialogHeader>
      <Label htmlFor={selectId} className="grid w-fit gap-1">对比对象
        <NativeSelect id={selectId} value={version} onChange={event => setSelected(event.target.value)} className="max-md:min-h-11">
          {others.map(item => <option key={item.id} value={item.id}>第 {item.version} 版{item.id === current.currentId ? " · 当前" : ""}</option>)}
        </NativeSelect>
      </Label>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {[current, comparison?.value].map((item, index) => <section key={item?.versionId ?? "peer"} className="min-w-0 rounded-md border" aria-label={index ? "对比版本" : "已选版本"}>
          {item ? <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
              <h3 className="text-sm font-semibold">第 {item.version} 版{item.versionId === item.currentId ? " · 当前" : ""}</h3>
              <DownloadVersion item={item} compact target={target} />
            </div>
            <div className="max-h-[45dvh] min-w-0 overflow-auto overscroll-contain" tabIndex={0}
              aria-label={`第 ${item.version} 版内容`}><VersionContent item={item} /></div>
          </> : comparison?.failed ? <div className="p-3 text-sm text-destructive" role="alert">无法加载所选对比版本。
            <Button type="button" variant="ghost" onClick={() => { setState(undefined); setReload(value => value + 1); }}>重试加载</Button>
          </div> : <p role="status" className="p-3 text-sm text-muted-foreground">正在读取对比版本…</p>}
        </section>)}
      </div>
    </DialogContent>
  </Dialog>;
}
