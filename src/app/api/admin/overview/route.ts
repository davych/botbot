import { and, count, desc, eq, sum } from "drizzle-orm";
import { z } from "zod";
import { actor, HttpError } from "@/server/dal";
import { db } from "@/server/db";
import { auditEvents, session, tasks, usageRecords, user } from "@/server/db/schema";
import { requireAdmin } from "@/server/storage/config";
import { handle, json, sameOrigin } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => {
    requireAdmin(await actor(request.headers));
    const [accounts, counts, usage, audit] = await Promise.all([
      db.select({ id: user.id, name: user.name, email: user.email, role: user.role, enabled: user.enabled })
        .from(user).orderBy(desc(user.createdAt)).limit(100),
      db.select({ state: tasks.state, count: count() }).from(tasks).groupBy(tasks.state),
      db.select({ in: sum(usageRecords.inputTokens), out: sum(usageRecords.outputTokens) }).from(usageRecords),
      db.select({ action: auditEvents.action, createdAt: auditEvents.createdAt }).from(auditEvents).orderBy(desc(auditEvents.createdAt)).limit(15),
    ]);
    return json({ accounts, counts, usage: usage[0], audit });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    requireAdmin(who);
    const { id, enabled } = z.object({ id: z.string().max(100), enabled: z.boolean() }).parse(await request.json());
    if (id === who.id && !enabled) throw new HttpError(409, "请保留当前管理员账号。");
    await db.transaction(async tx => {
      const [target] = await tx.update(user).set({ enabled, updatedAt: new Date() }).where(and(eq(user.id, id), eq(user.role, "user"))).returning({ id: user.id });
      if (!target) throw new HttpError(404, "找不到可管理的普通账号。");
      if (!enabled) await tx.delete(session).where(eq(session.userId, target.id));
      await tx.insert(auditEvents).values({ actorId: who.id, action: enabled ? "user.enabled" : "user.disabled", subjectId: target.id });
    });
    return json({ ok: true });
  });
}
