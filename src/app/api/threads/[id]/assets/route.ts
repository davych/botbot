import { actor, HttpError } from "@/server/dal";
import { draftMaterials, listAssets, saveAsset } from "@/server/services/artifacts";
import { imageLimit } from "@/server/storage/objects";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { z } from "zod";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const threadId = uuid.parse((await params).id);
    const query = new URL(request.url).searchParams;
    const draftBotId = uuid.optional().parse(query.get("draftFor") ?? undefined);
    if (query.has("asset") || query.has("reference")) {
      return json(await draftMaterials(who.id, threadId, z.array(uuid).max(8).parse(query.getAll("asset")),
        uuid.optional().parse(query.get("reference") ?? undefined), draftBotId));
    }
    return json(await listAssets(who.id, threadId, draftBotId));
  });
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > imageLimit + 8192) throw new HttpError(413, "图片大小须在 5 MB 以内。");
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "请选择图片。");
    const draftBotId = uuid.optional().parse(new URL(request.url).searchParams.get("draftFor") ?? undefined);
    return json(await saveAsset(who.id, uuid.parse((await params).id), file, request.signal, draftBotId), 201);
  });
}
