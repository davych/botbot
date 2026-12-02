import Link from "next/link";
import { ArrowUpRightIcon, FileTextIcon, QuoteIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Active } from "./thread";
import { Approvals } from "./approvals";
import { DraftChecks } from "./draft-checks";
import type { Publication } from "@/shared/contracts/artifacts";

export type { Publication } from "@/shared/contracts/artifacts";

const taskNames: Record<string, string> = {
  queued: "排队中", running: "进行中", succeeded: "已完成", failed: "未完成", cancel_requested: "正在停止",
  cancelled: "已停止", needs_attention: "需调整", waiting_approval: "待审批", waiting_tool: "正在检查预览",
};

export function TaskBadge({ state }: { state: string }) {
  return <Badge variant={state === "failed" || state === "needs_attention" ? "destructive" : "secondary"}>
    {taskNames[state] ?? state}
  </Badge>;
}

export function PreviewLink({ item, onReference }: { item: Publication; onReference: (item: Publication) => void }) {
  return <div className="flex w-full min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-card-foreground sm:max-w-lg"
    data-testid="artifact-card">
    <FileTextIcon className="size-4 shrink-0 self-start text-muted-foreground" />
    <div className="min-w-0 flex-1 wrap-anywhere">
      <div className="font-medium">{item.title}</div><div className="text-xs text-muted-foreground">第 {item.version} 版</div>
    </div>
    <Button type="button" size="icon-sm" variant="ghost" aria-label={"引用此版本：" + item.title}
      title="引用此版本" onClick={() => onReference(item)} className="max-md:size-10"><QuoteIcon /></Button>
    <Button asChild size="sm" variant="outline" className="max-md:min-h-10">
      <Link href={"/artifacts/" + item.id + "?version=" + item.versionId} aria-label={"预览 " + item.title + " · 第 " + item.version + " 版"}>
        预览<ArrowUpRightIcon />
      </Link>
    </Button>
  </div>;
}

export function ThreadDetails({ artifacts, active, recent, actorId, onReference, onResolved }: {
  artifacts: Publication[]; active: Active[]; recent: Active[]; actorId: string;
  onReference: (item: Publication) => void; onResolved: () => Promise<void>;
}) {
  const approvals = active.filter(task => task.state === "waiting_approval" && task.actorId === actorId);
  return <div className="grid gap-5 text-sm">
    {approvals.length > 0 && <section className="grid gap-2">
      <h3 className="font-semibold">待审批</h3>
      {approvals.map(task => <Approvals key={task.id} taskId={task.id} onResolved={onResolved} />)}
    </section>}
    {artifacts.length > 0 && <section className="grid gap-2">
      <h3 className="font-semibold">早期产物</h3>
      <ul className="grid gap-2" aria-label="早期产物">{artifacts.map(item =>
        <li key={item.id}><PreviewLink item={item} onReference={onReference} /></li>)}</ul>
    </section>}
    <section className="grid gap-2">
      <h3 className="font-semibold">近期任务</h3>
      {recent.length > 0 ? <ul className="divide-y">{recent.slice(0, 5).map(task => <li key={task.id} className="grid gap-2 py-2">
        <TaskBadge state={task.state} />{task.detail && <p className="muted wrap-anywhere">{task.detail}</p>}
        {task.state === "needs_attention" && task.actorId === actorId && <DraftChecks taskId={task.id} />}
      </li>)}</ul> : <p className="muted">暂无任务。</p>}
    </section>
  </div>;
}
