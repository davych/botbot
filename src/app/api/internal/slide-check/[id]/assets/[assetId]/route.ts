import { assetContent, assetIds } from "@/server/services/artifacts";
import { validationDraft } from "@/server/artifacts/access";
import { HttpError } from "@/server/dal";
import { handle } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string; assetId: string }> }) {
  return handle(async () => {
    const { id, assetId } = await params;
    const { task, spec } = await validationDraft(uuid.parse(id), request.headers.get("authorization"));
    if (!assetIds(spec).includes(uuid.parse(assetId))) throw new HttpError(404, "找不到素材。");
    const result = await assetContent(task.actorId, assetId, request.signal);
    return new Response(new Uint8Array(result.bytes), { headers: {
      "Content-Type": result.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    } });
  });
}
