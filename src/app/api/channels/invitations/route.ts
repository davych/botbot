import { actor } from "@/server/dal";
import { answerInvite } from "@/server/services/channels";
import { handle, json, sameOrigin } from "@/server/web";
import { inviteAction } from "@/shared/contracts/channels";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const { id, accept } = inviteAction.parse(await request.json());
    return json(await answerInvite(who, id, accept));
  });
}
