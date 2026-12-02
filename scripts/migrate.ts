import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/server/db";
import { startQueue } from "../src/server/queue";

try {
  await migrate(db, { migrationsFolder: "drizzle" });
  const boss = await startQueue(false, true);
  await boss.stop();
  console.info("Drizzle and pg-boss migrations applied");
} finally {
  await pool.end();
}
