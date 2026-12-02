import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { and, count, eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { agentRuns, artifactVersions, messages, pendingObjects, taskNotes, tasks, threads, toolCalls, user } from "@/server/db/schema";
import { webQueue } from "@/server/queue";
import { submit } from "@/server/services/chat";
import { saveStorage, storageInput } from "@/server/storage/config";
import { preview } from "@/server/services/artifacts";

const enabled = process.env.BOTBOT_TEST_RECOVERY === "true";

async function worker(crash?: string) {
  const child = spawn(process.execPath, ["--import", "tsx", "src/worker/index.ts"], {
    env: { ...process.env, BOTBOT_DEMO: "true", BOTBOT_TEST_CRASH_PHASE: crash ?? "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  await expect.poll(() => output.includes("Botbot Worker ready"), { timeout: 12_000 }).toBe(true);
  return { exit, stop: async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await Promise.race([exit, delay(8000).then(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); })]);
  } };
}

afterAll(async () => {
  if (enabled) await (await webQueue()).stop();
  await pool.end();
});

for (const phase of ["model", "tool", "upload"]) {
  const upload = phase === "upload";
  test.skipIf(!enabled || (upload && process.env.BOTBOT_TEST_UPLOAD_RECOVERY !== "true"))(
    "Worker SIGKILL during " + phase + " recovers without replaying a committed effect", { timeout: 85_000 }, async () => {
    const id = randomUUID();
    const who = { id, name: "Recovery fixture", role: "admin" as const };
    await db.insert(user).values({ id, name: who.name, email: id + "@example.test", role: who.role });
    if (upload) await saveStorage(who, storageInput.parse({
      name: "Upload crash fixture", kind: "minio", endpoint: process.env.MINIO_ENDPOINT, bucket: process.env.MINIO_BUCKET,
      region: "us-east-1", prefix: "crash/" + id, defaultWrite: true,
      credentials: { accessKeyId: process.env.MINIO_ROOT_USER, secretAccessKey: process.env.MINIO_ROOT_PASSWORD },
    }));
    const [thread] = await db.insert(threads).values({ name: "Recovery", ownerId: id }).returning();
    const first = await worker(phase);
    let taskId: string;
    try {
      const { tasks: queued } = await submit(who, {
        threadId: thread.id, text: "记录验收条件并回复", clientId: randomUUID(),
        options: upload ? { artifact: "slide_deck" } : undefined,
      });
      taskId = queued[0].id;
      const result = await Promise.race([first.exit, delay(30_000).then(() => null)]);
      expect(result?.signal).toBe("SIGKILL");
    } finally { await first.stop(); }
    const recovery = await worker();
    try {
      await expect.poll(async () => (await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) }))?.state, { timeout: 45_000, interval: 350 })
        .toBe("succeeded");
      const runs = await db.select().from(agentRuns).where(eq(agentRuns.taskId, taskId));
      expect(runs.map(run => run.state).sort()).toEqual(upload ? ["interrupted", "succeeded", "waiting_tool"] : ["interrupted", "succeeded"]);
      if (upload) {
        const versions = await db.select().from(artifactVersions).where(eq(artifactVersions.taskId, taskId));
        expect(versions).toHaveLength(1);
        expect((await preview(id, versions[0].artifactId)).versions).toHaveLength(1);
        expect(await db.select().from(pendingObjects).where(eq(pendingObjects.storageId, versions[0].storageId))).toHaveLength(0);
        return;
      }
      const ledger = await db.select().from(toolCalls).where(eq(toolCalls.taskId, taskId));
      expect(ledger).toHaveLength(1);
      expect(ledger[0].state).toBe("succeeded");
      const [notes] = await db.select({ count: count() }).from(taskNotes).where(eq(taskNotes.callId, ledger[0].id));
      const [replies] = await db.select({ count: count() }).from(messages).where(and(eq(messages.replyTaskId, taskId), eq(messages.threadId, thread.id)));
      expect([notes.count, replies.count]).toEqual([1, 1]);
    } finally { await recovery.stop(); }
  });
}
