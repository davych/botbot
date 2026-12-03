import { actor } from "@/server/dal";
import { modelList, putModel } from "@/server/providers/config";
import { probeModel } from "@/server/providers/model";
import { requireAdmin } from "@/server/storage/config";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { modelInput } from "@/shared/contracts/config";

export function GET(request: Request) {
  return handle(async () => {
    requireAdmin(await actor(request.headers));
    return json(await modelList());
  });
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    requireAdmin(who);
    const input = await request.json();
    if (input?.action === "probe") return json(await probeModel(who, uuid.parse(input.id)));
    return json(await putModel(who, modelInput.parse(input)), 201);
  });
}
