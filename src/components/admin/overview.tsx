"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRightIcon, ShieldCheckIcon, UserRoundIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "../confirm-dialog";
import { post, request } from "../api";
import { AdminEmpty, AdminList, AdminLoading, AdminModule, AdminNotice, AdminRow, AdminSheet, AdminSheetActions,
  AdminSheetBody, AdminStatus, FieldHint, useAdminAction, useAdminData, type AdminModuleProps } from "./ui";

type Account = { id: string; name: string; email: string; role: "admin" | "user"; enabled: boolean };
type OverviewData = {
  accounts: Account[];
  usage: { in: string | null; out: string | null };
  audit: { action: string; createdAt: string }[];
};
const endpoint = "/api/admin/overview";
const readOverview = (signal: AbortSignal) => request<OverviewData>(endpoint, { signal });
const roleLabels = { admin: "管理员", user: "普通用户" };
const auditLabels: Record<string, string> = {
  "provider.saved": "保存 Provider 连接",
  "model.saved": "保存模型",
  "model.probe_ok": "模型探测通过",
  "model.probe_failed": "模型探测失败",
  "mcp.saved": "更新 MCP 连接",
  "skill.saved": "保存 Skill",
  "bot.saved": "保存 Bot",
  "user.enabled": "启用账号",
  "user.disabled": "停用账号",
};
const number = new Intl.NumberFormat("zh-CN");

export function Overview(module: AdminModuleProps) {
  const { data, error, loading, reload } = useAdminData(readOverview);
  const action = useAdminAction();
  const [accountId, setAccountId] = useState<string>();
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [disableNotice, setDisableNotice] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const stateButton = useRef<HTMLButtonElement>(null);
  const account = data?.accounts.find(item => item.id === accountId);

  async function changeState(account: Account, enabled: boolean) {
    await post(endpoint, { id: account.id, enabled });
    await reload();
    return enabled ? "账号已启用。" : "账号已停用。";
  }

  return <AdminModule {...module} action={<Button asChild variant="outline" className="min-h-10 max-sm:min-h-11">
    <Link href="/?view=bots">管理系统 Bot<ArrowUpRightIcon /></Link>
  </Button>}>
    <AdminLoading loading={loading && !data} error={error} retry={reload} />
    {data && <>
      <div className="grid gap-2">
        {data.accounts.length ? <AdminList label="账号" detailLabel="角色">
          {data.accounts.map(row => <AdminRow key={row.id} icon={row.role === "admin" ? ShieldCheckIcon : UserRoundIcon}
            name={row.name} summary={row.email} detail={roleLabels[row.role]}
            status={<AdminStatus active={row.enabled}>{row.enabled ? "已启用" : "已停用"}</AdminStatus>}
            onOpen={button => { opener.current = button; action.clear(); setDisableNotice(undefined); setAccountId(row.id); }} />)}
        </AdminList> : <AdminEmpty icon={UsersIcon} title="暂无账号" description="此处显示工作区账号的角色与状态。" />}
        {data.accounts.length === 100 && <FieldHint>显示最近创建的 100 个账号。</FieldHint>}
      </div>
      <section aria-label="模型用量与审计" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-3">
          <h2 className="text-base font-semibold">平台模型用量</h2>
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
            <div className="flex items-baseline gap-1.5"><dt className="text-muted-foreground">输入 Token</dt><dd className="font-medium">{number.format(BigInt(data.usage.in ?? "0"))}</dd></div>
            <div className="flex items-baseline gap-1.5"><dt className="text-muted-foreground">输出 Token</dt><dd className="font-medium">{number.format(BigInt(data.usage.out ?? "0"))}</dd></div>
          </dl>
        </div>
        <details className="min-w-0 rounded-xl border bg-card">
          <summary className="min-h-11 cursor-pointer content-center rounded-xl px-4 text-sm font-medium outline-ring focus-visible:outline-2">近期平台操作</summary>
          {data.audit.length ? <ul className="divide-y border-t px-4">
            {data.audit.map((item, index) => <li key={`${item.createdAt}-${index}`} className="flex flex-wrap justify-between gap-x-5 gap-y-1 py-2.5 text-sm wrap-anywhere">
              <span>{auditLabels[item.action] ?? item.action}</span>
              <time dateTime={item.createdAt} className="text-xs leading-5 text-muted-foreground tabular-nums">{new Date(item.createdAt).toLocaleString("zh-CN")}</time>
            </li>)}
          </ul> : <p className="border-t px-4 py-3 text-sm text-muted-foreground">暂无操作记录。</p>}
        </details>
      </section>
    </>}
    <AdminSheet open={Boolean(account)} title={account?.name ?? "账号"} description={account?.email ?? ""} opener={opener}
      busy={Boolean(action.busy)} onClose={() => setAccountId(undefined)}>
      {account && <>
        <AdminSheetBody>
          <AdminLoading loading={false} error={error} retry={reload} />
          <dl className="grid grid-cols-2 gap-4 rounded-xl border bg-card p-4 text-sm">
            <div><dt className="text-xs text-muted-foreground">角色</dt><dd className="mt-1 font-medium">{roleLabels[account.role]}</dd></div>
            <div><dt className="text-xs text-muted-foreground">账号状态</dt><dd className="mt-1">
              <AdminStatus active={account.enabled}>{account.enabled ? "已启用" : "已停用"}</AdminStatus>
            </dd></div>
          </dl>
          <section className="grid gap-3" aria-label="当前权限">
            <h3 className="text-sm font-semibold">当前权限</h3>
            <dl className="divide-y rounded-xl border bg-card">
              <Permission label="工作区访问" scope="登录工作区，访问账号有权限的会话和频道。" allowed={account.enabled} />
              <Permission label="个人资源" scope="管理自己的 Bot、Skills 和自定义 MCP。" allowed={account.enabled} />
              <Permission label="平台资源" scope="管理 Provider、对象存储、平台 Skills、系统 MCP 和系统 Bot。"
                allowed={account.enabled && account.role === "admin"} />
            </dl>
          </section>
          {disableNotice && <AdminNotice feedback={{ text: disableNotice }} />}
        </AdminSheetBody>
        {account.role === "user" && <AdminSheetActions feedback={action.feedback}>
          <Button ref={stateButton} type="button" variant={account.enabled ? "outline" : "default"} className="min-h-10"
            disabled={Boolean(action.busy)} onClick={() => {
              action.clear();
              setDisableNotice(undefined);
              if (account.enabled) setConfirmDisable(true);
              else void action.run("enable", () => changeState(account, true));
            }}>{action.busy ? "正在启用…" : account.enabled ? "停用账号" : "启用账号"}</Button>
        </AdminSheetActions>}
        <ConfirmDialog open={confirmDisable} title="停用账号" confirm="停用账号"
          description={`停用「${account.name}」后，该账号将退出已登录的会话，并失去工作区访问权限。`}
          onClose={() => setConfirmDisable(false)} onConfirm={async () => setDisableNotice(await changeState(account, false))}
          onCloseAutoFocus={event => { event.preventDefault(); stateButton.current?.focus(); }} />
      </>}
    </AdminSheet>
  </AdminModule>;
}

function Permission({ label, scope, allowed }: { label: string; scope: string; allowed: boolean }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 p-3.5">
    <dt className="text-sm font-medium">{label}</dt>
    <dd className="col-start-2 row-start-1"><AdminStatus active={allowed}>{allowed ? "允许" : "无权限"}</AdminStatus></dd>
    <dd className="col-span-2 text-xs leading-relaxed text-muted-foreground">{scope}</dd>
  </div>;
}
