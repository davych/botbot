import { z } from "zod";
import { actor } from "@/server/dal";
import { rotateStorage, saveStorage, storageInput, storageList, storageState, testStorage } from "@/server/storage/config";
import { handle, json, sameOrigin } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => json(await storageList(await actor(request.headers))));
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const input = await request.json();
    if (input?.action === "test") return json(await testStorage(who, z.uuid().parse(input.versionId)));
    if (input?.action === "write-state") {
      await storageState(who, z.uuid().parse(input.id), z.boolean().parse(input.enabled));
      return json({ ok: true });
    }
    if (input?.action === "rotate") {
      await rotateStorage(who, z.uuid().parse(input.versionId), input.credentials);
      return json({ ok: true });
    }
    return json(await saveStorage(who, storageInput.parse(input)), 201);
  });
}
