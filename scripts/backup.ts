import { execFileSync } from "node:child_process";
import { chmod, mkdir, open, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "../src/server/db";
import { artifacts, artifactVersions, assets, storageVersions } from "../src/server/db/schema";
import { openStorage } from "../src/server/storage/config";
import { imageLimit, readObject } from "../src/server/storage/objects";
import { sha256 } from "../src/server/storage/s3";

const entrySchema = z.object({
  storageId: z.uuid(), objectKey: z.string().min(1).max(1200),
  hash: z.string().regex(/^[\da-f]{64}$/), file: z.string().regex(/^\d+\.bin$/),
  type: z.enum(["application/json", "image/png", "image/jpeg", "image/webp"]),
});
const manifestSchema = z.object({ version: z.literal(1), objects: z.array(entrySchema) });
const operation = process.argv[2];
const path = process.argv[3];
if (!path || !["backup", "restore"].includes(operation)) throw new Error("Usage: pnpm data backup|restore <absolute-or-relative-directory>");
const directory = resolve(path);

async function postgres(command: "pg_dump" | "pg_restore") {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL");
  const url = new URL(process.env.DATABASE_URL);
  const path = join(directory, "database.dump");
  const dbName = decodeURIComponent(url.pathname.slice(1));
  const dumping = command === "pg_dump";
  const flags = dumping ? ["-Fc", "--no-owner", "--no-privileges"]
    : ["--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", "--dbname", dbName];
  const env = {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGDATABASE: dbName,
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get("sslmode") ?? "prefer",
  };
  const container = process.env.BOTBOT_PG_TOOLS_CONTAINER;
  if (!container) {
    execFileSync(command, [...flags, ...(dumping ? ["-f", path] : [path])], { env, stdio: "inherit" });
    if (dumping) await chmod(path, 0o600);
    return;
  }
  const file = await open(path, dumping ? "wx" : "r", 0o600);
  try {
    const containerEnv = { ...env, PGHOST: "127.0.0.1", PGPORT: "5432", PGSSLMODE: "disable" };
    execFileSync("docker", ["exec", "-i", ...["PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGSSLMODE"]
      .flatMap(key => ["-e", key]), container, command, ...flags], {
      env: containerEnv,
      stdio: dumping ? ["ignore", file.fd, "inherit"] : [file.fd, "inherit", "inherit"],
    });
  } finally { await file.close(); }
}

async function archive() {
  await mkdir(directory, { recursive: false, mode: 0o700 });
  await postgres("pg_dump");
  const [versions, images] = await Promise.all([
    db.select({ storageId: artifactVersions.storageId, objectKey: artifactVersions.objectKey, hash: artifactVersions.hash }).from(artifactVersions),
    db.select({ storageId: assets.storageId, objectKey: assets.objectKey, hash: assets.hash, type: assets.type }).from(assets),
  ]);
  const rows = [...versions.map(item => ({ ...item, type: "application/json" })), ...images];
  const objects = [];
  for (const [index, item] of rows.entries()) {
    const entry = entrySchema.parse({ ...item, file: index + ".bin" });
    const bytes = await readObject(item, imageLimit);
    await writeFile(join(directory, entry.file), bytes, { mode: 0o600, flag: "wx" });
    objects.push(entry);
  }
  await writeFile(join(directory, "manifest.json"), JSON.stringify({ version: 1, objects }), { mode: 0o600, flag: "wx" });
  console.info("Backup complete", { objects: objects.length, directory });
}

async function restore() {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  const check = await pool.query("select count(*)::int as count from pg_tables where schemaname in ('public', 'drizzle', 'pgboss')");
  if (check.rows[0].count) throw new Error("Restore requires an empty destination database");
  for (const item of manifest.objects) {
    const data = await readFile(join(directory, item.file));
    if (sha256(data) !== item.hash) throw new Error("Backup object hash mismatch");
  }
  await postgres("pg_restore");
  const bucket = process.env.BOTBOT_RESTORE_MINIO_BUCKET;
  if (bucket) {
    if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket)) throw new Error("Invalid restore bucket");
    await db.update(storageVersions).set({ bucket }).where(eq(storageVersions.kind, "minio"));
  }
  for (const item of manifest.objects) {
    const bytes = await readFile(join(directory, item.file));
    const driver = await openStorage(item.storageId);
    try {
      await driver.put(item.objectKey, bytes, item.type);
      await readObject(item, imageLimit);
    } finally { driver.close(); }
  }
  const previewCount = (await db.select({ id: artifacts.id }).from(artifacts)).length;
  console.info("Restore complete", { objects: manifest.objects.length, previews: previewCount });
}

try {
  if (operation === "backup") await archive();
  else await restore();
} finally { await pool.end(); }
