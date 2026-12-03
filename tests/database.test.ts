import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { messages, tasks, threads, user } from "@/server/db/schema";
import { submit, snapshot } from "@/server/services/chat";
import { queueName, webQueue } from "@/server/queue";
import { cancelTask, claim, finish } from "@/server/agent/state";
import { retryExecution } from "@/server/agent/executions";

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

test("stop and completion fence each other and repeated retries keep one source message", async () => {
  const id = randomUUID();
  const who = { id, name: "Retry integration", role: "user" as const };
  await db.insert(user).values({ id, email: id + "@example.test", name: who.name });
  const [thread] = await db.insert(threads).values({ name: "Retry race", ownerId: id }).returning();
  const boss = await webQueue();
  for (const order of ["stop-first", "complete-first", "concurrent"]) {
    const request = { threadId: thread.id, text: "Original " + order, clientId: randomUUID() };
    const { message, tasks: [task] } = await submit(who, request);
    const { jobId } = (await db.query.tasks.findFirst({ where: eq(tasks.id, task.id) }))!;
    await boss.cancel(queueName, jobId!);
    const run = (await claim(boss, { taskId: task.id }, jobId!))!;
    const stop = () => cancelTask(boss, id, task.id);
    const complete = () => finish(boss, run, "succeeded", undefined, { id: randomUUID(), text: "Finished" });
    if (order === "concurrent") await Promise.all([stop(), complete()]);
    else if (order === "stop-first") {
      expect(await stop()).toEqual({ state: "cancel_requested" });
      await complete();
    } else {
      await complete();
      expect(await stop()).toEqual({ state: "succeeded" });
    }
    const result = await snapshot(id, thread.id);
    const execution = result.executions.find(row => row.id === task.id)!;
    const replies = result.history.filter(row => row.replyTaskId === task.id);
    expect(replies).toHaveLength(execution.progress.state === "succeeded" ? 1 : 0);
    if (order === "stop-first") {
      expect(execution.progress.state).toBe("cancelled");
      await expect(retryExecution(randomUUID(), task.id)).rejects.toMatchObject({ status: 404 });
      const [retry, duplicate] = await Promise.all([retryExecution(id, task.id), retryExecution(id, task.id)]);
      expect(retry.id).toBe(duplicate.id);
      const persisted = await db.query.tasks.findFirst({ where: eq(tasks.id, retry.id) });
      expect(persisted).toMatchObject({ retryOf: task.id, messageId: message.id, options: task.options });
      await cancelTask(boss, id, retry.id);
      expect((await submit(who, request)).tasks.map(row => row.id)).toEqual([task.id]);
    }
  }
});
