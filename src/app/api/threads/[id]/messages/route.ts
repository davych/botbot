import { actor } from "@/server/dal";
import { snapshot, submit } from "@/server/services/chat";
import { handle, json, sameOrigin } from "@/server/web";
import { sendMessageInput, uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => json(await snapshot((await actor(request.headers)).id, uuid.parse((await params).id))));
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const input = sendMessageInput.parse({ ...await request.json(), threadId: (await params).id });
    return json(await submit(who, input), 202);
  });
}
