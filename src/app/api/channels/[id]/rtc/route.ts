import { z } from "zod";
import { authenticatedSession } from "@/server/dal";
import { channelPresence, updateChannelPeer } from "@/server/services/channel-rtc";
import { handle, json, sameOrigin } from "@/server/web";
import { rtcAction } from "@/shared/contracts/channel-rtc";
import { uuid } from "@/shared/contracts/chat";

type Params = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Params) {
  return handle(async () => {
    const { who, sessionId } = await authenticatedSession(request.headers);
    const query = new URL(request.url).searchParams;
    const after = z.coerce.number().int().nonnegative().parse(query.get("after") ?? "0");
    return json(await channelPresence(who, sessionId, uuid.parse((await params).id), uuid.parse(query.get("peer")), after));
  });
}

export function POST(request: Request, { params }: Params) {
  return handle(async () => {
    sameOrigin(request);
    const { who, sessionId } = await authenticatedSession(request.headers);
    return json(await updateChannelPeer(who, sessionId, uuid.parse((await params).id), rtcAction.parse(await request.json()), request.headers));
  });
}
