"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BotMessageSquareIcon, ChevronRightIcon, ChevronsUpDownIcon, HashIcon, LogOutIcon, PlusIcon, Settings2Icon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import type { ThreadListRow } from "@/shared/contracts/channels";
import type { Channel } from "./channels";
import { BotAvatar, type BotCardData } from "./bot-cards";
import { MessageAvatar, type ChatIdentity } from "./chat/message-avatar";
import { ThreadHistoryList, type ThreadChange } from "./chat/thread-list";
import { WorkspaceLink } from "./workspace-navigation";

export const threadHref = (id: string) => "/?thread=" + encodeURIComponent(id);
export const botHref = (id: string) => "/?bot=" + encodeURIComponent(id);

function storedGroups(key: string): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}; }
  catch { return {}; }
}

function UnreadDot({ id }: { id: string }) {
  return <span className="size-1.5 shrink-0 rounded-full bg-current" data-unread><span id={id} className="sr-only">未读</span></span>;
}

export function WorkspaceSidebar({ actor, bots, threads, channels, invites, active, activeChannel, activeBot,
  navigation, onNavigate, onSignOut, onOpenThread, onNewChat, onChangeThread }: {
  actor: ChatIdentity & { role: "admin" | "user" };
  bots: (BotCardData & { available: boolean })[];
  threads: ThreadListRow[];
  channels: Channel[];
  invites: number;
  active?: string;
  activeChannel?: string;
  activeBot?: string;
  navigation: boolean;
  onNavigate: (destination?: "channel" | "bot") => void;
  onSignOut: () => void;
  onOpenThread: (id: string) => void;
  onNewChat: (id: string) => void;
  onChangeThread: (id: string, change: ThreadChange) => Promise<void>;
}) {
  const legacy = threads.filter(row => !row.botId);
  const createBot = "/?view=bots&new=1";
  const createChannel = "/?view=channels&new=1";
  const storageKey = "botbot.thread-groups." + actor.id;
  const [groups, setGroups] = useState(() => storedGroups(storageKey));
  const setGroup = useCallback((botId: string, expanded: boolean) => {
    const updated = { ...storedGroups(storageKey), [botId]: expanded };
    try { localStorage.setItem(storageKey, JSON.stringify(updated)); }
    catch { /* The open state remains available in this tab. */ }
    setGroups(previous => ({ ...previous, ...updated }));
  }, [storageKey]);
  useEffect(() => {
    if (activeBot && typeof groups[activeBot] !== "boolean") queueMicrotask(() => setGroup(activeBot, true));
  }, [activeBot, groups, setGroup]);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === storageKey) setGroups(storedGroups(storageKey)); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  return <Sidebar collapsible="none" className={"workspace-rail shrink-0 md:flex " + (navigation ? "flex max-md:w-full" : "hidden")}>
    <SidebarHeader className="px-5 pt-6 pb-6">
      <WorkspaceLink className="workspace-brand w-fit rounded-md" href="/?view=chats" onNavigate={() => onNavigate()}>
        <span className="brand-mark"><BotMessageSquareIcon aria-hidden="true" /></span>
        <span>BotBot</span>
      </WorkspaceLink>
    </SidebarHeader>
    <SidebarContent role="navigation" aria-label="工作区" className="gap-4 px-3 pb-3">
      <SidebarGroup className="gap-1 p-0">
        <div className="flex items-center justify-between px-2">
          <SidebarGroupLabel className="nav-heading px-0">Bots</SidebarGroupLabel>
          <Button asChild size="icon-sm" variant="ghost" className="rail-control max-md:size-11" aria-label="新建 Bot">
            <WorkspaceLink href={createBot} title="新建 Bot" onNavigate={() => onNavigate()}><PlusIcon /></WorkspaceLink>
          </Button>
        </div>
        <SidebarMenu aria-label="Bots">
          {bots.map(bot => {
            const selected = bot.id === activeBot;
            const namesakes = bots.filter(item => item.name === bot.name);
            const note = namesakes.length > 1 || !bot.available ? bot.description || (bot.available ? "同名 Bot " + (namesakes.indexOf(bot) + 1) : "已停用") : undefined;
            const rows = threads.filter(row => row.botId === bot.id);
            const expanded = groups[bot.id] ?? selected;
            const unread = !expanded && rows.some(row => row.unread);
            return <SidebarMenuItem key={bot.id}>
              <div className="flex min-w-0 items-center gap-1">
                <SidebarMenuButton asChild isActive={selected} className="rail-row h-auto min-h-11 flex-1 px-2 py-1.5" data-nav-kind="bot">
                  <WorkspaceLink href={bot.available ? botHref(bot.id) : threadHref(rows.find(row => !row.archived)?.id ?? rows[0].id)}
                    aria-label={bot.name} aria-describedby={unread ? "unread-" + bot.id : undefined}
                    aria-current={selected ? "location" : undefined} onNavigate={() => onNavigate("bot")}>
                    <BotAvatar compact name={bot.name} url={bot.avatarUrl} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{bot.name}</span>
                      {note && <span className="nav-detail block truncate text-xs">{note}</span>}
                    </span>
                    {unread && <UnreadDot id={"unread-" + bot.id} />}
                  </WorkspaceLink>
                </SidebarMenuButton>
                {selected && bot.available && <Button size="icon-sm" variant="ghost" className="rail-control size-9 max-md:size-11"
                  aria-label="新建对话" title="新建对话" onClick={() => onNewChat(bot.id)}><PlusIcon /></Button>}
                {rows.length > 0 && <Button size="icon-sm" variant="ghost" className="rail-control size-9 max-md:size-11"
                  aria-label={`${expanded ? "折叠" : "展开"} ${bot.name} 的对话`} aria-expanded={expanded} aria-controls={"bot-chats-" + bot.id}
                  onClick={() => setGroup(bot.id, !expanded)}>
                  <ChevronRightIcon className={expanded ? "rotate-90" : undefined} />
                </Button>}
              </div>
              {expanded && rows.length > 0 && <div id={"bot-chats-" + bot.id} className="rail-threads my-1.5 ml-[1.45rem] border-l pl-2">
                <ThreadHistoryList title={bot.name + " 的对话"} rows={rows} active={active} onOpen={onOpenThread} onChange={onChangeThread} />
              </div>}
            </SidebarMenuItem>;
          })}
          {!bots.length && <SidebarMenuItem className="nav-detail px-2 py-1.5 text-sm">创建 Bot 开始对话</SidebarMenuItem>}
        </SidebarMenu>
        {legacy.length > 0 && <ThreadHistoryList title="其他对话" rows={legacy}
          active={active} onOpen={onOpenThread} onChange={onChangeThread} />}
      </SidebarGroup>
      <SidebarGroup className="gap-1 p-0">
        <div className="flex items-center justify-between px-2">
          <SidebarGroupLabel className="nav-heading px-0">频道</SidebarGroupLabel>
          <Button asChild size="icon-sm" variant="ghost" className="rail-control max-md:size-11" aria-label="新建频道">
            <WorkspaceLink href={createChannel} title="新建频道" onNavigate={() => onNavigate()}><PlusIcon /></WorkspaceLink>
          </Button>
        </div>
        <SidebarMenu aria-label="频道">
          {channels.map(channel => <SidebarMenuItem key={channel.id}>
            <SidebarMenuButton asChild isActive={activeChannel === channel.id} className="rail-row min-h-11 px-2" data-nav-kind="channel">
              <WorkspaceLink href={threadHref(channel.threadId)} aria-current={activeChannel === channel.id ? "page" : undefined}
                aria-label={channel.name} aria-describedby={channel.unread ? "unread-" + channel.id : undefined}
                onNavigate={() => onNavigate("channel")}>
                <span className="channel-mark"><HashIcon aria-hidden="true" /></span>
                <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                {channel.unread && <UnreadDot id={"unread-" + channel.id} />}
              </WorkspaceLink>
            </SidebarMenuButton>
          </SidebarMenuItem>)}
          {invites > 0 && <SidebarMenuItem>
            <SidebarMenuButton asChild className="rail-row min-h-11 px-2">
              <WorkspaceLink href="/?view=channels" onNavigate={() => onNavigate("channel")}><UsersIcon />频道邀请
                <span className="nav-detail ml-auto tabular-nums">{invites}</span>
              </WorkspaceLink>
            </SidebarMenuButton>
          </SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter className="rail-footer px-3 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="rail-control h-12 w-full justify-start gap-2.5 px-2" aria-label="账号和设置">
            <MessageAvatar {...actor} />
            <span className="min-w-0 flex-1 truncate text-left">{actor.name}</span>
            <ChevronsUpDownIcon className="opacity-75" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-52">
          <DropdownMenuItem asChild><WorkspaceLink href="/?view=bots" onNavigate={() => onNavigate()}><BotMessageSquareIcon />我的 Bot</WorkspaceLink></DropdownMenuItem>
          <DropdownMenuItem asChild><WorkspaceLink href="/?view=channels" onNavigate={() => onNavigate()}><UsersIcon />频道设置与邀请</WorkspaceLink></DropdownMenuItem>
          {actor.role === "admin" && <DropdownMenuItem asChild><Link href="/admin" prefetch={false}><Settings2Icon />平台管理</Link></DropdownMenuItem>}
          <DropdownMenuItem onSelect={onSignOut}><LogOutIcon />退出</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarFooter>
  </Sidebar>;
}
