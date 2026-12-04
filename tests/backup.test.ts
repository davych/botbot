import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { Pool } from "pg";
import sharp from "sharp";
import { afterAll, expect, test } from "vitest";
import { archive } from "../scripts/lib/data-archive";
import { postgresArchive } from "../scripts/lib/postgres-archive";
import { db, pool } from "@/server/db";
import { artifactVersions, assets, pendingObjects, threads, user } from "@/server/db/schema";
import { preview, publishSpec, saveAsset } from "@/server/services/artifacts";
import { rotateStorage, saveStorage, storageInput } from "@/server/storage/config";
import { cleanOrphans, stageObject } from "@/server/storage/objects";
import { sha256 } from "@/server/storage/s3";
import { demoSpec } from "@/shared/contracts/slides";

const run = promisify(execFile);
afterAll(() => pool.end());

test.skipIf(process.env.BOTBOT_TEST_BACKUP !== "true")("the dump, manifest and restored MinIO contain the same pre-publication snapshot", async () => {
  const { DATABASE_URL, BOTBOT_BACKUP_TEST_RESTORE_URL, BOTBOT_RESTORE_MINIO_BUCKET } = process.env;
  if (!DATABASE_URL || !BOTBOT_BACKUP_TEST_RESTORE_URL || !BOTBOT_RESTORE_MINIO_BUCKET
      || new URL(DATABASE_URL).pathname === new URL(BOTBOT_BACKUP_TEST_RESTORE_URL).pathname
      || BOTBOT_RESTORE_MINIO_BUCKET === process.env.MINIO_BUCKET) {
    throw new Error("Use an isolated fixture database and distinct empty restore database and MinIO bucket");
  }
  const id = randomUUID();
  const [owner] = await db.insert(user).values({ id, name: "备份验收", email: id + "@example.test", role: "admin" }).returning();
  const [thread] = await db.insert(threads).values({ name: "备份验收", ownerId: owner.id }).returning();
  const config = storageInput.parse({
    name: "备份验收", kind: "minio", endpoint: process.env.MINIO_ENDPOINT, bucket: process.env.MINIO_BUCKET,
    region: process.env.MINIO_REGION ?? "us-east-1", prefix: "snapshot/" + id, defaultWrite: true,
    credentials: { accessKeyId: process.env.MINIO_ROOT_USER, secretAccessKey: process.env.MINIO_ROOT_PASSWORD },
  });
  const storage = await saveStorage(owner, config);
  const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: "seagreen" } }).png().toBuffer();
  const image = (name: string) => saveAsset(owner.id, thread.id, new File([new Uint8Array(bytes)], name, { type: "image/png" }));
  const firstAsset = await image("first.png");
  const spec = (assetId: string) => ({
    ...demoSpec, slides: demoSpec.slides.map((slide, index) => index === 0
      ? { ...slide, image: { assetId, alt: "活动素材" } } : slide),
  });
  const first = await publishSpec({ actorId: owner.id, threadId: thread.id, spec: spec(firstAsset.id) });
  const pending = await stageObject(storage.versionId, "snapshot-orphan", Buffer.from("{}"), "application/json");
  await db.update(pendingObjects).set({ holdUntil: new Date(0) }).where(eq(pendingObjects.id, pending.pendingId));

  const directory = await mkdtemp(join(tmpdir(), "botbot-backup-test-"));
  try {
    const partial = join(directory, "failed");
    await expect(archive(partial, async () => { throw new Error("injected dump failure"); }))
      .rejects.toThrow("injected dump failure");
    await expect(access(join(partial, "manifest.json"))).rejects.toHaveProperty("code", "ENOENT");
    const bundle = join(directory, "bundle");
    let secondAssetId = "";
    let secondVersionId = "";
    const backedUp = await archive(bundle, async (path, snapshot, signal) => {
      await expect(cleanOrphans()).resolves.toEqual({ scanned: 0, cleaned: 0 });
      await expect(rotateStorage(owner, storage.versionId, config.credentials)).rejects.toHaveProperty("status", 409);

      // Commit both a new storage configuration version and a new publication
      // after taking the snapshot, before pg_dump imports it.
      const next = await saveStorage(owner, { ...config, id: storage.id, prefix: config.prefix + "/next" });
      expect(next.versionId).not.toBe(storage.versionId);
      const secondAsset = await image("second.png");
      const second = await publishSpec({ actorId: owner.id, threadId: thread.id, spec: spec(secondAsset.id), baseId: first.versionId });
      secondAssetId = secondAsset.id;
      secondVersionId = second.versionId;
      await postgresArchive("pg_dump", path, { snapshot, signal });
    });
    expect(backedUp.objects).toBe(2);
    const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8"));
    const priorVersion = await db.query.artifactVersions.findFirst({ where: eq(artifactVersions.id, first.versionId) });
    const priorAsset = await db.query.assets.findFirst({ where: eq(assets.id, firstAsset.id) });
    expect(manifest).toMatchObject({ version: 2, dumpHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(manifest.objects).toEqual(expect.arrayContaining([priorVersion, priorAsset].map(item => expect.objectContaining({
      objectKey: item!.objectKey, storageId: storage.versionId, hash: item!.hash,
    }))));
    expect((await preview(owner.id, first.id)).versionId).toBe(secondVersionId);
    expect(await db.query.assets.findFirst({ where: and(eq(assets.id, secondAssetId), eq(assets.threadId, thread.id)) })).toBeDefined();
    await expect(cleanOrphans()).resolves.toEqual({ scanned: 1, cleaned: 1 });

    const restoredEnv = { ...process.env, DATABASE_URL: BOTBOT_BACKUP_TEST_RESTORE_URL };
    await run(process.execPath, ["--import", "tsx", "scripts/backup.ts", "restore", bundle], { env: restoredEnv });
    const target = new Pool({ connectionString: BOTBOT_BACKUP_TEST_RESTORE_URL });
    try {
      const artifact = await target.query("select current_id from artifacts where id = $1", [first.id]);
      expect(artifact.rows).toEqual([{ current_id: first.versionId }]);
      const versions = await target.query("select id from artifact_versions where artifact_id = $1", [first.id]);
      expect(versions.rows).toEqual([{ id: first.versionId }]);
      const images = await target.query("select id from assets where thread_id = $1", [thread.id]);
      expect(images.rows).toEqual([{ id: firstAsset.id }]);
    } finally {
      await target.end();
    }
    const { stdout } = await run(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import { preview, assetContent } from './src/server/services/artifacts.ts';
      import { sha256 } from './src/server/storage/s3.ts';
      import { pool } from './src/server/db/index.ts';
      try {
        const [owner, artifact, version, asset] = process.argv.slice(1);
        const view = await preview(owner, artifact, version);
        const image = await assetContent(owner, asset);
        console.log(JSON.stringify({ version: view.versionId, hash: sha256(image.bytes) }));
      } finally { await pool.end(); }
    `, owner.id, first.id, first.versionId, firstAsset.id], { env: restoredEnv });
    expect(JSON.parse(stdout)).toEqual({ version: first.versionId, hash: sha256(bytes) });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 90_000);
