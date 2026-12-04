import { z } from "zod";
import { botFiles, soulUpdate } from "@/shared/contracts/bot-content";
import { uuid } from "@/shared/contracts/chat";
import { actor } from "@/server/dal";
import { botContent, editSoul } from "@/server/services/bot-content";
import { handle, json, sameOrigin } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const query = new URL(request.url).searchParams;
    const file = z.enum(botFiles).optional().parse(query.get("file") ?? undefined);
    const result = await botContent(who, uuid.parse(query.get("thread")), uuid.parse(query.get("bot")),
      query.get("draft") === "1", file, query.get("timeZone") ?? undefined);
    if (file && query.get("download") === "1" && "markdown" in result) {
      return new Response(result.markdown, { headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": 'attachment; filename="' + file + '"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      } });
    }
    return json(result);
  });
}

export function PATCH(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const query = new URL(request.url).searchParams;
    return json(await editSoul(who, uuid.parse(query.get("thread")), uuid.parse(query.get("bot")),
      query.get("draft") === "1", soulUpdate.parse(await request.json())));
  });
}
