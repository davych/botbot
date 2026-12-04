import { actor } from "@/server/dal";
import { openReply } from "@/server/services/chat";
import { handle, json, sameOrigin } from "@/server/web";
import { openReplyInput } from "@/shared/contracts/channels";
import { uuid } from "@/shared/contracts/chat";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const { messageId } = openReplyInput.parse(await request.json());
    return json(await openReply(who, uuid.parse((await params).id), messageId));
  });
}
