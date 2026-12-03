import { artifactFormats } from "@/shared/contracts/artifacts";
import { uuid } from "@/shared/contracts/chat";
import { csv, downloadDisposition, powerpoint } from "@/server/artifacts/export";
import { actor, requireThread } from "@/server/dal";
import { assetContent, preview } from "@/server/services/artifacts";
import { handle } from "@/server/web";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const version = uuid.parse(new URL(request.url).searchParams.get("version"));
    const view = await preview(who.id, uuid.parse((await params).id), version);
    const body = view.kind === "document" ? view.spec.markdown + "\n" : view.kind === "table" ? csv(view.spec)
      : await powerpoint(view.spec, id => assetContent(who.id, id, request.signal));
    await requireThread(who.id, view.threadId);
    const format = artifactFormats[view.kind];
    return new Response(typeof body === "string" ? body : new Uint8Array(body), { headers: {
      "Content-Type": format.mime,
      "Content-Disposition": downloadDisposition(view.title, view.version, format.extension),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  });
}
