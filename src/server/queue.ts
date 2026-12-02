import { PgBoss, fromDrizzle } from "pg-boss";
import { sql } from "drizzle-orm";
import type { Transaction } from "./db";

export const queueName = "agent-task";
const queueCache = globalThis as typeof globalThis & { botbotQueue?: Promise<PgBoss> };

export async function startQueue(supervise: boolean) {
  const boss = new PgBoss({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    supervise,
    schedule: false,
    superviseIntervalSeconds: 5,
    monitorIntervalSeconds: 5,
    application_name: supervise ? "botbot-worker" : "botbot-web",
  });
  boss.on("error", () => console.error("pg-boss connection or supervisor error"));
  await boss.start();
  await boss.createQueue(queueName, { retryLimit: 5, retryDelay: 1, expireInSeconds: 600, heartbeatSeconds: 12 });
  return boss;
}

export function webQueue() {
  queueCache.botbotQueue ??= startQueue(false).catch((error: unknown) => {
    delete queueCache.botbotQueue;
    throw error;
  });
  return queueCache.botbotQueue;
}

export async function enqueue(boss: PgBoss, tx: Transaction, taskId: string) {
  const jobId = await boss.send(queueName, { taskId }, { db: fromDrizzle(tx, sql) });
  if (!jobId) throw new Error("Queue did not accept the job");
  return jobId;
}
