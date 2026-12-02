import { z } from "zod";
import { actor } from "@/server/dal";
import { approvals, respond } from "@/server/agent/approvals";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

type Params = { params: Promise<{ id: string }> };
const resolution = z.object({ id: uuid, approved: z.boolean() });

export function GET(request: Request, { params }: Params) {
  return handle(async () => json(await approvals((await actor(request.headers)).id, uuid.parse((await params).id))));
}
export function POST(request: Request, { params }: Params) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const { id, approved } = resolution.parse(await request.json());
    return json(await respond(who.id, uuid.parse((await params).id), id, approved));
  });
}
