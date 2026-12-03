import { actor } from "@/server/dal";
import { newThread, threadList } from "@/server/services/threads";
import { handle, json, sameOrigin } from "@/server/web";
import { createThreadInput } from "@/shared/contracts/channels";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request) {
  return handle(async () => {
    const channelId = new URL(request.url).searchParams.get("channel");
    return json(await threadList(await actor(request.headers), channelId ? uuid.parse(channelId) : undefined));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await newThread(await actor(request.headers), createThreadInput.parse(await request.json())), 201);
  });
}
