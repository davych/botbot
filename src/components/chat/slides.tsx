"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
import { message, request } from "../api";
import { taskOptions, type TaskOptions } from "@/shared/contracts/chat";

type Asset = { id: string; name: string; width: number; height: number };

export function SlideOptions({ id, versions, options, update }: {
  id: string; versions: { versionId: string; title: string; version: number }[];
  options?: TaskOptions; update: (options: TaskOptions | undefined) => void;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = "/api/threads/" + id + "/assets";
  useEffect(() => { void request<Asset[]>(endpoint).then(setAssets).catch(error => setError(message(error))); }, [endpoint]);
  const lines = (value: FormDataEntryValue | null) => typeof value === "string" ? value.split(/[\n,，、]+/).map(text => text.trim()).filter(Boolean) : [];

  return <div className="channel-settings" aria-label="幻灯片设置">
    {error && <p className="error" role="alert">{error}</p>}
    <form className="inline-form" onSubmit={async event => {
      event.preventDefault();
      const element = event.currentTarget;
      setBusy(true);
      setError("");
      try {
        await request(endpoint, { method: "POST", body: new FormData(element) });
        setAssets(await request(endpoint));
        element.reset();
      } catch (error) { setError(message(error)); }
      finally { setBusy(false); }
    }}>
      <Label className="field">上传会话图片<Input type="file" name="file" accept="image/png,image/jpeg,image/webp" required /></Label>
      <Button variant="outline" disabled={busy}>上传素材</Button>
    </form>
    <form className="settings-form" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const parsed = taskOptions.safeParse({
        artifact: "slide_deck", baseVersionId: fields.get("base") || undefined,
        assetIds: fields.getAll("asset"),
        requirements: {
          pageCount: fields.get("pages") ? Number(fields.get("pages")) : undefined,
          language: fields.get("language") || undefined, numbers: lines(fields.get("numbers")),
          sections: lines(fields.get("sections")), sources: lines(fields.get("sources")),
        },
      });
      if (!parsed.success) { setError("页数、关键词或素材数量超出范围。"); return; }
      setError("");
      update(parsed.data);
    }}>
      <div className="settings-grid">
        <Label className="field">基准版本<NativeSelect name="base" defaultValue={options?.baseVersionId ?? ""}>
          <option value="">生成新演示文稿</option>
          {versions.map(item => <option key={item.versionId} value={item.versionId}>{item.title} · 第 {item.version} 版</option>)}
        </NativeSelect></Label>
        <Label className="field">指定页数<Input name="pages" type="number" min={1} max={12} defaultValue={options?.requirements?.pageCount} /></Label>
        <Label className="field">语言<NativeSelect name="language" defaultValue={options?.requirements?.language ?? "zh"}>
          <option value="">由请求决定</option><option value="zh">中文</option><option value="en">English</option>
        </NativeSelect></Label>
        <Label className="field">校对数字<Input name="numbers" placeholder="30，120" defaultValue={options?.requirements?.numbers?.join("，")} /></Label>
        <Label className="field">校对章节<Input name="sections" placeholder="活动目标，后续计划" defaultValue={options?.requirements?.sections?.join("，")} /></Label>
        <Label className="field">校对来源<Input name="sources" defaultValue={options?.requirements?.sources?.join("，")} /></Label>
      </div>
      {assets.length > 0 && <fieldset className="check-group"><legend>可引用素材</legend>{assets.map(asset =>
        <Label className="check" key={asset.id}><Checkbox name="asset" value={asset.id}
          defaultChecked={options?.assetIds?.includes(asset.id)} />{asset.name} · {asset.width}×{asset.height}</Label>)}</fieldset>}
      <div className="row-actions"><Button variant="default" disabled={busy}>应用到下一条消息</Button></div>
    </form>
  </div>;
}

export function DraftChecks({ taskId }: { taskId: string }) {
  const [rows, setRows] = useState<{ attempt: number; status: string; checks: { code: string; page?: number; detail: string }[] }[]>();
  const [error, setError] = useState("");
  return <details onToggle={event => {
    if (!event.currentTarget.open || rows) return;
    void request<typeof rows>("/api/tasks/" + taskId + "/drafts").then(setRows).catch(error => setError(message(error)));
  }}>
    <summary>草稿检查</summary>
    {error && <p className="error" role="alert">{error}</p>}
    {rows?.map(row => <div className="draft-check" key={row.attempt}>
      <strong>第 {row.attempt + 1} 次检查</strong>
      <ul>{row.checks.map((check, i) => <li key={i}>{check.page ? "第 " + check.page + " 页 · " : ""}{check.detail}</li>)}</ul>
    </div>)}
  </details>;
}
