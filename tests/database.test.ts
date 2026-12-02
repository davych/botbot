import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { messages, tasks, threads, user } from "@/server/db/schema";
import { submit, snapshot } from "@/server/services/chat";
import { webQueue } from "@/server/queue";

afterAll(async () => {
  await (await webQueue()).stop();
  await pool.end();
});

test("real PostgreSQL rolls back message, task and pg-boss job together", async () => {
  const id = randomUUID();
  const who = { id, name: "Integration", role: "user" as const };
  await db.insert(user).values({ id, email: id + "@example.test", name: who.name });
  const [thread] = await db.insert(threads).values({ name: "Rollback", ownerId: id }).returning();
  await expect(submit(who, { threadId: thread.id, text: "atomic write", clientId: id }, () => { throw new Error("Rollback"); })).rejects.toThrow("Rollback");
  const [result] = await db.select({ count: count() }).from(messages).where(eq(messages.threadId, thread.id));
  const [taskCount] = await db.select({ count: count() }).from(tasks).where(eq(tasks.threadId, thread.id));
  const { rows } = await pool.query("select count(*)::int as count from pgboss.job j where j.name = 'agent-task' and not exists (select 1 from agent_tasks t where t.id::text = j.data->>'taskId')");
  expect([result.count, taskCount.count, rows[0].count]).toEqual([0, 0, 0]);
  await expect(snapshot(randomUUID(), thread.id)).rejects.toMatchObject({ status: 404 });
  await db.delete(threads).where(eq(threads.id, thread.id));
  await db.delete(user).where(eq(user.id, id));
});
