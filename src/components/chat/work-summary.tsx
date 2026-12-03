"use client";

import { InboxIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { WorkItem } from "@/shared/contracts/activity";
import { TaskBadge } from "./details";

export function WorkSummary({ items, error, onReload, onOpen }: {
  items: WorkItem[]; error: string; onReload: () => void; onOpen: (item: WorkItem) => void;
}) {
  const groups = [
    { title: "需要你处理", items: items.filter(item => item.attention) },
    { title: "正在处理", items: items.filter(item => !item.attention) },
  ];
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="ghost" className="w-full justify-start gap-2 px-2 max-md:min-h-11">
        <InboxIcon />待处理{groups[0].items.length > 0 && <span className="ml-auto text-xs tabular-nums">{groups[0].items.length}</span>}
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>待处理任务</DialogTitle><DialogDescription>返回任务所在的 Chat 或频道回复。</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}<Button type="button" variant="ghost" onClick={onReload}>重试</Button></p>}
      {!items.length && !error && <p className="text-sm text-muted-foreground">暂无待处理任务。</p>}
      {groups.filter(group => group.items.length).map(group => <section key={group.title} className="min-w-0">
        <h3 className="mb-1 text-sm font-medium">{group.title}</h3>
        <ul className="divide-y rounded-md border">
          {group.items.map(item => <li key={item.id}>
            <DialogClose asChild><Button type="button" variant="ghost" className="grid h-auto min-h-11 w-full justify-items-start gap-1 p-2 text-left whitespace-normal wrap-anywhere"
              onClick={() => onOpen(item)}>
              <span>{item.title}{item.botName && " · " + item.botName}</span>
              {item.state === "business_decision" ? <span className="text-xs text-primary">待业务确认</span> : <TaskBadge state={item.state} />}
            </Button></DialogClose>
          </li>)}
        </ul>
      </section>)}
    </DialogContent>
  </Dialog>;
}
