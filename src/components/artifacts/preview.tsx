"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, MaximizeIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { SlideRenderer } from "./slide-renderer";
import { ArtifactContentView } from "./content";
import type { ArtifactContent } from "@/shared/contracts/artifacts";

type Preview = ArtifactContent & {
  id: string; threadId: string; title: string; versionId: string; currentId: string;
  versions: { id: string; version: number }[];
  download: { extension: string; label: string };
};

export function Preview({ id, initialVersion }: { id: string; initialVersion?: string }) {
  const [data, setData] = useState<Preview>();
  const [version, setVersion] = useState(initialVersion);
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [fullscreenError, setFullscreenError] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const loading = Boolean(version && data?.versionId !== version && !error);
  const selected = data?.kind === "slide_deck" ? data.spec.slides[page] : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const response = await fetch("/api/artifacts/" + id + (version ? "?version=" + version : ""), { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        setData(undefined);
        setError(response.status === 401 ? "请先登录。" : "无法访问该预览版本。");
        return;
      }
      setData(await response.json());
      setPage(0);
      setError("");
    })().catch(() => { if (!controller.signal.aborted) setError("加载预览失败，请刷新重试。"); });
    return () => controller.abort();
  }, [id, version]);

  return <main className="flex min-h-dvh min-w-0 flex-col">
    <header className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 sm:px-5">
      <Button asChild size="sm" variant="ghost" className="max-sm:min-h-11">
        <Link href={data ? "/?thread=" + data.threadId : "/"}><ArrowLeftIcon />返回会话</Link>
      </Button>
      <h1 className="min-w-0 flex-1 text-base font-semibold wrap-anywhere sm:text-lg">{data?.title ?? "产物预览"}</h1>
      {data && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-4">
        <Label className="shrink-0">版本<NativeSelect className="max-sm:h-11" value={version ?? data.versionId} onChange={event => {
          setError("");
          setVersion(event.target.value);
          window.history.replaceState(null, "", "?version=" + event.target.value);
        }}>
          {data.versions.map(item => <option value={item.id} key={item.id}>第 {item.version} 版{item.id === data.currentId ? "（当前）" : ""}</option>)}
        </NativeSelect></Label>
        {!loading && !error && <Button asChild variant="outline" size="sm" className="max-sm:min-h-11">
          <a href={"/api/artifacts/" + id + "/download?version=" + data.versionId}>
            <DownloadIcon />下载 {data.download.label} <span className="hidden sm:inline">(.{data.download.extension})</span>
          </a>
        </Button>}
      </div>}
    </header>
    {error && <div className="p-4"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert></div>}
    {(!data || loading) && !error && <div className="mx-auto w-full max-w-3xl p-5" role="status" aria-label="正在读取预览">
      <Skeleton className="aspect-video w-full" />
    </div>}
    {data && !loading && !error && data.kind !== "slide_deck" && <ArtifactContentView content={data} />}
    {data?.kind === "slide_deck" && selected && !loading && !error && <div className="flex min-w-0 flex-1 flex-col md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <nav className="flex min-w-0 gap-1 overflow-x-auto border-b bg-sidebar p-2 md:flex-col md:overflow-visible md:border-r md:border-b-0 md:p-3" aria-label="幻灯片目录">
        {data.spec.slides.map((slide, index) => <Button key={index} type="button" variant={page === index ? "secondary" : "ghost"}
          className="h-auto min-h-11 shrink-0 justify-start whitespace-normal md:w-full" aria-current={page === index ? "page" : undefined}
          onClick={() => setPage(index)}>
          <div className="hidden w-[4.5rem] shrink-0 overflow-hidden rounded-sm border md:block" aria-hidden="true">
            <SlideRenderer slide={{ ...slide, image: undefined }}
              theme={data.spec.theme} page={index + 1} total={data.spec.slides.length} assetUrl={() => ""} />
          </div>
          <span className="min-w-0 text-left wrap-anywhere"><small className="mr-1 text-muted-foreground tabular-nums md:block">{index + 1}</small>{slide.title}</span>
        </Button>)}
      </nav>
      <section className="min-w-0 self-center p-3 sm:p-5 lg:p-8">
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
  </main>;
}
