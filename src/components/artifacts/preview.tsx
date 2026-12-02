"use client";

import { useEffect, useRef, useState } from "react";
import { SlideRenderer } from "./slide-renderer";
import type { SlideSpec } from "@/shared/contracts/slides";

type Preview = {
  id: string; threadId: string; title: string; versionId: string; currentId: string;
  versions: { id: string; version: number }[]; spec: SlideSpec;
};

export function Preview({ id, initialVersion }: { id: string; initialVersion?: string }) {
  const [data, setData] = useState<Preview>();
  const [version, setVersion] = useState(initialVersion);
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const selected = data?.spec.slides[page];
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

  return <main className="preview">
    <header className="preview-header">
      <a href={data ? "/?thread=" + data.threadId : "/"}>返回工作区</a>
      <h1>{data?.title ?? "幻灯片预览"}</h1>
      {data && <label className="version-label">版本<select value={data.versionId} onChange={event => {
        setVersion(event.target.value);
        window.history.replaceState(null, "", "?version=" + event.target.value);
      }}>
        {data.versions.map(item => <option value={item.id} key={item.id}>第 {item.version} 版{item.id === data.currentId ? "（当前）" : ""}</option>)}
      </select></label>}
    </header>
    {error && <p className="preview-status error" role="alert">{error}</p>}
    {!data && !error && <p className="preview-status" role="status">正在读取预览…</p>}
    {data && selected && <div className="preview-layout">
      <nav className="preview-pages" aria-label="幻灯片目录">
        {data.spec.slides.map((slide, index) => <div className="preview-page-item" key={index}>
          <div className="slide-thumbnail" aria-hidden="true"><SlideRenderer slide={{ ...slide, image: undefined }}
            theme={data.spec.theme} page={index + 1} total={data.spec.slides.length} assetUrl={() => ""} /></div>
          <button type="button" aria-current={page === index ? "page" : undefined} onClick={() => setPage(index)}>
            <span className="page-label"><small>{index + 1}</small>{slide.title}</span>
          </button>
        </div>)}
      </nav>
      <section className="preview-work">
        <div className="preview-stage" ref={stage} tabIndex={0} aria-label="幻灯片画布"
          onKeyDown={event => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setPage(value => Math.max(0, Math.min(data.spec.slides.length - 1, value + (event.key === "ArrowRight" ? 1 : -1))));
            }
          }}>
          <SlideRenderer slide={selected} theme={data.spec.theme} page={page + 1} total={data.spec.slides.length}
            assetUrl={id => "/api/assets/" + id + "/content"} />
        </div>
        <footer className="preview-controls">
          <button className="quiet" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          <span aria-live="polite">{page + 1} / {data.spec.slides.length}</span>
          <button className="quiet" disabled={page === data.spec.slides.length - 1} onClick={() => setPage(page + 1)}>下一页</button>
          <button className="quiet" onClick={() => {
            const action = document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen();
            void action?.catch(() => setError("当前浏览器无法启动全屏。"));
          }}>全屏</button>
        </footer>
      </section>
    </div>}
  </main>;
}
