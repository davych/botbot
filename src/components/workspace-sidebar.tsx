"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { BotIcon, BotMessageSquareIcon, HashIcon, LogOutIcon, PlusIcon, Settings2Icon, UsersIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupLabel,
  SidebarHeader, SidebarInput, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import type { Channel } from "./channels";
import { BotAvatar, type BotCardData } from "./bot-cards";
import type { WorkItem } from "@/shared/contracts/activity";
import { WorkSummary } from "./chat/work-summary";

export const threadHref = (id: string) => "/?thread=" + encodeURIComponent(id);
export const botHref = (id: string) => "/?bot=" + encodeURIComponent(id);
const threadRow = "relative pl-3 before:absolute before:inset-y-2 before:left-0 before:w-px before:rounded-full data-[active=true]:text-sidebar-primary data-[active=true]:before:bg-sidebar-primary";

export function WorkspaceSidebar({ actor, bots, channels, invites, active, activeChannel, activeBot,
  work, workError, onWorkReload, onWorkOpen,
  onNavigate, onSignOut, onMobileClose }: {
  actor: { name: string; role: "admin" | "user" };
  bots: BotCardData[];
  channels: Channel[];
  invites: number;
  active: string | undefined;
  activeChannel?: string;
  activeBot?: string;
  work: WorkItem[]; workError: string; onWorkReload: () => void; onWorkOpen: (item: WorkItem) => void;
  onNavigate: (destination?: "channel" | "bot") => void;
  onSignOut: () => void;
  onMobileClose: (navigated: boolean) => void;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const mobileNavigation = useRef(false);
  const [botQuery, setBotQuery] = useState("");
  const botSearchId = useId();
  const term = botQuery.trim().normalize("NFKC").toLocaleLowerCase();
  const matches = bots.filter(bot => (bot.name + " " + (bot.description ?? "")).normalize("NFKC").toLocaleLowerCase().includes(term));
  function navigate(destination?: "channel" | "bot") {
    if (isMobile) {
      mobileNavigation.current = true;
      setOpenMobile(false);
    }
    onNavigate(destination);
  }
  return <Sidebar onMobileCloseAutoFocus={event => {
    event.preventDefault();
    onMobileClose(mobileNavigation.current);
    mobileNavigation.current = false;
  }}>
    <SidebarHeader className="h-16 flex-row items-center justify-between border-b px-4">
      <Link className="flex items-center gap-2 rounded-sm font-semibold focus-visible:outline-2" href="/" onNavigate={() => navigate()}>
        <BotMessageSquareIcon className="size-5" /> botbot
      </Link>
      <Button type="button" className="size-10 md:hidden" variant="ghost" size="icon"
        aria-label="关闭会话侧栏" onClick={() => setOpenMobile(false)}><XIcon /></Button>
    </SidebarHeader>
    <SidebarContent role="navigation" aria-label="工作区">
      <SidebarGroup className="pb-0">
        <WorkSummary items={work} error={workError} onReload={onWorkReload} onOpen={item => { navigate(); onWorkOpen(item); }} />
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>协作频道</SidebarGroupLabel>
        <SidebarGroupAction asChild>
          <Link href="/?view=channels&new=1" aria-label="新建频道" title="新建频道" onNavigate={() => navigate()}><PlusIcon /></Link>
        </SidebarGroupAction>
        <SidebarMenu aria-label="协作频道">
          {channels.map(channel => <SidebarMenuItem key={channel.id}>
            <SidebarMenuButton asChild isActive={activeChannel === channel.id || active === channel.threadId} className={threadRow + " max-md:h-11"}>
              <Link href={threadHref(channel.threadId)} aria-current={activeChannel === channel.id || active === channel.threadId ? "page" : undefined}
                onNavigate={() => navigate("channel")}>
                <HashIcon /><span className="min-w-0 flex-1 truncate">{channel.name}</span>
                {work.some(item => item.channelId === channel.id && item.attention) && <Badge variant="secondary" className="ml-auto">待处理</Badge>}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>)}
          {!channels.length && <SidebarMenuItem className="px-2 py-1 text-xs text-muted-foreground">暂无频道</SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Bots</SidebarGroupLabel>
        {bots.length > 0 && <SidebarInput type="search" aria-label="搜索 Bot" aria-controls={botSearchId}
          placeholder="搜索 Bot" className="mb-1 max-md:min-h-11" value={botQuery} onChange={event => setBotQuery(event.target.value)} />}
        <SidebarMenu aria-label="Bots" id={botSearchId}>
          {matches.map(bot => {
            const namesakes = bots.filter(item => item.name === bot.name);
            const uniqueDescription = bot.description && namesakes.filter(item => item.description === bot.description).length === 1;
            const context = namesakes.length > 1 ? (uniqueDescription ? bot.description : "同名 Bot " + (namesakes.indexOf(bot) + 1)) : undefined;
            return <SidebarMenuItem key={bot.id}>
              <SidebarMenuButton asChild isActive={activeBot === bot.id} className={threadRow + " h-auto min-h-11 items-start py-2"}>
                <Link href={botHref(bot.id)} title={context ? bot.name + " · " + context : bot.name}
                  aria-current={activeBot === bot.id ? "page" : undefined} onNavigate={() => navigate("bot")}>
                  <BotAvatar compact name={bot.name} url={bot.avatarUrl} />
                  <span className="min-w-0 flex-1 !overflow-visible !whitespace-normal">
                    <span className="block wrap-anywhere">{bot.name}</span>
                    {context && <span className="block wrap-anywhere text-xs text-muted-foreground">{context}</span>}
                  </span>
                  {work.some(item => item.botId === bot.id && !item.channelId && item.attention) && <Badge variant="secondary" className="ml-auto">待处理</Badge>}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>;
          })}
          {!bots.length && <SidebarMenuItem className="px-2 py-1 text-xs text-muted-foreground">暂无可聊天的 Bot</SidebarMenuItem>}
          {bots.length > 0 && !matches.length && <SidebarMenuItem className="px-2 py-1 text-xs text-muted-foreground">
            <span role="status">没有匹配的 Bot。</span>
          </SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>管理</SidebarGroupLabel>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "bots"} className="max-md:h-11">
              <Link href="/?view=bots" aria-current={active === "bots" ? "page" : undefined} onNavigate={() => navigate()}>
                <BotIcon /><span>我的 Bot</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="max-md:h-11">
              <Link href="/?view=bots&new=1" onNavigate={() => navigate()}><PlusIcon /><span>新建 Bot</span></Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "channels"} className="max-md:h-11">
              <Link href="/?view=channels" aria-current={active === "channels" ? "page" : undefined} onNavigate={() => navigate("channel")}>
                <UsersIcon /><span>频道</span>{invites > 0 && <Badge variant="secondary" className="ml-auto">{invites} 个邀请</Badge>}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {actor.role === "admin" && <SidebarMenuItem>
            <SidebarMenuButton asChild className="max-md:h-11">
              <Link href="/admin" onNavigate={() => navigate()}><Settings2Icon /><span>平台管理</span></Link>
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
