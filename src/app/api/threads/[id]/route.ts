import { actor } from "@/server/dal";
import { snapshot } from "@/server/services/chat";
import { manageThread } from "@/server/services/threads";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { threadAction } from "@/shared/contracts/channels";
import { z } from "zod";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = uuid.parse((await params).id);
    const before = new URL(request.url).searchParams.get("before");
    return json(await snapshot(who.id, id, before ? z.coerce.number().int().positive().parse(before) : undefined));
  });
}

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    return json(await manageThread(await actor(request.headers), uuid.parse((await params).id), threadAction.parse(await request.json())));
  });
}
