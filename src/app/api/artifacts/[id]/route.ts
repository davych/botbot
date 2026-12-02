import { actor } from "@/server/dal";
import { preview } from "@/server/services/artifacts";
import { handle, json } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const version = new URL(request.url).searchParams.get("version");
    return json(await preview(who.id, uuid.parse((await params).id), version ? uuid.parse(version) : undefined));
  });
}
