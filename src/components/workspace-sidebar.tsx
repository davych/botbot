"use client";

import Link from "next/link";
import { useRef } from "react";
import { BotIcon, BotMessageSquareIcon, HashIcon, LogOutIcon, PlusIcon, Settings2Icon, UsersIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import type { Channel } from "./channels";
import type { ThreadListRow } from "@/shared/contracts/channels";
import { ThreadHistoryList, type ThreadChange } from "./chat/thread-list";

export const threadHref = (id: string) => "/?thread=" + encodeURIComponent(id);
const threadRow = "relative pl-3 before:absolute before:inset-y-2 before:left-0 before:w-px before:rounded-full data-[active=true]:text-sidebar-primary data-[active=true]:before:bg-sidebar-primary max-md:h-11";

export function WorkspaceSidebar({ actor, threads, channels, invites, active, activeChannel, onThreadOpen, onThreadNew, onThreadChange,
  onNavigate, onSignOut, onMobileClose }: {
  actor: { name: string; role: "admin" | "user" };
  threads: ThreadListRow[];
  channels: Channel[];
  invites: number;
  active: string | undefined;
  activeChannel?: string;
  onThreadOpen: (id: string) => void;
  onThreadNew: () => void;
  onThreadChange: (id: string, action: ThreadChange) => Promise<void>;
  onNavigate: () => void;
  onSignOut: () => void;
  onMobileClose: (navigated: boolean) => void;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const mobileNavigation = useRef(false);
  function navigate() {
    if (isMobile) {
      mobileNavigation.current = true;
      setOpenMobile(false);
    }
    onNavigate();
  }
  return <Sidebar onMobileCloseAutoFocus={event => {
    event.preventDefault();
    onMobileClose(mobileNavigation.current);
    mobileNavigation.current = false;
  }}>
    <SidebarHeader className="h-16 flex-row items-center justify-between border-b px-4">
      <Link className="flex items-center gap-2 rounded-sm font-semibold focus-visible:outline-2" href="/" onNavigate={navigate}>
        <BotMessageSquareIcon className="size-5" /> botbot
      </Link>
      <Button type="button" className="size-10 md:hidden" variant="ghost" size="icon"
        aria-label="关闭会话侧栏" onClick={() => setOpenMobile(false)}><XIcon /></Button>
    </SidebarHeader>
    <SidebarContent role="navigation" aria-label="工作区">
      <SidebarGroup>
        <SidebarGroupLabel>协作频道</SidebarGroupLabel>
        <SidebarGroupAction asChild>
          <Link href="/?view=channels&new=1" aria-label="新建频道" title="新建频道" onNavigate={navigate}><PlusIcon /></Link>
        </SidebarGroupAction>
        <SidebarMenu aria-label="协作频道">
          {channels.map(channel => <SidebarMenuItem key={channel.id}>
            <SidebarMenuButton asChild isActive={activeChannel === channel.id || active === channel.threadId} className={threadRow}>
              <Link href={threadHref(channel.threadId)} aria-current={activeChannel === channel.id || active === channel.threadId ? "page" : undefined} onNavigate={navigate}>
                <HashIcon /><span>{channel.name}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>)}
          {!channels.length && <SidebarMenuItem className="px-2 py-1 text-xs text-muted-foreground">暂无频道</SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <ThreadHistoryList rows={threads} title="私聊" actor={actor.name} active={active} onChange={onThreadChange}
          onOpen={id => { navigate(); onThreadOpen(id); }}
          onNew={() => { navigate(); onThreadNew(); }} />
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>管理</SidebarGroupLabel>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "bots"} className="max-md:h-11">
              <Link href="/?view=bots" aria-current={active === "bots" ? "page" : undefined} onNavigate={navigate}>
                <BotIcon /><span>我的 Bot</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="max-md:h-11">
              <Link href="/?view=bots&new=1" onNavigate={navigate}><PlusIcon /><span>新建 Bot</span></Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "channels"} className="max-md:h-11">
              <Link href="/?view=channels" aria-current={active === "channels" ? "page" : undefined} onNavigate={navigate}>
                <UsersIcon /><span>频道</span>{invites > 0 && <Badge variant="secondary" className="ml-auto">{invites} 个邀请</Badge>}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {actor.role === "admin" && <SidebarMenuItem>
            <SidebarMenuButton asChild className="max-md:h-11">
              <Link href="/admin" onNavigate={navigate}><Settings2Icon /><span>平台管理</span></Link>
            </SidebarMenuButton>
          </SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter className="flex-row items-center justify-between border-t px-4 py-3">
      <span className="min-w-0 truncate text-sm font-medium" title={actor.name}>{actor.name}</span>
      <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={onSignOut}><LogOutIcon />退出</Button>
    </SidebarFooter>
  </Sidebar>;
}
