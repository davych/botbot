import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { pendingObjects, threads, user } from "@/server/db/schema";
import { openStorage, saveStorage, storageInput, storageList } from "@/server/storage/config";
import { cleanOrphans } from "@/server/storage/objects";
import { preview, publishSpec } from "@/server/services/artifacts";
import { demoSpec } from "@/shared/contracts/slides";

afterAll(() => pool.end());

test("COS preset derives the regional host and enforces the app ID bucket suffix", async () => {
  const id = randomUUID();
  const admin = { id, name: "COS fixture", role: "admin" as const };
  await db.insert(user).values({ ...admin, email: id + "@example.test" });
  const input = storageInput.parse({
    name: "COS preset fixture", kind: "cos", bucket: "contract-fixture-1250000000", region: "ap-shanghai",
    credentials: { accessKeyId: "fixture-id", secretAccessKey: "fixture-placeholder" },
  });
  const saved = await saveStorage(admin, input);
  const row = (await storageList(admin)).find(item => item.id === saved.id);
  expect(row).toMatchObject({ endpoint: "https://cos.ap-shanghai.myqcloud.com/", forcePathStyle: false });
  await expect(saveStorage(admin, { ...input, bucket: "missing-app-id" })).rejects.toMatchObject({ status: 400 });
});

test("real MinIO publication rolls back SQL, cleans orphan bytes and fences concurrent revisions", { timeout: 30000 }, async () => {
  const id = randomUUID();
  const admin = { id, name: "Object fixture", role: "admin" as const };
  await db.insert(user).values({ ...admin, email: id + "@example.test" });
  const [thread] = await db.insert(threads).values({ name: "Storage rollback", ownerId: id }).returning();
  const location = await saveStorage(admin, storageInput.parse({
    name: "MinIO rollback fixture", kind: "minio", endpoint: process.env.MINIO_ENDPOINT, bucket: process.env.MINIO_BUCKET,
    region: "us-east-1", prefix: "rollback/" + id,
    credentials: { accessKeyId: process.env.MINIO_ROOT_USER, secretAccessKey: process.env.MINIO_ROOT_PASSWORD },
  }));
  const input = { actorId: id, threadId: thread.id, storageId: location.versionId, spec: demoSpec };
  const start = await publishSpec(input);
  await expect(publishSpec({ ...input, baseId: start.versionId, committed: async () => { throw new Error("Force transaction rollback"); } }))
    .rejects.toThrow("Force transaction rollback");
  const failed = await db.query.pendingObjects.findFirst({ where: eq(pendingObjects.storageId, location.versionId) });
  expect(failed).toBeDefined();
  const driver = await openStorage(location.versionId);
  try {
    expect((await driver.head(failed!.objectKey)).ContentLength).toBeGreaterThan(0);
    await db.update(pendingObjects).set({ holdUntil: new Date(0) }).where(eq(pendingObjects.id, failed!.id));
    expect((await cleanOrphans()).cleaned).toBeGreaterThanOrEqual(1);
    await expect(driver.head(failed!.objectKey)).rejects.toBeDefined();
  } finally { driver.close(); }
  const version = await preview(id, start.id);
  expect(version.currentId).toBe(start.versionId);
  expect(version.versions).toHaveLength(1);
  const result = await Promise.allSettled([
    publishSpec({ ...input, baseId: start.versionId, spec: { ...demoSpec, title: "并发甲" } }),
    publishSpec({ ...input, baseId: start.versionId, spec: { ...demoSpec, title: "并发乙" } }),
  ]);
  expect(result.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
  expect(result.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
  expect((await preview(id, start.id)).versions).toHaveLength(2);
});
