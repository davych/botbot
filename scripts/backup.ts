import { resolve } from "node:path";
import { pool } from "../src/server/db";
import { archive, restore } from "./lib/data-archive";
import { postgresArchive } from "./lib/postgres-archive";

const [, , operation, path] = process.argv;
if (!path || !["backup", "restore"].includes(operation)) {
  throw new Error("Usage: pnpm data backup|restore <absolute-or-relative-directory>");
}
const directory = resolve(path);

try {
  if (operation === "backup") {
    const result = await archive(directory, (path, snapshot, signal) => postgresArchive("pg_dump", path, { snapshot, signal }));
    console.info("Backup complete", { ...result, directory });
  } else {
    console.info("Restore complete", await restore(directory, path => postgresArchive("pg_restore", path), process.env.BOTBOT_RESTORE_MINIO_BUCKET));
  }
} finally {
  await pool.end();
}
