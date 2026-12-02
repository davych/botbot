import { cleanOrphans } from "../src/server/storage/objects";
import { pool } from "../src/server/db";

try {
  console.info(await cleanOrphans());
} finally { await pool.end(); }
