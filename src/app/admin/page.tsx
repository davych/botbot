import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { StoragePanel } from "@/components/admin/storage";
import { ProviderPanel } from "@/components/admin/providers";
import { Overview } from "@/components/admin/overview";
import { ConnectionsPanel } from "@/components/connections";
import { SkillsManager } from "@/components/skills";
import { Button } from "@/components/ui/button";
import { actor } from "@/server/dal";

export default async function AdminPage() {
  const who = await actor(await headers()).catch(() => undefined);
  if (who?.role !== "admin") notFound();
  return <main className="settings">
    <header className="settings-top">
      <Button asChild variant="ghost" className="max-md:min-h-11"><Link href="/"><ArrowLeftIcon />返回工作区</Link></Button>
      <h1>平台管理</h1><span className="ml-auto min-w-0 truncate text-sm text-muted-foreground">{who.name}</span>
    </header>
    <nav className="mt-3 flex flex-wrap gap-1" aria-label="平台管理分区">
      {[["providers", "Provider 与模型"], ["storage", "对象存储"], ["accounts", "账号与能力"], ["skills", "平台 Skills"], ["connections", "系统 MCP"]].map(([id, label]) =>
        <Button asChild key={id} variant="ghost" size="sm"><a href={"#" + id}>{label}</a></Button>)}
    </nav>
    <ProviderPanel />
    <StoragePanel />
    <Overview />
    <SkillsManager platform />
    <section id="connections" className="settings-section"><ConnectionsPanel scope="system" /></section>
  </main>;
}
