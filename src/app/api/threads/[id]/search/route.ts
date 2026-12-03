import { z } from "zod";
import { actor } from "@/server/dal";
import { searchMessages } from "@/server/services/message-search";
import { handle, json } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const threadId = uuid.parse((await params).id);
    const query = z.string().trim().min(1).max(120).parse(new URL(request.url).searchParams.get("query"));
    return json(await searchMessages(who.id, threadId, query));
  });
}
