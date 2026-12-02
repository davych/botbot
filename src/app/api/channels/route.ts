import { actor } from "@/server/dal";
import { channelList, createChannel, invitations } from "@/server/services/channels";
import { handle, json, sameOrigin } from "@/server/web";
import { newChannel } from "@/shared/contracts/channels";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const [channels, invites] = await Promise.all([channelList(who), invitations(who)]);
    return json({ channels, invites });
  });
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await createChannel(await actor(request.headers), newChannel.parse(await request.json())), 201);
  });
}
