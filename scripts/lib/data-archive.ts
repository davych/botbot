import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, pool, type Transaction } from "../../src/server/db";
import * as schema from "../../src/server/db/schema";
import { withStorageLock } from "../../src/server/storage/backup-lock";
import { openStorage } from "../../src/server/storage/config";
import { checkedObject, imageLimit, jsonLimit } from "../../src/server/storage/objects";
import { sha256, type StorageDriver } from "../../src/server/storage/s3";

const hash = z.string().regex(/^[\da-f]{64}$/);
const objectSchema = z.object({
  storageId: z.uuid(), objectKey: z.string().min(1).max(1200), hash,
  type: z.enum(["application/json", "image/png", "image/jpeg", "image/webp"]),
});
const entries = z.array(objectSchema.extend({ file: z.string().regex(/^\d+\.bin$/) }));
const manifestSchema = z.discriminatedUnion("version", [
  z.object({ version: z.literal(1), objects: entries }),
  z.object({ version: z.literal(2), dumpHash: hash, objects: entries }),
]);
type StoredObject = z.infer<typeof objectSchema>;
const objectIdentity = (row: StoredObject) => JSON.stringify([row.storageId, row.objectKey]);
const byteLimit = (row: StoredObject) => row.type === "application/json" ? jsonLimit : imageLimit;

async function fileHash(path: string) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("hex");
}

async function referencedObjects(database: typeof db | Transaction) {
  const { artifactVersions, assets } = schema;
  const versions = await database.select({
    storageId: artifactVersions.storageId, objectKey: artifactVersions.objectKey, hash: artifactVersions.hash,
  }).from(artifactVersions);
  const images = await database.select({
    storageId: assets.storageId, objectKey: assets.objectKey, hash: assets.hash, type: assets.type,
  }).from(assets);
  return [...versions.map(row => objectSchema.parse({ ...row, type: "application/json" })), ...images.map(row => objectSchema.parse(row))];
}

function objectIndex(objects: StoredObject[]) {
  const map = new Map<string, string>();
  for (const object of objects) {
    const identity = objectIdentity(object);
    if (map.has(identity)) throw new Error("Duplicate object reference in database or manifest");
    map.set(identity, object.hash + ":" + object.type);
  }
  return map;
}

export async function archive(directory: string, dump: (path: string, snapshot: string, signal: AbortSignal) => Promise<void>) {
  const result = await withStorageLock("shared", async (client, signal) => {
    await mkdir(directory, { recursive: false, mode: 0o700 });
    const dumpPath = join(directory, "database.dump");
    const drivers = new Map<string, StorageDriver>();
    try {
      const objects = await drizzle(client, { schema }).transaction(async tx => {
        await tx.execute(sql`set local idle_in_transaction_session_timeout = 0`);
        const { rows: [{ snapshot }] } = await tx.execute<{ snapshot: string }>(sql`select pg_export_snapshot() as snapshot`);
        await dump(dumpPath, snapshot, signal);
        const objects = await referencedObjects(tx);
        objectIndex(objects);
        for (const id of new Set(objects.map(row => row.storageId))) drivers.set(id, await openStorage(id, tx));
        return objects;
      }, { isolationLevel: "repeatable read", accessMode: "read only" });

      const manifest = [];
      for (const [index, row] of objects.entries()) {
        signal.throwIfAborted();
        const file = index + ".bin";
        const bytes = await checkedObject(drivers.get(row.storageId)!, row, byteLimit(row), signal);
        await writeFile(join(directory, file), bytes, { mode: 0o600, flag: "wx" });
        manifest.push({ ...row, file });
      }
      const dumpHash = await fileHash(dumpPath);
      const ready = join(directory, "manifest.json");
      const partial = ready + ".partial";
      await writeFile(partial, JSON.stringify({ version: 2, dumpHash, objects: manifest }), { mode: 0o600, flag: "wx" });
      signal.throwIfAborted();
      await rename(partial, ready);
      return { objects: manifest.length };
    } finally {
      for (const driver of drivers.values()) driver.close();
    }
  });
  if (!result) throw new Error("Object maintenance is running; retry the backup");
  return result;
}

export async function restore(directory: string, restoreDump: (path: string) => Promise<void>, bucket?: string) {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  const archived = objectIndex(manifest.objects);
  if (new Set(manifest.objects.map(row => row.file)).size !== manifest.objects.length) throw new Error("Duplicate backup payload");
  if (bucket && !/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket)) throw new Error("Invalid restore bucket");
  const dump = join(directory, "database.dump");
  if (manifest.version === 2 && await fileHash(dump) !== manifest.dumpHash) throw new Error("Database dump hash mismatch");
  const { rows: [{ populated }] } = await pool.query<{ populated: boolean }>(
    "select exists (select 1 from pg_tables where schemaname not in ('pg_catalog', 'information_schema') and schemaname not like 'pg_toast%') as populated",
  );
  if (populated) throw new Error("Restore requires an empty destination database");
  for (const item of manifest.objects) {
    const data = await readFile(join(directory, item.file));
    if (data.byteLength > byteLimit(item) || sha256(data) !== item.hash) throw new Error("Backup object hash or size mismatch");
  }
  await restoreDump(dump);
  const restored = objectIndex(await referencedObjects(db));
  if (restored.size !== archived.size || [...restored].some(([key, value]) => archived.get(key) !== value)) {
    throw new Error("Database object references do not match the backup manifest");
  }
  if (bucket) await db.update(schema.storageVersions).set({ bucket }).where(eq(schema.storageVersions.kind, "minio"));
  for (const item of manifest.objects) {
    const bytes = await readFile(join(directory, item.file));
    if (bytes.byteLength > byteLimit(item) || sha256(bytes) !== item.hash) throw new Error("Backup object changed during restore");
    const driver = await openStorage(item.storageId);
    try {
      await driver.put(item.objectKey, bytes, item.type);
      await checkedObject(driver, item, byteLimit(item));
    } finally {
      driver.close();
    }
  }
  const previews = (await db.select({ id: schema.artifacts.id }).from(schema.artifacts)).length;
  return { objects: manifest.objects.length, previews };
}
