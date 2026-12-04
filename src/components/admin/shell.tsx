"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeftIcon, BookOpenIcon, BotMessageSquareIcon, ChevronRightIcon, DatabaseIcon,
  PanelLeftIcon, PlugIcon, ServerIcon, ShieldCheckIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ProviderPanel } from "./providers";
import { StoragePanel } from "./storage";
import { Overview } from "./overview";
import { AdminSkills } from "./skills";
import { AdminConnections } from "./connections";

const modules = [
  { id: "providers", title: "Provider 与模型", description: "管理模型服务连接、凭据和可供用户选择的模型。", icon: ServerIcon, Panel: ProviderPanel },
  { id: "storage", title: "对象存储", description: "配置产物和图片的存储位置，检查读写权限。", icon: DatabaseIcon, Panel: StoragePanel },
  { id: "accounts", title: "账号与能力", description: "查看账号角色、访问权限、模型用量和近期操作。", icon: UsersIcon, Panel: Overview },
  { id: "skills", title: "平台 Skills", description: "编写可重复使用的指令，按需公开给工作区用户。", icon: BookOpenIcon, Panel: AdminSkills },
  { id: "connections", title: "系统 MCP", description: "管理系统 Bot 可绑定的 MCP 连接、认证和工具权限。", icon: PlugIcon, Panel: AdminConnections },
] as const;

function watchHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const currentHash = () => window.location.hash.slice(1);
const serverHash = () => null;

function SectionLinks({ active, onNavigate }: { active?: string; onNavigate?: () => void }) {
  return <nav aria-label="平台管理分区" className="grid gap-1 px-3">
    {modules.map(({ id, title, icon: Icon }) => <a key={id} href={"#" + id} aria-current={active === id ? "page" : undefined}
      className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (currentHash() === id) event.preventDefault();
        onNavigate?.();
      }}>
      <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" />{title}
    </a>)}
  </nav>;
}

function WorkspaceLink() {
  return <Button asChild variant="ghost" className="min-h-11 w-full justify-start gap-3 px-3 text-muted-foreground">
    <Link href="/"><ArrowLeftIcon />返回工作区</Link>
  </Button>;
}

export function AdminShell({ name }: { name: string }) {
  const hash = useSyncExternalStore<string | null>(watchHash, currentHash, serverHash);
  const active = hash === null ? undefined : modules.find(module => module.id === hash) ?? modules[0];
  const Panel = active?.Panel;
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigated = useRef(false);
  useEffect(() => { if (active) window.scrollTo(0, 0); }, [active]);

  return <div className="grid min-h-svh min-w-0 md:grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)]">
    <a href="#admin-module-title" onClick={event => {
      event.preventDefault();
      document.getElementById("admin-module-title")?.focus();
    }} className="sr-only z-30 rounded-md bg-card px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">跳到当前模块</a>
    <aside className="sticky top-0 hidden h-svh min-h-0 flex-col border-r bg-muted/35 md:flex">
      <div className="flex h-16 shrink-0 items-center gap-3 px-6">
        <span className="brand-mark"><BotMessageSquareIcon aria-hidden="true" /></span>
        <span className="text-base font-semibold tracking-tight">BotBot</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pt-4">
        <SectionLinks active={active?.id} />
      </div>
      <div className="border-t p-3"><WorkspaceLink /></div>
    </aside>
    <div className="min-w-0">
      <header className="sticky top-0 z-10 flex min-h-16 items-center justify-between gap-3 border-b bg-background px-4 md:px-7 lg:px-9">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Sheet open={navigationOpen} onOpenChange={setNavigationOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="打开平台管理导航" className="size-11 shrink-0 md:hidden"><PanelLeftIcon /></Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[min(19rem,90vw)] gap-2 bg-background motion-reduce:animate-none"
              onCloseAutoFocus={event => {
                if (!navigated.current) return;
                event.preventDefault();
                navigated.current = false;
                document.getElementById("admin-module-title")?.focus({ preventScroll: true });
              }}>
              <SheetHeader className="border-b px-6 py-4 pr-14">
                <SheetTitle>平台管理</SheetTitle>
                <SheetDescription className="sr-only">选择要管理的模块</SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto pt-2">
                <SectionLinks active={active?.id} onNavigate={() => { navigated.current = true; setNavigationOpen(false); }} />
              </div>
              <div className="border-t p-3"><WorkspaceLink /></div>
            </SheetContent>
          </Sheet>
          <nav aria-label="当前位置" className="flex min-w-0 items-center gap-2 text-sm leading-snug">
            <span className="shrink-0 text-muted-foreground">平台管理</span>
            {active && <><ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span aria-current="page" className="min-w-0 font-medium wrap-anywhere">{active.title}</span></>}
          </nav>
        </div>
        <div className="flex min-w-0 shrink-0 items-center gap-2 text-sm" title={name + " · 管理员"}>
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground">
            <ShieldCheckIcon aria-hidden="true" className="size-4" />
          </span>
          <span className="sr-only sm:not-sr-only sm:max-w-40 sm:truncate">{name}</span>
        </div>
      </header>
      <main className="mx-auto max-w-[78rem] px-4 pt-7 pb-12 sm:px-6 md:px-7 lg:px-9 lg:pt-10">
        {active && Panel ? <Panel key={active.id} id={active.id} title={active.title} description={active.description} />
          : <Skeleton role="status" aria-label="正在加载平台管理" className="h-20" />}
      </main>
    </div>
  </div>;
}
