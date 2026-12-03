"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { message, post, request } from "../api";

type Storage = {
  id: string; name: string; defaultWrite: boolean; writeEnabled: boolean;
  versionId: string; kind: string; bucket: string; endpoint: string; region: string;
  prefix: string; forcePathStyle: boolean; timeoutMs: number;
};

export function StoragePanel() {
  const [rows, setRows] = useState<Storage[]>([]);
  const [editor, setEditor] = useState<Storage | "new">();
  const editing = editor === "new" ? undefined : editor;
  const [kind, setKind] = useState("minio");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void request<Storage[]>("/api/admin/storage").then(setRows).catch(error => setError(message(error)));
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try { await action(); }
    catch (error) { setError(message(error)); }
    finally { pending.current = false; setBusy(false); }
  };
  function open(target: Storage | "new", element: HTMLButtonElement) {
    trigger.current = element;
    setKind(target === "new" ? "minio" : target.kind);
    setError("");
    setStatus("");
    setEditor(target);
  }

  return <section id="storage" className="settings-section" aria-labelledby="storage-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="storage-title">对象存储</h2>
      <Button variant="outline" disabled={busy} onClick={event => open("new", event.currentTarget)}>添加存储</Button>
    </div>
    <ul className="settings-list">
      {rows.map(row => <li key={row.id}>
        <div><strong>{row.name}</strong><p className="muted">{row.kind.toUpperCase()} · {row.bucket} · {row.defaultWrite ? "默认写入" : row.writeEnabled ? "可选" : "暂停写入"}</p></div>
        <div className="row-actions">
          <Button variant="outline" disabled={busy} onClick={event => open(row, event.currentTarget)}>编辑</Button>
          <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
            const result = await post<Record<string, boolean>>("/api/admin/storage", { action: "test", versionId: row.versionId });
            setStatus(Object.entries(result).map(([key, ok]) => key + " " + (ok ? "通过" : "失败")).join(" · "));
          })}>测试读写</Button>
          <Button variant="outline" type="button" disabled={busy} onClick={() => void run(async () => {
            await post("/api/admin/storage", { action: "write-state", id: row.id, enabled: !row.writeEnabled });
            setRows(await request("/api/admin/storage"));
          })}>{row.writeEnabled ? "暂停写入" : "启用写入"}</Button>
        </div>
      </li>)}
    </ul>
    {error && !editor && <p role="alert" className="error">{error}</p>}
    {status && <p role="status">{status}</p>}
    <Dialog open={Boolean(editor)} onOpenChange={open => { if (!open && !pending.current) setEditor(undefined); }}>
      <DialogContent className="sm:max-w-2xl" showClose={!busy} onCloseAutoFocus={event => {
        event.preventDefault(); trigger.current?.focus();
      }}>
        <DialogHeader><DialogTitle>{editing ? "编辑存储" : "添加存储"}</DialogTitle>
          <DialogDescription>{editing?.name ?? "配置产物和图片的写入位置。"}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" key={editing?.id ?? "new"} onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const accessKeyId = String(fields.get("accessKey") ?? "");
      const secretAccessKey = String(fields.get("secretKey") ?? "");
      void run(async () => {
        await post("/api/admin/storage", {
          id: editing?.id, name: fields.get("name"), kind, endpoint: fields.get("endpoint") || undefined,
          bucket: fields.get("bucket"), region: fields.get("region"), prefix: fields.get("prefix"),
          forcePathStyle: fields.get("pathStyle") === "on", defaultWrite: fields.get("defaultWrite") === "on",
          credentials: accessKeyId || secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
        });
        setRows(await request("/api/admin/storage"));
        setEditor(undefined);
        setStatus("存储配置已保存。");
      });
    }}>
      <div className="settings-grid">
        <Label className="field">名称<Input name="name" defaultValue={editing?.name} required /></Label>
        <Label className="field">类型<NativeSelect value={kind} onChange={event => setKind(event.target.value)}>
          <option value="minio">MinIO</option><option value="cos">腾讯云 COS</option><option value="s3">S3 兼容</option>
        </NativeSelect></Label>
        <Label className="field">API 地址<Input type="url" name="endpoint" required={kind !== "cos"} defaultValue={editing?.endpoint} placeholder={kind === "cos" ? "按区域自动填写" : "https://…"} /></Label>
        <Label className="field">Bucket<Input name="bucket" defaultValue={editing?.bucket} required /></Label>
        <Label className="field">Region<Input name="region" defaultValue={editing?.region ?? "us-east-1"} required /></Label>
        <Label className="field">对象前缀<Input name="prefix" defaultValue={editing?.prefix ?? "botbot"} required /></Label>
        <Label className="field">Access Key<Input name="accessKey" type="password" autoComplete="off" required={!editing} /></Label>
        <Label className="field">Secret Key<Input name="secretKey" type="password" autoComplete="new-password" required={!editing} /></Label>
        <Label className="check"><Checkbox name="pathStyle" key={kind} defaultChecked={editing?.forcePathStyle ?? kind === "minio"} />路径式寻址</Label>
        <Label className="check"><Checkbox name="defaultWrite" defaultChecked={editing?.defaultWrite ?? !rows.length} />默认写入</Label>
      </div>
          {error && <p role="alert" className="error">{error}</p>}
          <DialogFooter>
            <Button variant="outline" type="button" disabled={busy} onClick={() => setEditor(undefined)}>取消</Button>
            <Button disabled={busy}>{busy ? "处理中…" : "保存存储"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
