import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/server/db";

try {
  await migrate(db, { migrationsFolder: "drizzle" });
  console.info("Drizzle migrations applied");
} finally {
  await pool.end();
}
