import { asc, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { threads, user } from "@/server/db/schema";
import { actor } from "@/server/dal";
import { handle, json } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const own = await db.transaction(async tx => {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, who.id)).for("update");
      const existing = await tx.select().from(threads).where(eq(threads.ownerId, who.id)).orderBy(asc(threads.createdAt));
      return existing.length || process.env.BOTBOT_DEMO !== "true" ? existing
        : tx.insert(threads).values({ ownerId: who.id, name: "演示会话" }).returning();
    });
    return json({ actor: who, threads: own, demo: process.env.BOTBOT_DEMO === "true" });
  });
}
