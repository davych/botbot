import { PgBoss, fromDrizzle } from "pg-boss";
import { sql } from "drizzle-orm";
import type { Transaction } from "./db";

export const queueName = "agent-task";
export type JobData = { taskId: string; stage?: "slides" };
const queueCache = globalThis as typeof globalThis & { botbotQueue?: Promise<PgBoss> };

export async function startQueue(supervise: boolean, initialize = false) {
  const boss = new PgBoss({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    supervise,
    schedule: false,
    superviseIntervalSeconds: 5,
    monitorIntervalSeconds: 5,
    migrate: initialize,
    application_name: supervise ? "botbot-worker" : "botbot-web",
  });
  boss.on("error", () => console.error("pg-boss connection or supervisor error"));
  await boss.start();
  if (initialize) await boss.createQueue(queueName, { retryLimit: 5, retryDelay: 1, expireInSeconds: 600, heartbeatSeconds: 12 });
  return boss;
}

export function webQueue() {
  queueCache.botbotQueue ??= startQueue(false).catch((error: unknown) => {
    delete queueCache.botbotQueue;
    throw error;
  });
  return queueCache.botbotQueue;
}

export async function enqueue(boss: PgBoss, tx: Transaction, taskId: string, stage?: JobData["stage"], startAfter?: Date) {
  const jobId = await boss.send(queueName, { taskId, stage } satisfies JobData, { db: fromDrizzle(tx, sql), startAfter });
  if (!jobId) throw new Error("Queue did not accept the job");
  return jobId;
}
