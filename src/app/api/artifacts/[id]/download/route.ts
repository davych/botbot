import { artifactFormats } from "@/shared/contracts/artifacts";
import { uuid } from "@/shared/contracts/chat";
import { botContentTarget } from "@/shared/contracts/bot-content";
import { csv, downloadDisposition, powerpoint } from "@/server/artifacts/export";
import { actor } from "@/server/dal";
import { assetContent, preview, requireArtifactVersion } from "@/server/services/artifacts";
import { handle } from "@/server/web";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const query = new URL(request.url).searchParams;
    const version = uuid.parse(query.get("version"));
    const id = uuid.parse((await params).id);
    const target = botContentTarget(query);
    const view = await preview(who.id, id, version, target);
    const body = view.kind === "document" ? view.spec.markdown + "\n" : view.kind === "table" ? csv(view.spec)
      : await powerpoint(view.spec, id => assetContent(who.id, id, request.signal));
    await requireArtifactVersion(who.id, id, version, target);
    const format = artifactFormats[view.kind];
    return new Response(typeof body === "string" ? body : new Uint8Array(body), { headers: {
      "Content-Type": format.mime,
      "Content-Disposition": downloadDisposition(view.title, view.version, format.extension),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  });
}
