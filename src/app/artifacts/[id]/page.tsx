import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Preview } from "@/components/artifacts/preview";
import { uuid } from "@/shared/contracts/chat";
import { actor, HttpError } from "@/server/dal";
import { artifactPageTarget } from "@/server/services/artifacts";

export default async function ArtifactPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ version?: string }>;
}) {
  const [{ id }, { version }] = await Promise.all([params, searchParams]);
  if (!uuid.safeParse(id).success || (version && !uuid.safeParse(version).success)) notFound();
  try {
    const who = await actor(await headers());
    const target = await artifactPageTarget(who.id, id, version);
    if (target.botId) {
      const { thread } = target;
      const query = new URLSearchParams({ thread: thread.mainThreadId ?? thread.id, content: target.botId, file: id, version: target.versionId });
      if (thread.parentMessageId) query.set("reply", thread.id);
      redirect("/?" + query);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 401) redirect("/");
      if (error.status === 404) notFound();
    }
    throw error;
  }
  return <Preview id={id} initialVersion={version} />;
}
