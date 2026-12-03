import { actor } from "@/server/dal";
import { newThread, threadList } from "@/server/services/threads";
import { handle, json, sameOrigin } from "@/server/web";
import { createThreadInput } from "@/shared/contracts/channels";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request) {
  return handle(async () => {
    const query = new URL(request.url).searchParams;
    const channelId = uuid.optional().parse(query.get("channel") ?? undefined);
    const botId = uuid.optional().parse(query.get("bot") ?? undefined);
    return json(await threadList(await actor(request.headers), channelId, botId));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await newThread(await actor(request.headers), createThreadInput.parse(await request.json())), 201);
  });
}
