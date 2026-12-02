import { actor } from "@/server/dal";
import { cancelTask } from "@/server/agent/state";
import { webQueue } from "@/server/queue";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    return json(await cancelTask(await webQueue(), who.id, uuid.parse((await params).id)));
  });
}
