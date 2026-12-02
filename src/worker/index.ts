import { runJob } from "../server/agent/runner";
import { reconcile } from "../server/agent/reconcile";
import { pool } from "../server/db";
import { queueName, startQueue, type JobData } from "../server/queue";
import { cleanOrphans } from "../server/storage/objects";

const boss = await startQueue(true);

await boss.work<JobData>(queueName, {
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
let maintenanceRunning = false;
const timer = setInterval(() => {
  if (maintenanceRunning) return;
  maintenanceRunning = true;
  void Promise.all([reconcile(boss), cleanOrphans()])
    .catch(() => console.warn("Worker maintenance deferred"))
    .finally(() => { maintenanceRunning = false; });
}, 45_000);
timer.unref();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  clearInterval(timer);
  void boss.stop({ graceful: true, timeout: 15_000 }).then(() => pool.end()).catch(() => { process.exitCode = 1; });
});
