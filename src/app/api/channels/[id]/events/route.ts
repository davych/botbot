import { z } from "zod";
import { actor, requireChannel } from "@/server/dal";
import { channelStream } from "@/server/services/channel-events";
import { handle } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = uuid.parse((await params).id);
    await requireChannel(who.id, id);
    const cursor = z.coerce.number().int().nonnegative().parse(
      request.headers.get("Last-Event-ID") ?? new URL(request.url).searchParams.get("afterSeq") ?? 0,
    );
    return channelStream(id, who.id, cursor, request.signal);
  });
}
