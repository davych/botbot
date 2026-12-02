import { actor, HttpError } from "@/server/dal";
import { listAssets, saveAsset } from "@/server/services/artifacts";
import { imageLimit } from "@/server/storage/objects";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => json(await listAssets((await actor(request.headers)).id, uuid.parse((await params).id))));
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > imageLimit + 8192) throw new HttpError(413, "图片大小须在 5 MB 以内。");
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "请选择图片。");
    return json(await saveAsset(who.id, uuid.parse((await params).id), file, request.signal), 201);
  });
}
