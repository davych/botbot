import Link from "next/link";
import { ArrowUpRightIcon, PresentationIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Active } from "./thread";
import { Approvals } from "./approvals";
import { DraftChecks } from "./slides";

export type Publication = { id: string; title: string; versionId: string; version: number };

const taskNames: Record<string, string> = {
  queued: "排队中", running: "进行中", succeeded: "已完成", failed: "未完成", cancel_requested: "正在停止",
  cancelled: "已停止", needs_attention: "需调整", waiting_approval: "待审批", waiting_tool: "正在检查预览",
};

export function TaskBadge({ state }: { state: string }) {
  return <Badge variant={state === "failed" || state === "needs_attention" ? "destructive" : "secondary"}>
    {taskNames[state] ?? state}
  </Badge>;
}

export function PreviewLink({ item }: { item: Publication }) {
  return <Button asChild variant="outline" className="h-auto max-w-full justify-start whitespace-normal py-2.5 text-left">
    <Link href={"/artifacts/" + item.id + "?version=" + item.versionId}>
      <PresentationIcon />
      <span className="min-w-0 wrap-anywhere">{item.title}<span className="block text-xs font-normal text-muted-foreground">网页预览 · 第 {item.version} 版</span></span>
      <ArrowUpRightIcon className="ml-auto text-muted-foreground" />
    </Link>
  </Button>;
}

export function ThreadDetails({ artifacts, active, recent, actorId, demo, busy, onDemo, onResolved }: {
  artifacts: Publication[]; active: Active[]; recent: Active[]; actorId: string;
  demo: boolean; busy: boolean; onDemo: () => void; onResolved: () => Promise<void>;
}) {
  const approvals = active.filter(task => task.state === "waiting_approval" && task.actorId === actorId);
  return <div className="grid gap-5 text-sm">
    {approvals.length > 0 && <section className="grid gap-2">
      <h3 className="font-semibold">待审批</h3>
      {approvals.map(task => <Approvals key={task.id} taskId={task.id} onResolved={onResolved} />)}
    </section>}
    <section className="grid gap-2">
      <h3 className="font-semibold">网页预览</h3>
      {artifacts.length > 0 ? <ul className="grid gap-2" aria-label="全部会话产物">{artifacts.map(item =>
        <li key={item.id}><PreviewLink item={item} /></li>)}</ul>
        : <p className="muted">生成的幻灯片会显示在这里。</p>}
      {demo && <Button type="button" variant="outline" disabled={busy} onClick={onDemo} className="justify-self-start">生成示例预览</Button>}
    </section>
    <section className="grid gap-2">
      <h3 className="font-semibold">近期任务</h3>
      {recent.length > 0 ? <ul className="divide-y">{recent.slice(0, 5).map(task => <li key={task.id} className="grid gap-2 py-2">
        <TaskBadge state={task.state} />{task.detail && <p className="muted wrap-anywhere">{task.detail}</p>}
        {task.state === "needs_attention" && task.actorId === actorId && <DraftChecks taskId={task.id} />}
      </li>)}</ul> : <p className="muted">暂无任务。</p>}
    </section>
  </div>;
}
