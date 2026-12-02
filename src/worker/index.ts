import { runJob } from "../server/agent/runner";
import { pool } from "../server/db";
import { queueName, startQueue } from "../server/queue";

const boss = await startQueue(true);

await boss.work<{ taskId: string }>(queueName, {
  localConcurrency: 5, pollingIntervalSeconds: 0.5, heartbeatRefreshSeconds: 4,
}, async jobs => {
  for (const job of jobs) {
    try { await runJob(boss, job); }
    catch {
      console.error("Worker job interrupted", { taskId: job.data.taskId, jobId: job.id });
      throw new Error("Worker persistence failure");
    }
  }
});

console.info("Botbot Worker ready");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  void boss.stop({ graceful: true, timeout: 15_000 }).then(() => pool.end()).catch(() => { process.exitCode = 1; });
});
