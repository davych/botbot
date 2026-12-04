import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { artifactAssets, artifactVersions, artifacts, assets, threads } from "@/server/db/schema";
import { assetContent, preview } from "@/server/services/artifacts";
import { sha256 } from "@/server/storage/s3";

afterAll(() => pool.end());

test.skipIf(process.env.BOTBOT_TEST_RESTORE !== "true")("restored database and private object store open the same historical preview with its image", async () => {
  const [row] = await db.select({
    artifactId: artifacts.id, versionId: artifactVersions.id, ownerId: threads.ownerId,
    assetId: assets.id, hash: assets.hash,
  }).from(artifactAssets)
    .innerJoin(artifactVersions, eq(artifactAssets.versionId, artifactVersions.id))
    .innerJoin(assets, eq(artifactAssets.assetId, assets.id))
    .innerJoin(artifacts, eq(artifactVersions.artifactId, artifacts.id))
    .innerJoin(threads, eq(artifacts.threadId, threads.id))
    .where(and(eq(threads.kind, "private"), isNotNull(threads.ownerId))).limit(1);
  expect(row?.ownerId).toBeTruthy();
  const view = await preview(row.ownerId!, row.artifactId, row.versionId);
  expect(view.kind === "slide_deck" && view.spec.slides.some(slide => slide.image?.assetId === row.assetId)).toBe(true);
  const image = await assetContent(row.ownerId!, row.assetId);
  expect(sha256(image.bytes)).toBe(row.hash);
  expect(view.versionId).toBe(row.versionId);
});
