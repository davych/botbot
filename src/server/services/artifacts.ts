import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { fromMarkdown } from "mdast-util-from-markdown";
import sharp from "sharp";
import { db, type Transaction } from "../db";
import { artifactAssets, artifacts, artifactVersions, assets, messageAssets, storageVersions, tasks, threads } from "../db/schema";
import { HttpError, requireThread } from "../dal";
import { defaultStorage } from "../storage/config";
import { ArtifactStorageError, commitObject, imageLimit, jsonLimit, readObject, stageObject } from "../storage/objects";
import { slideSpec, type SlideSpec } from "@/shared/contracts/slides";
import { artifactFormats, documentSpec, tableSpec, type ArtifactContent, type ArtifactKind, type ArtifactListing, type Publication } from "@/shared/contracts/artifacts";
export type { Publication } from "@/shared/contracts/artifacts";
import { lockThread } from "../agent/state";
import { channelEvent } from "./channel-events";
import { privateBot } from "./bots";
import { lockChatDraft } from "./threads";

import { botObjectDirectory, resolveBotScope, scopeThreads, type BotContentTarget, type BotScope } from "./bot-scope";

// Private legacy files can be attributed through their Bot Chat. Channel files require a recorded publishing Bot.
const versionBot = sql<string | null>`coalesce(${tasks.botId}, case when ${threads.kind} = 'private' then ${threads.botId} end)`;
const originThread = sql<string>`coalesce(${tasks.threadId}, ${artifacts.threadId})`;
const versionTitle = sql<string>`coalesce(${artifactVersions.title},
  case when ${artifacts.currentId} = ${artifactVersions.id} then ${artifacts.title} else '文件' end)`;

function artifactVersionsWithOrigin(database: typeof db | Transaction) {
  return database.select({
    artifact: artifacts, version: artifactVersions, botId: versionBot, threadId: originThread, messageId: tasks.messageId,
  }).from(artifactVersions).innerJoin(artifacts, eq(artifacts.id, artifactVersions.artifactId))
    .innerJoin(threads, eq(threads.id, artifacts.threadId))
    .leftJoin(tasks, eq(artifactVersions.taskId, tasks.id));
}

function versionScope(database: typeof db | Transaction, scope: BotScope) {
  const allowed = scopeThreads(database, scope);
  return and(inArray(artifacts.threadId, allowed), inArray(originThread, allowed),
    scope.botId ? eq(versionBot, scope.botId) : isNull(versionBot));
}

export async function listArtifacts(scope: BotScope, database: typeof db | Transaction = db): Promise<ArtifactListing[]> {
  if (scope.draft) return [];
  const rows = await database.selectDistinctOn([artifacts.id], {
    id: artifacts.id, kind: artifacts.kind, title: versionTitle,
    versionId: artifactVersions.id, version: artifactVersions.version, updatedAt: artifactVersions.createdAt,
    threadId: originThread, messageId: tasks.messageId,
  }).from(artifactVersions).innerJoin(artifacts, eq(artifacts.id, artifactVersions.artifactId))
    .innerJoin(threads, eq(threads.id, artifacts.threadId))
    .leftJoin(tasks, eq(artifactVersions.taskId, tasks.id))
    .where(versionScope(database, scope)).orderBy(artifacts.id, desc(artifactVersions.version));
  return rows.sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .map(({ threadId, messageId, updatedAt, ...item }) => ({
      ...item, updatedAt: updatedAt.toISOString(),
      source: messageId ? { threadId, messageId, botId: scope.botId, botName: scope.bot?.name } : undefined,
    }));
}

export async function botWorkRecord(scope: BotScope, database: typeof db | Transaction = db, before?: Date) {
  if (scope.draft || !scope.botId) return [];
  const role = scope.role === "owner" ? eq(tasks.actorId, scope.channelOwnerId!)
    : scope.role === "member" ? ne(tasks.actorId, scope.channelOwnerId!) : eq(tasks.actorId, scope.actorId);
  return database.select({ title: versionTitle, version: artifactVersions.version, date: artifactVersions.createdAt })
    .from(artifactVersions).innerJoin(artifacts, eq(artifacts.id, artifactVersions.artifactId))
    .innerJoin(threads, eq(threads.id, artifacts.threadId))
    .innerJoin(tasks, eq(artifactVersions.taskId, tasks.id))
    .where(and(versionScope(database, scope), role, eq(tasks.state, "succeeded"), before ? lt(artifactVersions.createdAt, before) : undefined))
    .orderBy(desc(artifactVersions.createdAt)).limit(20);
}

export async function scopedAssets(actorId: string, threadId: string, ids: string[], database: typeof db | Transaction = db,
  inherited?: { parent?: boolean; versionId?: string; scope?: BotScope }) {
  const thread = await requireThread(actorId, threadId, database);
  if (!ids.length) return [];
  const parentId = inherited?.parent && thread.parentMessageId;
  const versionId = inherited?.scope && inherited.versionId &&
    await referenceForThread(database, inherited.scope, inherited.versionId) ? inherited.versionId : undefined;
  const found = await database.select({ asset: assets }).from(assets)
    .innerJoin(storageVersions, eq(storageVersions.id, assets.storageId))
    .where(and(or(eq(assets.threadId, threadId),
      parentId ? inArray(assets.id, database.select({ id: messageAssets.assetId }).from(messageAssets)
        .where(eq(messageAssets.messageId, parentId))) : undefined,
      versionId ? inArray(assets.id, database.select({ id: artifactAssets.assetId }).from(artifactAssets)
        .where(eq(artifactAssets.versionId, versionId))) : undefined),
    inArray(assets.id, ids), eq(storageVersions.readEnabled, true)));
  if (found.length !== ids.length) throw new HttpError(404, "找不到可用于此会话的素材。");
  const byId = new Map(found.map(({ asset }) => [asset.id, asset]));
  return ids.map(id => byId.get(id)!);
}

export async function referenceForThread(database: typeof db | Transaction, scope: BotScope, versionId: string) {
  const [reference] = await artifactVersionsWithOrigin(database)
    .where(and(eq(artifactVersions.id, versionId), versionScope(database, scope)));
  if (!reference?.artifact.currentId) return undefined;
  const [current] = await artifactVersionsWithOrigin(database)
    .where(and(eq(artifactVersions.id, reference.artifact.currentId), versionScope(database, scope)));
  return { id: reference.artifact.id, currentId: current?.version.id };
}

export function assetIds(spec: SlideSpec) {
  return [...new Set(spec.slides.flatMap(slide => slide.image ? [slide.image.assetId] : []))];
}

export function parseArtifact(kind: ArtifactKind, data: unknown): ArtifactContent {
  if (kind === "slide_deck") return { kind, spec: slideSpec.parse(data) };
  if (kind === "table") {
    const spec = tableSpec.parse(data);
    if (spec.rows.some(row => row.length !== spec.columns.length)) throw new HttpError(400, "表格的每行必须与列数一致。");
    return { kind, spec };
  }
  const spec = documentSpec.parse(data);
  // Check the original Markdown as well as rendering it with an inert preview.
  const pending: unknown[] = [...fromMarkdown(spec.markdown).children];
  while (pending.length) {
    const node = pending.pop() as { type: string; url?: string; children?: unknown[] };
    if (["html", "image", "imageReference"].includes(node.type) ||
        (node.url && !/^(https?:\/\/|#[\w-])/i.test(node.url))) {
      throw new HttpError(400, "文档仅支持普通 Markdown 和安全链接，请移除 HTML、外部图片或其他链接。");
    }
    if (node.children) pending.push(...node.children);
  }
  return { kind, spec };
}

type PublishOptions = {
  actorId: string; threadId: string; intentId?: string; taskId?: string;
  baseId?: string; expectedCurrentId?: string; storageId?: string; signal?: AbortSignal;
  guard?: (tx: Transaction) => Promise<void>;
  committed?: (tx: Transaction, result: Publication) => Promise<void>;
};

export function publishSpec(options: PublishOptions & { spec: SlideSpec }) {
  return publishArtifact({ ...options, content: { kind: "slide_deck", spec: options.spec } });
}

export async function publishArtifact(options: PublishOptions & { content: ArtifactContent }): Promise<Publication> {
  const { actorId, threadId, taskId, baseId, signal } = options;
  const expectedCurrentId = options.expectedCurrentId ?? baseId;
  const content = parseArtifact(options.content.kind, options.content.spec);
  const { spec, kind } = content;
  const scope = await publicationScope(db, actorId, threadId, taskId);
  const referenced = await scopedAssets(actorId, threadId, content.kind === "slide_deck" ? assetIds(content.spec) : [],
    db, { parent: true, versionId: baseId, scope });
  const prior = taskId ? await db.query.artifactVersions.findFirst({ where: eq(artifactVersions.taskId, taskId) }) : undefined;
  if (prior) {
    const [owned] = await artifactVersionsWithOrigin(db)
      .where(and(eq(artifactVersions.id, prior.id), versionScope(db, scope)));
    if (!owned) throw new HttpError(404, "找不到产物。");
    return { id: owned.artifact.id, title: prior.title ?? owned.artifact.title, version: prior.version, versionId: prior.id };
  }
  const base = baseId ? await referenceForThread(db, scope, baseId) : undefined;
  if (baseId) {
    if (!base) throw new HttpError(404, "找不到基准版本。");
    if (base.currentId !== expectedCurrentId) throw new HttpError(409, "产物已更新，请重新确认修订版本。");
    const target = await db.query.artifacts.findFirst({ where: eq(artifacts.id, base.id) });
    if (target?.kind !== kind) throw new HttpError(409, "修订版本需要沿用原产物类型。");
  }
  let object;
  try {
    object = await stageObject(options.storageId ?? await defaultStorage(),
      botObjectDirectory(scope) + (kind === "slide_deck" ? "slides" : kind) + "/" + (options.intentId ?? taskId ?? randomUUID()),
      Buffer.from(JSON.stringify(spec)), "application/json", signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (taskId) throw new ArtifactStorageError(error);
    throw error;
  }
  signal?.throwIfAborted();
  return db.transaction(async tx => {
    await lockThread(tx, threadId);
    await options.guard?.(tx);
    const currentScope = await publicationScope(tx, actorId, threadId, taskId);
    const reference = baseId ? await referenceForThread(tx, currentScope, baseId) : undefined;
    if (baseId && (!reference || reference.currentId !== expectedCurrentId)) throw new HttpError(409, "当前版本已更新。");
    const [artifact] = base
      ? await tx.select().from(artifacts).where(eq(artifacts.id, base.id)).for("update")
      : await tx.insert(artifacts).values({ title: spec.title, kind, threadId }).returning();
    if (!artifact || (base && artifact.currentId !== expectedCurrentId)) throw new HttpError(409, "当前版本已更新。");
    const current = artifact.currentId ? await tx.query.artifactVersions.findFirst({
      where: and(eq(artifactVersions.id, artifact.currentId), eq(artifactVersions.artifactId, artifact.id)),
    }) : undefined;
    if (artifact.currentId && !current) throw new Error("Missing current artifact version");
    const [version] = await tx.insert(artifactVersions).values({
      artifactId: artifact.id, version: (current?.version ?? 0) + 1, taskId, title: spec.title,
      storageId: object.storageId, objectKey: object.objectKey, hash: object.hash,
    }).returning();
    if (referenced.length) await tx.insert(artifactAssets).values(referenced.map(asset => ({ versionId: version.id, assetId: asset.id })));
    await tx.update(artifacts).set({ currentId: version.id, title: spec.title }).where(eq(artifacts.id, artifact.id));
    await commitObject(tx, object.pendingId);
    const result = { id: artifact.id, versionId: version.id, version: version.version, title: spec.title };
    await channelEvent(tx, threadId, { kind: "artifact", id: artifact.id, state: "ready" });
    await options.committed?.(tx, result);
    return result;
  });
}

async function publicationScope(database: typeof db | Transaction, actorId: string, threadId: string, taskId?: string) {
  if (taskId) {
    const task = await database.query.tasks.findFirst({
      columns: { botId: true }, where: and(eq(tasks.id, taskId), eq(tasks.threadId, threadId), eq(tasks.actorId, actorId)),
    });
    if (!task) throw new HttpError(404, "找不到生成文件的会话。");
    return resolveBotScope(actorId, threadId, task.botId, database);
  }
  const thread = await requireThread(actorId, threadId, database);
  return resolveBotScope(actorId, threadId, thread.botId, database);
}

export async function preview(actorId: string, id: string, versionId?: string, target?: BotContentTarget) {
  const [original] = await artifactVersionsWithOrigin(db).where(and(eq(artifacts.id, id),
    versionId ? eq(artifactVersions.id, versionId) : eq(artifactVersions.id, artifacts.currentId)));
  if (!original || (target && target.botId !== original.botId)) throw new HttpError(404, "找不到预览版本。");
  const { artifact, version: current, threadId } = original;
  const scope = await resolveBotScope(actorId, target?.threadId ?? threadId, original.botId);
  const versions = await readableVersions(scope, id);
  if (!versions.some(version => version.id === current.id)) throw new HttpError(404, "找不到预览版本。");
  if (current.rendererVersion !== 1 || current.schemaVersion !== 1) throw new HttpError(409, "此版本需要其他渲染器。");
  const refs = await db.select({ id: artifactAssets.assetId }).from(artifactAssets).where(eq(artifactAssets.versionId, current.id));
  const raw = await readObject(current, jsonLimit);
  const content = parseArtifact(artifact.kind, JSON.parse(Buffer.from(raw).toString("utf8")));
  const ids = content.kind === "slide_deck" ? assetIds(content.spec) : [];
  if (ids.sort().join(",") !== refs.map(row => row.id).sort().join(",")) throw new Error("Asset manifest does not match spec");
  await requireArtifactVersion(actorId, id, current.id, target);
  return { ...content, id, threadId, title: content.spec.title,
    currentId: versions[0].id, versionId: current.id, version: current.version, versions, download: artifactFormats[content.kind],
    source: original.messageId ? { messageId: original.messageId, botId: original.botId, botName: scope.bot?.name, threadId } : undefined };
}

async function readableVersions(scope: BotScope, id: string) {
  const rows = await artifactVersionsWithOrigin(db).where(and(eq(artifacts.id, id), versionScope(db, scope)))
    .orderBy(desc(artifactVersions.version));
  return rows.map(({ version }) => ({ id: version.id, version: version.version, createdAt: version.createdAt.toISOString() }));
}

export async function requireArtifactVersion(actorId: string, id: string, versionId: string, target?: BotContentTarget) {
  const [original] = await artifactVersionsWithOrigin(db)
    .where(and(eq(artifacts.id, id), eq(artifactVersions.id, versionId)));
  if (!original || (target && target.botId !== original.botId)) throw new HttpError(404, "找不到预览版本。");
  const scope = await resolveBotScope(actorId, target?.threadId ?? original.threadId, original.botId);
  if (!(await readableVersions(scope, id)).some(version => version.id === versionId)) throw new HttpError(404, "找不到预览版本。");
}

export async function artifactPageTarget(actorId: string, id: string, versionId?: string) {
  const [original] = await artifactVersionsWithOrigin(db).where(and(eq(artifacts.id, id),
    versionId ? eq(artifactVersions.id, versionId) : eq(artifactVersions.id, artifacts.currentId)));
  if (!original) throw new HttpError(404, "找不到预览版本。");
  const thread = await requireThread(actorId, original.threadId);
  await requireArtifactVersion(actorId, id, original.version.id);
  return { thread, botId: original.botId, versionId: original.version.id };
}

export async function revisionBase(scope: BotScope, versionId: string) {
  const version = await referenceForThread(db, scope, versionId);
  if (!version) throw new HttpError(404, "找不到当前会话的基准版本。");
  return preview(scope.actorId, version.id, versionId, scope.botId ? { botId: scope.botId, threadId: scope.threadId } : undefined);
}

export async function assetContent(actorId: string, id: string, signal?: AbortSignal) {
  const asset = await db.query.assets.findFirst({ where: eq(assets.id, id) });
  if (!asset) throw new HttpError(404, "找不到素材。");
  async function checkAccess(row: typeof assets.$inferSelect) {
    if (row.threadId) await requireThread(actorId, row.threadId);
    else if (row.draftOwnerId === actorId && row.draftBotId) await privateBot(db, actorId, row.draftBotId);
    else throw new HttpError(404, "找不到素材。");
  }
  await checkAccess(asset);
  const bytes = await readObject(asset, imageLimit, signal);
  const current = await db.query.assets.findFirst({ where: eq(assets.id, id) });
  if (!current) throw new HttpError(404, "找不到素材。");
  await checkAccess(current);
  return { bytes, type: asset.type };
}

const imageTypes: Readonly<Record<string, string>> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

async function assetScope(database: typeof db | Transaction, actorId: string, threadId: string, draftBotId?: string) {
  if (draftBotId) {
    await privateBot(database, actorId, draftBotId);
    const exists = await database.query.threads.findFirst({ columns: { id: true }, where: eq(threads.id, threadId) });
    if (!exists) return { threadId: null, draftOwnerId: actorId, draftId: threadId, draftBotId };
  }
  const thread = await requireThread(actorId, threadId, database);
  if (draftBotId && (thread.kind !== "private" || thread.botId !== draftBotId)) throw new HttpError(404, "找不到这个 Chat。");
  return { threadId, draftOwnerId: null, draftId: null, draftBotId: null };
}

export async function saveAsset(actorId: string, threadId: string, file: File, signal?: AbortSignal, draftBotId?: string) {
  await assetScope(db, actorId, threadId, draftBotId);
  if (!file.size || file.size > imageLimit) throw new HttpError(413, "图片大小须在 5 MB 以内。");
  const bytes = Buffer.from(await file.arrayBuffer());
  const meta = await sharp(bytes, { limitInputPixels: 16_000_000 }).metadata().catch(() => undefined);
  const type = meta?.format && imageTypes[meta.format];
  if (!meta?.width || !meta.height || !type || (meta.pages ?? 1) !== 1) {
    throw new HttpError(400, "请选择 PNG、JPEG 或 WebP 静态图片。");
  }
  const { width, height } = meta;
  if (width * height > 16_000_000) throw new HttpError(400, "图片尺寸超出限制。");
  await sharp(bytes, { limitInputPixels: 16_000_000 }).stats().catch(() => { throw new HttpError(400, "图片内容损坏。"); });
  const assetId = randomUUID();
  const object = await stageObject(await defaultStorage(), "assets/" + assetId, bytes, type, signal);
  return db.transaction(async tx => {
    if (draftBotId) await lockChatDraft(tx, threadId);
    const scope = await assetScope(tx, actorId, threadId, draftBotId);
    if (scope.threadId) await lockThread(tx, scope.threadId);
    if (scope.threadId) await requireThread(actorId, scope.threadId, tx);
    const [saved] = await tx.insert(assets).values({
      id: assetId, ...scope, name: file.name.slice(0, 150) || "Image", type, width, height, size: bytes.length,
      storageId: object.storageId, objectKey: object.objectKey, hash: object.hash,
    }).returning({ id: assets.id, name: assets.name, type: assets.type, width: assets.width, height: assets.height });
    await commitObject(tx, object.pendingId);
    return saved;
  });
}

async function visibleAssets(database: typeof db | Transaction, actorId: string, threadId: string, draftBotId?: string) {
  const scope = await assetScope(database, actorId, threadId, draftBotId);
  return scope.threadId ? eq(assets.threadId, scope.threadId) : and(eq(assets.draftId, scope.draftId!),
    eq(assets.draftOwnerId, actorId), eq(assets.draftBotId, scope.draftBotId!));
}

export async function listAssets(actorId: string, threadId: string, draftBotId?: string) {
  const visible = await visibleAssets(db, actorId, threadId, draftBotId);
  return db.select(assetInfo).from(assets).innerJoin(storageVersions, eq(storageVersions.id, assets.storageId))
    .where(and(visible, eq(storageVersions.readEnabled, true))).orderBy(desc(assets.createdAt)).limit(30);
}

export const assetInfo = { id: assets.id, name: assets.name, type: assets.type, width: assets.width, height: assets.height };

export async function draftMaterials(actorId: string, threadId: string, ids: string[], reference?: string, draftBotId?: string) {
  return db.transaction(async tx => {
    const visible = await visibleAssets(tx, actorId, threadId, draftBotId);
    const found = ids.length ? await tx.select(assetInfo).from(assets).innerJoin(storageVersions, eq(storageVersions.id, assets.storageId))
      .where(and(visible, inArray(assets.id, ids), eq(storageVersions.readEnabled, true))) : [];
    const [origin] = reference ? await artifactVersionsWithOrigin(tx).where(eq(artifactVersions.id, reference)) : [];
    const scope = origin ? await resolveBotScope(actorId, threadId, origin.botId, tx, Boolean(draftBotId)).catch(error => {
      if (error instanceof HttpError && error.status === 404) return undefined;
      throw error;
    }) : undefined;
    const base = scope && reference ? await referenceForThread(tx, scope, reference) : undefined;
    return { assets: found, referenceAvailable: !reference || Boolean(base?.currentId) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
