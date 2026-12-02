import { z } from "zod";
import { actor } from "@/server/dal";
import { db } from "@/server/db";
import { threads } from "@/server/db/schema";
import { privateBot } from "@/server/services/bots";
import { handle, json, sameOrigin } from "@/server/web";

const inputSchema = z.object({ botId: z.uuid(), name: z.string().trim().min(1).max(80).optional() });

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const { botId, name } = inputSchema.parse(await request.json());
    const { bot } = await privateBot(db, who.id, botId);
    const [row] = await db.insert(threads).values({ botId, name: name ?? bot.name, ownerId: who.id }).returning();
    return json(row, 201);
  });
}
