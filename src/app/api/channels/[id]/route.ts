import { actor } from "@/server/dal";
import { channelDetails, manageChannel } from "@/server/services/channels";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { channelAction } from "@/shared/contracts/channels";

type Params = { params: Promise<{ id: string }> };
export function GET(request: Request, { params }: Params) {
  return handle(async () => json(await channelDetails(await actor(request.headers), uuid.parse((await params).id))));
}
export function POST(request: Request, { params }: Params) {
  return handle(async () => {
    sameOrigin(request);
    return json(await manageChannel(await actor(request.headers), uuid.parse((await params).id), channelAction.parse(await request.json())));
  });
}
