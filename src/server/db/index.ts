import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const database = globalThis as typeof globalThis & { botbotPool?: Pool };

export const pool = database.botbotPool ?? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 12,
  connectionTimeoutMillis: 4_000,
  statement_timeout: 15_000,
  idle_in_transaction_session_timeout: 10_000,
});
pool.on("error", () => console.error("PostgreSQL idle connection failed"));
if (process.env.NODE_ENV !== "production") database.botbotPool = pool;
export const db = drizzle(pool, { schema });
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
