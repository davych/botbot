"use client";

import { useRef, useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { artifactDownloadName, type ArtifactVersionView } from "@/shared/contracts/artifacts";
import { artifactApiHref } from "./links";

export function DownloadVersion({ item, compact = false, target }: {
  item: Pick<ArtifactVersionView, "id" | "versionId" | "version" | "title" | "download">; compact?: boolean;
  target?: { botId: string; threadId: string };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const href = artifactApiHref(item.id, item.versionId, target, true);
  const filename = artifactDownloadName(item.title, item.version, item.download.extension);

  async function download() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(href, { cache: "no-store" });
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          setError("暂时无法取得该文件。请确认登录和访问权限后再试。");
          return;
        }
        throw new Error("Download failed");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 20_000);
    } catch { setError("下载未提交。连接恢复后可以重试此版本。"); }
    finally { pending.current = false; setBusy(false); }
  }

  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
      <a href={href} download={filename} aria-label={`下载 ${item.download.label} · 第 ${item.version} 版`} aria-busy={busy}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void download();
        }}>
        <DownloadIcon />{busy ? <span>正在读取文件…</span> : <>
          下载<span className={compact ? "hidden sm:inline" : undefined}>{item.download.label}</span>
        </>}
      </a>
    </Button>
    {error && <div className="flex flex-wrap items-center gap-1 text-xs text-destructive" role="alert">
      {error}<Button type="button" size="sm" variant="ghost" onClick={() => void download()}>重试下载</Button>
    </div>}
  </div>;
}
