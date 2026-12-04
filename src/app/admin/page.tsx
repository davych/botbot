import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { actor } from "@/server/dal";

export default async function AdminPage() {
  const who = await actor(await headers()).catch(() => undefined);
  if (who?.role !== "admin") notFound();
  return <AdminShell name={who.name} />;
}
