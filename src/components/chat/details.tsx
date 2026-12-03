import Link from "next/link";
import { CornerUpLeftIcon, FileTextIcon, PanelRightIcon, QuoteIcon } from "lucide-react";
import { useRef } from "react";
import { cn } from "cn";
import { artifactHref, artifactTypes } from "@/components/artifacts/links";
import { ReviewButton, type ReviewAction } from "@/components/artifacts/review-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { chatErrorText } from "./chat-error";
import type { Active } from "./thread";
import { DraftChecks } from "./draft-checks";
import type { ArtifactKind, Publication } from "@/shared/contracts/artifacts";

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

export function PreviewLink({ item, kind, onPreview, onReference, onSource, review }: {
  item: Publication; kind?: ArtifactKind; review?: ReviewAction;
  onPreview: (item: Publication, trigger: HTMLAnchorElement | null) => void; onReference: (item: Publication) => void;
  onSource?: (threadId: string, messageId: string) => void;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  const type = kind ?? item.kind;
  const artifact = type && artifactTypes[type];
  const Icon = artifact?.Icon ?? FileTextIcon;
  return <div className={kind ? "flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 sm:px-4"
    : "flex w-full max-w-lg min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-card-foreground"}
    data-testid={kind ? undefined : "artifact-card"}>
    <div className={cn("flex min-w-0 items-center gap-2", review ? "flex-[1_1_9rem]" : "flex-1")}>
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon className="size-4" aria-hidden="true" /></span>
      <div className="min-w-0 wrap-anywhere">
        <div className="font-medium">{item.title}</div><div className="text-xs text-muted-foreground">
          {artifact && `${artifact.label} · `}第 {item.version} 版{item.source?.botName && ` · ${item.source.botName}`}
        </div>
      </div>
    </div>
    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
      {review && <ReviewButton item={item} action={review} />}
      {item.source && <Button asChild type="button" size="icon-sm" variant="ghost" title="查看原请求"
        aria-label={"查看原请求：" + item.title} className="max-md:size-11">
        <Link href={`/?thread=${item.source.threadId}&message=${item.source.messageId}`} onNavigate={event => {
          if (!onSource || !item.source) return;
          event.preventDefault();
          onSource(item.source.threadId, item.source.messageId);
        }}><CornerUpLeftIcon /></Link>
      </Button>}
      <Button type="button" size="icon-sm" variant="ghost" aria-label={"引用此版本：" + item.title}
        title="引用此版本" onClick={() => onReference(item)} className="max-md:size-11"><QuoteIcon /></Button>
      <Button asChild size="sm" variant="outline" className="max-md:min-h-11">
        <Link href={artifactHref(item.id, item.versionId)} ref={link} aria-label={"预览 " + item.title + " · 第 " + item.version + " 版"}
          onNavigate={event => { event.preventDefault(); onPreview(item, link.current); }}>
          预览<PanelRightIcon />
        </Link>
      </Button>
    </div>
  </div>;
}

export function ThreadDetails({ recent, actorId }: { recent: Active[]; actorId: string }) {
  return <div className="grid gap-5 text-sm">
    <section className="grid gap-2">
      <h3 className="font-semibold">近期任务</h3>
      {recent.length > 0 ? <ul className="divide-y">{recent.slice(0, 5).map(task => <li key={task.id} className="grid gap-2 py-2">
        <TaskBadge state={task.state} />{task.detail && <p className="muted wrap-anywhere">{chatErrorText(task.detail)}</p>}
        {task.state === "needs_attention" && task.actorId === actorId && <DraftChecks taskId={task.id} />}
      </li>)}</ul> : <p className="muted">暂无任务。</p>}
    </section>
  </div>;
}
