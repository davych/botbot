import { collaborationAction } from "@/shared/contracts/collaboration";
import { uuid } from "@/shared/contracts/chat";
import { actor } from "@/server/dal";
import { changeCollaboration, collaborationState } from "@/server/services/collaborations";
import { handle, json, sameOrigin } from "@/server/web";

type Params = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Params) {
  return handle(async () => json(await collaborationState((await actor(request.headers)).id, uuid.parse((await params).id))));
}

export function POST(request: Request, { params }: Params) {
  return handle(async () => {
    sameOrigin(request);
    return json(await changeCollaboration(await actor(request.headers), uuid.parse((await params).id), collaborationAction.parse(await request.json())));
  });
}
