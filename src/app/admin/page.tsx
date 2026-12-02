import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StoragePanel } from "@/components/admin/storage";
import { ProviderPanel } from "@/components/admin/providers";
import { Overview } from "@/components/admin/overview";
import { ConnectionsPanel } from "@/components/connections";
import { actor } from "@/server/dal";

export default async function AdminPage() {
  const who = await actor(await headers()).catch(() => undefined);
  if (who?.role !== "admin") notFound();
  return <main className="settings">
    <header className="settings-top"><Link href="/">返回工作区</Link><h1>平台管理</h1><span className="muted">{who.name}</span></header>
    <ProviderPanel />
    <StoragePanel />
    <Overview />
    <section className="settings-section"><ConnectionsPanel scope="system" /></section>
  </main>;
}
