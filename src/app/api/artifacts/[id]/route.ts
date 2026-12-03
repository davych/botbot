import { actor } from "@/server/dal";
import { preview } from "@/server/services/artifacts";
import { handle, json } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { botContentTarget } from "@/shared/contracts/bot-content";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const query = new URL(request.url).searchParams;
    const version = query.get("version");
    return json(await preview(who.id, uuid.parse((await params).id), version ? uuid.parse(version) : undefined, botContentTarget(query)));
  });
}
