import { and, eq, lt, sql } from "drizzle-orm";
import { db, type Transaction } from "../db";
import { artifactVersions, assets, pendingObjects } from "../db/schema";
import { HttpError } from "../dal";
import { openStorage } from "./config";
import { sha256, type StorageDriver } from "./s3";
import { withStorageLock } from "./backup-lock";

export const jsonLimit = 1024 * 1024;
export const imageLimit = 5 * 1024 * 1024;

export class ArtifactStorageError extends Error {
  constructor(cause: unknown) {
    super("文件已生成，保存到存储时失败。", { cause });
  }
}

export async function stageObject(storageId: string, path: string, bytes: Uint8Array, type: string, signal?: AbortSignal) {
  const driver = await openStorage(storageId);
  const hash = sha256(bytes);
  const objectKey = driver.location.prefix + "/" + path + "/" + hash;
  try {
    const holdUntil = new Date(Date.now() + 30 * 60_000);
    const [pending] = await db.insert(pendingObjects).values({ storageId, objectKey, holdUntil }).onConflictDoUpdate({
      target: [pendingObjects.storageId, pendingObjects.objectKey],
      set: { holdUntil }, setWhere: eq(pendingObjects.cleaning, false),
    }).returning({ id: pendingObjects.id });
    if (!pending) throw new HttpError(409, "对象正在清理，请重试。");
    await driver.put(objectKey, bytes, type, signal);
    const [meta, contents] = await Promise.all([driver.head(objectKey, signal), driver.get(objectKey, bytes.length, signal)]);
    if (meta.ContentLength !== bytes.length || sha256(contents) !== hash) throw new Error("Object verification failed");
    return { pendingId: pending.id, storageId, objectKey, hash };
  } finally {
    driver.close();
  }
}

export async function commitObject(tx: Transaction, pendingId: string) {
  const [pending] = await tx.delete(pendingObjects).where(and(eq(pendingObjects.id, pendingId), eq(pendingObjects.cleaning, false)))
    .returning({ id: pendingObjects.id });
  if (!pending) throw new HttpError(409, "对象发布已失效。");
}

export async function readObject(row: { storageId: string; objectKey: string; hash: string }, maxBytes: number, signal?: AbortSignal) {
  const driver = await openStorage(row.storageId);
  try {
    return await checkedObject(driver, row, maxBytes, signal);
  } finally {
    driver.close();
  }
}

export async function checkedObject(driver: StorageDriver, row: { objectKey: string; hash: string }, maxBytes: number, signal?: AbortSignal) {
  const bytes = await driver.get(row.objectKey, maxBytes, signal);
  if (sha256(bytes) !== row.hash) throw new Error("Stored object hash mismatch");
  return bytes;
}

export async function cleanOrphans(limit = 100) {
  const result = await withStorageLock("exclusive", async (_client, signal) => cleanExpiredObjects(limit, signal));
  return result ?? { scanned: 0, cleaned: 0 };
}

async function cleanExpiredObjects(limit: number, signal: AbortSignal) {
  const candidates = await db.transaction(async tx => {
    const due = await tx.select().from(pendingObjects)
      .where(lt(pendingObjects.holdUntil, new Date())).orderBy(pendingObjects.holdUntil).limit(limit).for("update", { skipLocked: true });
    for (const candidate of due) await tx.update(pendingObjects)
      .set({ cleaning: true, holdUntil: sql`now() + interval '10 minutes'` }).where(eq(pendingObjects.id, candidate.id));
    return due;
  });
  let cleaned = 0;
  for (const candidate of candidates) {
    signal.throwIfAborted();
    let driver;
    try {
      const version = await db.query.artifactVersions.findFirst({
        where: and(eq(artifactVersions.storageId, candidate.storageId), eq(artifactVersions.objectKey, candidate.objectKey)),
      });
      const asset = await db.query.assets.findFirst({
        where: and(eq(assets.storageId, candidate.storageId), eq(assets.objectKey, candidate.objectKey)),
      });
      if (!version && !asset) {
        driver = await openStorage(candidate.storageId);
        signal.throwIfAborted();
        await driver.delete(candidate.objectKey, signal);
      }
      await db.delete(pendingObjects).where(eq(pendingObjects.id, candidate.id));
      cleaned++;
    } catch {
      console.warn("Orphan cleanup deferred", candidate.id);
    } finally {
      driver?.close();
    }
  }
  return { scanned: candidates.length, cleaned };
}
