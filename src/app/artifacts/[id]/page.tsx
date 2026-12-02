import { notFound } from "next/navigation";
import { Preview } from "@/components/artifacts/preview";
import { uuid } from "@/shared/contracts/chat";

export default async function ArtifactPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ version?: string }>;
}) {
  const [{ id }, { version }] = await Promise.all([params, searchParams]);
  if (!uuid.safeParse(id).success || (version && !uuid.safeParse(version).success)) notFound();
  return <Preview id={id} initialVersion={version} />;
}
