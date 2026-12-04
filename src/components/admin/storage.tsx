"use client";

import { useRef, useState } from "react";
import { ActivityIcon, CheckIcon, DatabaseIcon, InfoIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "../confirm-dialog";
import { post, request } from "../api";
import { AddResourceButton, AdminEmpty, AdminList, AdminLoading, AdminModule, AdminNotice, AdminRow, AdminSheet,
  AdminSheetActions, AdminSheetBody, AdminStatus, FieldHint, adminCheck, adminField, adminFields, useAdminAction, useAdminData,
  type AdminModuleProps } from "./ui";

const storageKinds = { minio: "MinIO", cos: "腾讯云 COS", s3: "S3 兼容" } as const;
type StorageKind = keyof typeof storageKinds;
type Storage = {
  id: string; name: string; defaultWrite: boolean; writeEnabled: boolean; versionId: string;
  kind: StorageKind; bucket: string; endpoint: string; region: string; prefix: string; forcePathStyle: boolean; timeoutMs: number;
};
type View = { kind: "new" } | { kind: "details" | "edit"; id: string };
const probeSteps = ["put", "get", "head", "hash", "delete"] as const;
type ProbeResult = Record<(typeof probeSteps)[number], boolean>;
const endpoint = "/api/admin/storage";
const readStorage = (signal: AbortSignal) => request<Storage[]>(endpoint, { signal });

function StorageStatus({ row }: { row: Storage }) {
  return <AdminStatus active={row.writeEnabled}>{row.writeEnabled ? row.defaultWrite ? "默认写入" : "可写入" : "暂停写入"}</AdminStatus>;
}

export function StoragePanel(module: AdminModuleProps) {
  const { data, error, loading, reload } = useAdminData(readStorage);
  const action = useAdminAction();
  const [view, setView] = useState<View>();
  const [result, setResult] = useState<ProbeResult>();
  const [confirmPause, setConfirmPause] = useState(false);
  const [writeNotice, setWriteNotice] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const writeButton = useRef<HTMLButtonElement>(null);
  const row = view && "id" in view ? data?.find(item => item.id === view.id) : undefined;
  const hasDefault = data?.some(item => item.defaultWrite && item.writeEnabled) ?? false;

  function navigate(next?: View) { action.clear(); setResult(undefined); setWriteNotice(undefined); setView(next); }
  function open(button: HTMLButtonElement, next: View) { opener.current = button; navigate(next); }
  async function changeWriteState(row: Storage) {
    const next = !row.writeEnabled;
    await post(endpoint, { action: "write-state", id: row.id, enabled: next });
    await reload();
    return next ? "已启用写入。" : "已暂停写入。";
  }

  return <AdminModule {...module} action={<AddResourceButton disabled={!data || Boolean(action.busy)} onOpen={button => open(button, { kind: "new" })}>
    <PlusIcon />添加存储
  </AddResourceButton>}>
    <AdminLoading loading={loading && !data} error={error} retry={reload} />
    {!view && <AdminNotice feedback={action.feedback} />}
    {data && (data.length ? <div className="grid gap-3">
      {!hasDefault && <p className="flex items-start gap-2 text-sm text-muted-foreground"><InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />当前无默认写入位置。请在可写入的存储配置中设置。</p>}
      <AdminList label="存储配置" detailLabel="类型">
        {data.map(row => <AdminRow key={row.id} icon={DatabaseIcon} name={row.name} summary={`${row.bucket} · ${row.region}`}
          detail={storageKinds[row.kind]} status={<StorageStatus row={row} />} onOpen={button => open(button, { kind: "details", id: row.id })} />)}
      </AdminList>
    </div> : <AdminEmpty icon={DatabaseIcon} title="暂无对象存储" description="添加私有桶作为默认写入位置后，即可保存文件产物和图片。" />)}
    <AdminSheet open={Boolean(view)} view={view?.kind} title={view?.kind === "details" ? row?.name ?? "" : row ? "编辑存储" : "添加存储"}
      description={row ? `${storageKinds[row.kind]} · ${row.bucket}` : "填写存储服务地址、桶和访问凭据。"}
      opener={opener} onClose={() => navigate()} busy={Boolean(action.busy)}>
      {view?.kind === "details" && row && <>
        <AdminSheetBody>
          <AdminLoading loading={false} error={error} retry={reload} />
          <section className="grid gap-3" aria-label="存储配置">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">当前配置</h3>
              <StorageStatus row={row} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-4 text-sm">
              <div className="col-span-2 min-w-0">
                <dt className="text-xs text-muted-foreground">API 地址</dt><dd className="mt-1 font-mono text-xs wrap-anywhere">{row.endpoint}</dd>
              </div>
              <div className="min-w-0"><dt className="text-xs text-muted-foreground">Region</dt><dd className="mt-1 wrap-anywhere">{row.region}</dd></div>
              <div><dt className="text-xs text-muted-foreground">凭据</dt><dd className="mt-1">已配置</dd></div>
              <div className="min-w-0"><dt className="text-xs text-muted-foreground">对象前缀</dt><dd className="mt-1 wrap-anywhere">{row.prefix}</dd></div>
              <div><dt className="text-xs text-muted-foreground">寻址方式</dt><dd className="mt-1">{row.forcePathStyle ? "路径式" : "虚拟主机式"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">超时</dt><dd className="mt-1 tabular-nums">{row.timeoutMs / 1000} 秒</dd></div>
            </dl>
          </section>
          <section className="grid gap-3" aria-label="写入与检测">
            <h3 className="text-sm font-semibold">写入与检测</h3>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => {
                setResult(undefined);
                setWriteNotice(undefined);
                void action.run("test", async () => {
                  const result = await post<ProbeResult>(endpoint, { action: "test", versionId: row.versionId });
                  setResult(result);
                  if (probeSteps.some(step => !result[step])) throw new Error("读写测试未通过，请检查桶、端点和访问权限。");
                  return "读写测试全部通过。";
                });
              }}><ActivityIcon />{action.busy === "test" ? "正在测试…" : "测试读写"}</Button>
              <Button ref={writeButton} type="button" variant="outline" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => {
                action.clear();
                setWriteNotice(undefined);
                if (row.writeEnabled) setConfirmPause(true);
                else void action.run("enable", () => changeWriteState(row));
              }}>{action.busy === "enable" ? "正在启用…" : row.writeEnabled ? "暂停写入" : "启用写入"}</Button>
            </div>
            <AdminNotice feedback={writeNotice ? { text: writeNotice } : action.feedback} />
            {result && <ul aria-label="读写测试结果" className="flex flex-wrap gap-2">
              {probeSteps.map(step => <li key={step} className="flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs">
                {result[step] ? <CheckIcon aria-hidden="true" className="size-3.5 text-[var(--chat-bot-ink)]" /> : <XIcon aria-hidden="true" className="size-3.5 text-destructive" />}
                <code>{step}</code>{result[step] ? "通过" : "失败"}
              </li>)}
            </ul>}
          </section>
        </AdminSheetBody>
        <AdminSheetActions>
          <Button type="button" className="min-h-10" disabled={Boolean(action.busy)} onClick={() => navigate({ kind: "edit", id: row.id })}><PencilIcon />编辑存储</Button>
        </AdminSheetActions>
      </>}
      {(view?.kind === "new" || view?.kind === "edit") && <StorageEditor row={row} hasDefault={hasDefault} action={action}
        onCancel={() => navigate(row && { kind: "details", id: row.id })}
        onSaved={async () => { await reload(); setView(row && { kind: "details", id: row.id }); }} />}
      <ConfirmDialog open={confirmPause} title="暂停存储写入" confirm="暂停写入"
        description={row?.defaultWrite ? "暂停后会取消该存储的默认写入，直到设置新的默认位置。已有文件仍可读取。" : "已有文件仍可读取。"}
        onClose={() => setConfirmPause(false)} onConfirm={async () => { if (row) setWriteNotice(await changeWriteState(row)); }}
        onCloseAutoFocus={event => { event.preventDefault(); writeButton.current?.focus(); }} />
    </AdminSheet>
  </AdminModule>;
}

function StorageEditor({ row, hasDefault, action, onSaved, onCancel }: {
  row?: Storage; hasDefault: boolean; action: ReturnType<typeof useAdminAction>; onSaved: () => Promise<void>; onCancel: () => void;
}) {
  const [kind, setKind] = useState<StorageKind>(row?.kind ?? "minio");
  const isDefault = row?.writeEnabled && row.defaultWrite;
  return <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const accessKeyId = String(fields.get("accessKey") ?? "");
    const secretAccessKey = String(fields.get("secretKey") ?? "");
    void action.run("save", async () => {
      if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) throw new Error("请同时填写 Access Key 和 Secret Key。");
      await post(endpoint, { id: row?.id, name: fields.get("name"), kind, endpoint: fields.get("endpoint") || undefined,
        bucket: fields.get("bucket"), region: fields.get("region"), prefix: fields.get("prefix"), timeoutMs: Number(fields.get("timeoutMs")),
        forcePathStyle: fields.has("pathStyle"), defaultWrite: fields.has("defaultWrite"),
        credentials: accessKeyId ? { accessKeyId, secretAccessKey } : undefined });
      await onSaved();
      return "存储配置已保存。";
    });
  }}>
    <AdminSheetBody>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-4">
        <div className={adminFields}>
          <Label className={adminField}>名称<Input name="name" data-admin-focus defaultValue={row?.name} maxLength={80} required /></Label>
          <Label className={adminField}>类型<NativeSelect value={kind} onChange={event => setKind(event.target.value as StorageKind)}>
            {Object.entries(storageKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect></Label>
        </div>
        <Label className={adminField}>API 地址<Input type="url" name="endpoint" required={kind !== "cos"} defaultValue={row?.endpoint}
          placeholder={kind === "cos" ? "按区域自动填写" : "https://…"} /></Label>
        <div className={adminFields}>
          <Label className={adminField}>Bucket<Input name="bucket" maxLength={63} defaultValue={row?.bucket} required /></Label>
          <Label className={adminField}>Region<Input name="region" maxLength={50} defaultValue={row?.region ?? "us-east-1"} required /></Label>
          <Label className={adminField}>对象前缀<Input name="prefix" maxLength={100} defaultValue={row?.prefix ?? "botbot"} required /></Label>
          <Label className={adminField}>超时（毫秒）<Input name="timeoutMs" type="number" min={1000} max={30000} defaultValue={row?.timeoutMs ?? 8000} required /></Label>
        </div>
        {kind === "cos" && <FieldHint>COS 桶名需包含 APPID。</FieldHint>}
      </fieldset>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-3 border-t pt-3">
        <legend className="pr-2 text-sm font-semibold">访问凭据</legend>
        <div className={adminFields}>
          <Label className={adminField}>Access Key<Input name="accessKey" type="password" autoComplete="off" minLength={3} maxLength={300}
            required={!row} placeholder={row ? "已配置" : undefined} aria-describedby={row ? "storage-credentials" : undefined} /></Label>
          <Label className={adminField}>Secret Key<Input name="secretKey" type="password" autoComplete="new-password" minLength={8} maxLength={500}
            required={!row} placeholder={row ? "已配置" : undefined} aria-describedby={row ? "storage-credentials" : undefined} /></Label>
        </div>
        {row && <FieldHint id="storage-credentials">两个字段均留空时保留已保存的凭据。</FieldHint>}
      </fieldset>
      <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-1 border-t pt-3">
        <Label className={adminCheck}><Checkbox name="pathStyle" key={kind} defaultChecked={kind === row?.kind ? row.forcePathStyle : kind === "minio"} />路径式寻址</Label>
        <Label className={adminCheck}><Checkbox name="defaultWrite" disabled={isDefault || row?.writeEnabled === false}
          defaultChecked={row ? isDefault : !hasDefault} aria-describedby="storage-default-hint" />默认写入</Label>
        <FieldHint id="storage-default-hint">{isDefault ? "切换默认位置时，请在其他可写入的存储中设置。"
          : row?.writeEnabled === false ? "启用写入后可设为默认位置。" : "设为默认后，新文件会写入此位置。"}</FieldHint>
      </fieldset>
    </AdminSheetBody>
    <AdminSheetActions feedback={action.feedback}>
      <Button type="button" variant="outline" className="min-h-10" onClick={onCancel} disabled={Boolean(action.busy)}>取消</Button>
      <Button type="submit" className="min-h-10" disabled={Boolean(action.busy)}>{action.busy ? "保存中…" : "保存存储"}</Button>
    </AdminSheetActions>
  </form>;
}
