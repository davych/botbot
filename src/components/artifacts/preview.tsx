"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ArrowUpRightIcon, ChevronLeftIcon, ChevronRightIcon, CornerUpLeftIcon, MaximizeIcon, QuoteIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { SlideRenderer } from "./slide-renderer";
import { ArtifactContentView } from "./content";
import { artifactHref, artifactTypes } from "./links";
import { ArtifactPane } from "./pane";
import { ReviewButton, type ReviewAction } from "./review-button";
import type { ArtifactVersionView, Publication } from "@/shared/contracts/artifacts";
import { DownloadVersion } from "./download";
import { VersionComparison } from "./version-comparison";
const loadError = "加载预览失败，请重试。";

export function Preview({ id, initialVersion, pane }: {
  id: string; initialVersion?: string;
  pane?: { title: string; docked: boolean; onClose: () => void; onReference: (item: Publication) => void;
    onSource?: (threadId: string, messageId: string) => void; review?: ReviewAction };
}) {
  const [data, setData] = useState<ArtifactVersionView>();
  const [version, setVersion] = useState(initialVersion);
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [fullscreenError, setFullscreenError] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const selectId = useId();
  const loading = Boolean(version && data?.versionId !== version && !error);
  const selected = data?.kind === "slide_deck" ? data.spec.slides[page] : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const response = await fetch("/api/artifacts/" + id + (version ? "?version=" + version : ""), { cache: "no-store", signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status >= 500) throw new Error(loadError);
      if (!response.ok) {
        setData(undefined);
        setError(response.status === 401 ? "请先登录。" : "无法访问该预览版本。");
        return;
      }
      const result = await response.json();
      if (controller.signal.aborted) return;
      setData(result);
      setPage(0);
      setFullscreenError(false);
      setError("");
    })().catch(() => {
      if (!controller.signal.aborted) {
        setError(loadError);
      }
    });
    return () => controller.abort();
  }, [id, version, retry]);

  const title = data?.title ?? pane?.title ?? "产物预览";
  const ready = data && !loading && !error;
  const publication = ready ? { id, title, versionId: data.versionId, version: data.version, kind: data.kind, source: data.source } : undefined;
  const controls = data && <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
    <Label htmlFor={selectId} className="shrink-0 gap-1.5 sm:gap-2">版本<NativeSelect id={selectId} aria-label="版本"
      className="max-sm:h-11 max-sm:pl-2" value={version ?? data.versionId} onChange={event => {
      setError("");
      setVersion(event.target.value);
      if (!pane) {
        const address = new URL(window.location.href);
        address.searchParams.set("version", event.target.value);
        window.history.replaceState(null, "", address);
      }
    }}>
      {data.versions.map(item => <option value={item.id} key={item.id}>第 {item.version} 版{item.id === data.currentId ? "（当前）" : ""}</option>)}
    </NativeSelect></Label>
    {publication && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
      {publication.source && <Button asChild variant="ghost" size="icon" className="max-md:size-11" aria-label="查看原请求" title="查看原请求">
        <Link href={`/?thread=${publication.source.threadId}&message=${publication.source.messageId}`} onNavigate={event => {
          if (!pane?.onSource || !publication.source) return;
          event.preventDefault();
          pane.onSource(publication.source.threadId, publication.source.messageId);
        }}><CornerUpLeftIcon /></Link>
      </Button>}
      <VersionComparison key={"compare:" + data.versionId} current={data} />
      {pane?.review && <ReviewButton item={publication} action={pane.review} />}
      {pane && <Button type="button" size="icon" variant="ghost" className="max-sm:size-11" aria-label="引用预览版本" title="引用预览版本"
        onClick={() => pane.onReference(publication)}><QuoteIcon /></Button>}
      <DownloadVersion key={"download:" + data.versionId} item={data} compact={Boolean(pane)} />
    </div>}
  </div>;

  const body = <>
    {error && <div className="p-4"><Alert variant="destructive"><AlertDescription>{error}
      {error === loadError && <Button variant="outline" size="sm" className="mt-2" onClick={() => {
        setError("");
        setRetry(value => value + 1);
      }}>重试</Button>}
    </AlertDescription></Alert></div>}
    {(!data || loading) && !error && <div className="mx-auto w-full max-w-3xl p-5" role="status" aria-label="正在读取预览">
      <Skeleton className="aspect-video w-full" />
    </div>}
    {ready && data.kind !== "slide_deck" && <ArtifactContentView content={data} embedded={Boolean(pane)} />}
    {ready && data.kind === "slide_deck" && selected && <div className="flex min-h-full min-w-0 flex-col @3xl:grid @3xl:grid-cols-[13.5rem_minmax(0,1fr)]">
      <nav className="flex min-w-0 gap-1 overflow-x-auto border-b bg-sidebar p-2 @3xl:flex-col @3xl:overflow-visible @3xl:border-r @3xl:border-b-0 @3xl:p-3" aria-label="幻灯片目录">
        {data.spec.slides.map((slide, index) => <Button key={index} type="button" variant={page === index ? "secondary" : "ghost"}
          className="h-auto min-h-11 max-w-48 shrink-0 justify-start whitespace-normal @3xl:w-full" aria-current={page === index ? "page" : undefined}
          onClick={() => setPage(index)}>
          <div className="hidden w-[4.5rem] shrink-0 overflow-hidden rounded-sm border @3xl:block" aria-hidden="true">
            <SlideRenderer slide={{ ...slide, image: undefined }}
              theme={data.spec.theme} page={index + 1} total={data.spec.slides.length} assetUrl={() => ""} />
          </div>
          <span className="min-w-0 text-left wrap-anywhere"><small className="mr-1 text-muted-foreground tabular-nums @3xl:block">{index + 1}</small>{slide.title}</span>
        </Button>)}
      </nav>
      <section className="min-w-0 self-stretch p-3 @sm:p-5 @3xl:self-center @3xl:p-8">
        <div className="preview-stage mx-auto max-w-5xl overflow-hidden rounded-sm border focus-visible:outline-2 focus-visible:outline-offset-2"
          ref={stage} tabIndex={0} role="region" aria-label="幻灯片画布"
          onKeyDown={event => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setPage(value => Math.max(0, Math.min(data.spec.slides.length - 1, value + (event.key === "ArrowRight" ? 1 : -1))));
            }
          }}>
          <SlideRenderer slide={selected} theme={data.spec.theme} page={page + 1} total={data.spec.slides.length}
            assetUrl={id => "/api/assets/" + id + "/content"} />
        </div>
        <footer className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          <Button variant="ghost" className="max-md:min-h-11" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeftIcon />上一页</Button>
          <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums" aria-live="polite">{page + 1} / {data.spec.slides.length}</span>
          <Button variant="ghost" className="max-md:min-h-11" disabled={page === data.spec.slides.length - 1} onClick={() => setPage(page + 1)}>下一页<ChevronRightIcon /></Button>
          <Button variant="outline" className="max-md:min-h-11" onClick={() => {
            setFullscreenError(false);
            const action = document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen?.();
            if (action) void action.catch(() => setFullscreenError(true));
            else setFullscreenError(true);
          }}><MaximizeIcon />全屏</Button>
        </footer>
        {fullscreenError && <p role="status" className="mt-2 text-center text-sm text-muted-foreground">当前浏览器无法启动全屏。</p>}
      </section>
    </div>}
  </>;

  if (pane) return <ArtifactPane docked={pane.docked} title={title} subtitle={data && artifactTypes[data.kind].label}
    closeLabel="关闭预览" onClose={pane.onClose} bodyLabel="预览内容" controls={controls}
    action={<Button asChild variant="ghost" size="sm" className="max-sm:min-h-11">
      <Link href={artifactHref(id, version ?? data?.versionId)} target="_blank" rel="noopener" aria-label="在新标签页打开独立预览">
        <ArrowUpRightIcon />独立打开
      </Link>
    </Button>}>
    {body}
  </ArtifactPane>;

  return <main className="flex h-dvh min-w-0 flex-col">
    <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 sm:px-5">
      <Button asChild size="sm" variant="ghost" className="max-sm:min-h-11">
        <Link href={data ? "/?thread=" + data.threadId : "/"}><ArrowLeftIcon />返回会话</Link>
      </Button>
      <h1 className="line-clamp-2 min-w-0 flex-1 text-base font-semibold wrap-anywhere sm:text-lg">{title}</h1>
      {controls && <div className="w-full sm:w-auto">{controls}</div>}
    </header>
    <div className="@container min-h-0 min-w-0 flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="预览内容">
      {body}
    </div>
  </main>;
}
