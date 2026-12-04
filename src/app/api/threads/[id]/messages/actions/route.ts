import { z } from "zod";
import { actor } from "@/server/dal";
import { chooseBranch, rateMessage } from "@/server/services/message-branches";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("branch"), headId: uuid }),
  z.object({ action: z.literal("feedback"), messageId: uuid, rating: z.enum(["positive", "negative"]) }),
]);

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const thread = uuid.parse((await params).id);
    const input = action.parse(await request.json());
    return json(input.action === "branch" ? await chooseBranch(who.id, thread, input.headId)
      : await rateMessage(who.id, thread, input.messageId, input.rating));
  });
}
