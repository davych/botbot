import { actor } from "@/server/dal";
import { snapshot } from "@/server/services/chat";
import { handle, json } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = uuid.parse((await params).id);
    return json(await snapshot(who.id, id));
  });
}
