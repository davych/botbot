import { actor } from "@/server/dal";
import { botHistory, botSettings, saveBot } from "@/server/services/bots";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { botInput } from "@/shared/contracts/config";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = new URL(request.url).searchParams.get("id");
    return json(id ? await botHistory(who, uuid.parse(id)) : await botSettings(who));
  });
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await saveBot(await actor(request.headers), botInput.parse(await request.json())), 201);
  });
}
