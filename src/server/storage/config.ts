import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { storageConfigs, storageVersions } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { readSecret, saveSecret } from "../secrets";
import { sha256, StorageDriver } from "./s3";
import { storageBackupLock } from "./backup-lock";

const credentialInput = z.object({ accessKeyId: z.string().min(3).max(300), secretAccessKey: z.string().min(8).max(500) });
export const storageInput = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80), kind: z.enum(["minio", "cos", "s3"]),
  endpoint: z.url().optional(), bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,62}$/),
  region: z.string().regex(/^[a-z0-9-]{2,50}$/), prefix: z.string().regex(/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/).max(100).default("botbot"),
  forcePathStyle: z.boolean().optional(), timeoutMs: z.number().int().min(1000).max(30000).default(8000),
  credentials: credentialInput.optional(), defaultWrite: z.boolean().default(false),
});

export function requireAdmin(who: Actor) {
  if (who.role !== "admin") throw new HttpError(403, "需要平台管理员权限。");
}

export async function saveStorage(who: Actor, input: z.infer<typeof storageInput>) {
  requireAdmin(who);
  const endpoint = new URL(input.endpoint ?? (input.kind === "cos" ? "https://cos." + input.region + ".myqcloud.com" : "invalid:"));
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/"
      || !["http:", "https:"].includes(endpoint.protocol)
      || (endpoint.protocol === "http:" && process.env.BOTBOT_ALLOW_INSECURE_STORAGE !== "true")) {
    throw new HttpError(400, "请输入受信任的 HTTPS 存储 API 地址。");
  }
  if (input.kind === "cos" && !/-\d+$/.test(input.bucket)) throw new HttpError(400, "COS 桶名需要包含 APPID。");
  return db.transaction(async tx => {
    await tx.execute("select pg_advisory_xact_lock(17400001)");
    const existing = input.id ? await tx.query.storageConfigs.findFirst({ where: eq(storageConfigs.id, input.id) }) : undefined;
    if (input.id && !existing) throw new HttpError(404, "找不到存储配置。");
    const [config] = existing
      ? await tx.update(storageConfigs).set({ name: input.name }).where(eq(storageConfigs.id, existing.id)).returning()
      : await tx.insert(storageConfigs).values({ name: input.name }).returning();
    const prior = await tx.query.storageVersions.findFirst({
      where: eq(storageVersions.configId, config.id), orderBy: desc(storageVersions.version),
    });
    const secretId = input.credentials ? await saveSecret(tx, input.credentials) : prior?.secretId;
    if (!secretId) throw new HttpError(400, "首次创建时填写访问凭据。");
    const [location] = await tx.insert(storageVersions).values({
      configId: config.id, version: (prior?.version ?? 0) + 1, kind: input.kind, secretId,
      endpoint: endpoint.href, bucket: input.bucket, region: input.region, timeoutMs: input.timeoutMs,
      prefix: input.prefix, forcePathStyle: input.forcePathStyle ?? input.kind === "minio",
    }).returning();
    if (input.defaultWrite) await tx.update(storageConfigs).set({ defaultWrite: false }).where(eq(storageConfigs.defaultWrite, true));
    await tx.update(storageConfigs).set({ currentId: location.id, defaultWrite: input.defaultWrite || config.defaultWrite })
      .where(eq(storageConfigs.id, config.id));
    return { id: config.id, versionId: location.id };
  });
}

export async function storageList(who: Actor) {
  requireAdmin(who);
  return db.select({
    id: storageConfigs.id, name: storageConfigs.name, defaultWrite: storageConfigs.defaultWrite, writeEnabled: storageConfigs.writeEnabled,
    versionId: storageVersions.id, kind: storageVersions.kind, bucket: storageVersions.bucket,
    endpoint: storageVersions.endpoint, region: storageVersions.region, prefix: storageVersions.prefix,
    forcePathStyle: storageVersions.forcePathStyle, timeoutMs: storageVersions.timeoutMs,
  }).from(storageConfigs).innerJoin(storageVersions, eq(storageConfigs.currentId, storageVersions.id)).orderBy(storageConfigs.name);
}

export async function rotateStorage(who: Actor, versionId: string, input: unknown) {
  requireAdmin(who);
  const credentials = credentialInput.parse(input);
  await db.transaction(async tx => {
    const { rows } = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${storageBackupLock}::bigint) as locked`,
    );
    if (!rows[0].locked) throw new HttpError(409, "对象备份或清理正在运行，请稍后轮换凭据。");
    const secretId = await saveSecret(tx, credentials);
    const [location] = await tx.update(storageVersions).set({ secretId }).where(eq(storageVersions.id, versionId)).returning();
    if (!location) throw new HttpError(404, "找不到存储版本。");
  });
}

export async function defaultStorage() {
  const config = await db.query.storageConfigs.findFirst({
    where: and(eq(storageConfigs.defaultWrite, true), eq(storageConfigs.writeEnabled, true)),
  });
  if (!config?.currentId) throw new HttpError(409, "请先配置默认对象存储。");
  return config.currentId;
}

export async function storageState(who: Actor, id: string, writeEnabled: boolean) {
  requireAdmin(who);
  await db.transaction(async tx => {
    await tx.execute("select pg_advisory_xact_lock(17400001)");
    const [saved] = await tx.update(storageConfigs).set({ writeEnabled, defaultWrite: writeEnabled ? undefined : false })
      .where(eq(storageConfigs.id, id)).returning({ id: storageConfigs.id });
    if (!saved) throw new HttpError(404, "找不到存储配置。");
  });
}

export async function openStorage(versionId: string, database: typeof db | Transaction = db) {
  const location = await database.query.storageVersions.findFirst({ where: eq(storageVersions.id, versionId) });
  if (!location || !location.readEnabled) throw new HttpError(409, "存储版本不可读。");
  return new StorageDriver(location, credentialInput.parse(await readSecret(location.secretId, database)));
}

export async function testStorage(who: Actor, versionId: string) {
  requireAdmin(who);
  const driver = await openStorage(versionId);
  const key = driver.location.prefix + "/_checks/" + randomUUID();
  const data = Buffer.from("botbot-storage-probe");
  const result = { put: false, get: false, head: false, hash: false, delete: false };
  try {
    await driver.put(key, data, "application/octet-stream");
    result.put = true;
    result.head = (await driver.head(key)).ContentLength === data.length;
    const read = await driver.get(key, data.length);
    result.get = true;
    result.hash = sha256(data) === sha256(read);
  } catch {
    // Return the completed steps without exposing service error payloads.
  } finally {
    try {
      if (result.put) {
        result.delete = await driver.delete(key).then(() => true, () => false);
      }
    } finally {
      driver.close();
    }
  }
  return result;
}
