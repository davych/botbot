import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { BaseEvent } from "@ag-ui/core";

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const id = () => uuid("id").primaryKey().defaultRandom();
const seq = () => bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity();

export const user = pgTable("users", {
  id: text("id").primaryKey(), name: text("name").notNull(), email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false), image: text("image"),
  createdAt: created(), updatedAt: updated(),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  enabled: boolean("enabled").notNull().default(true),
}, t => [check("user_role", sql`${t.role} in ('user', 'admin')`)]);

export const session = pgTable("sessions", {
  id: text("id").primaryKey(), expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(), createdAt: created(), updatedAt: updated(),
  ipAddress: text("ip_address"), userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, t => [index("session_user").on(t.userId)]);

export const account = pgTable("accounts", {
  id: text("id").primaryKey(), accountId: text("account_id").notNull(), providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"), refreshToken: text("refresh_token"), idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"), password: text("password"), createdAt: created(), updatedAt: updated(),
}, t => [index("account_user").on(t.userId)]);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(), identifier: text("identifier").notNull(), value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), createdAt: created(), updatedAt: updated(),
}, t => [index("verification_identifier").on(t.identifier)]);

export const threads = pgTable("threads", {
  id: id(), name: text("name").notNull(), ownerId: text("owner_id").notNull().references(() => user.id),
  createdAt: created(),
}, t => [index("thread_owner").on(t.ownerId)]);

export const messages = pgTable("messages", {
  id: id(), seq: seq(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  authorId: text("author_id").references(() => user.id), authorName: text("author_name").notNull(),
  role: text("role", { enum: ["user", "assistant"] }).notNull(), body: text("body").notNull(),
  clientId: text("client_id"), createdAt: created(),
}, t => [
  unique("message_scope").on(t.id, t.threadId),
  unique("message_idempotency").on(t.threadId, t.authorId, t.clientId),
  check("message_author", sql`(${t.role} = 'user' and ${t.authorId} is not null) or (${t.role} = 'assistant' and ${t.authorId} is null)`),
  index("message_order").on(t.threadId, t.seq),
]);

export const tasks = pgTable("agent_tasks", {
  id: id(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  messageId: uuid("message_id").notNull().unique(),
  actorId: text("actor_id").notNull().references(() => user.id),
  state: text("state", { enum: ["queued", "running", "waiting_approval", "succeeded", "failed", "cancel_requested", "cancelled", "needs_attention"] }).notNull().default("queued"),
  createdAt: created(), updatedAt: updated(),
}, t => [
  foreignKey({ columns: [t.messageId, t.threadId], foreignColumns: [messages.id, messages.threadId] }),
  index("task_thread").on(t.threadId, t.createdAt),
  uniqueIndex("task_one_running").on(t.threadId).where(sql`${t.state} in ('running','waiting_approval','cancel_requested')`),
]);

export const taskEvents = pgTable("task_events", {
  seq: seq().primaryKey(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  version: integer("version").notNull().default(1),
  event: jsonb("event").$type<BaseEvent>().notNull(), createdAt: created(),
}, t => [index("task_event_cursor").on(t.taskId, t.seq)]);

export const secretRefs = pgTable("secret_refs", {
  id: id(), ciphertext: text("ciphertext").notNull(), createdAt: created(),
});

export const storageConfigs = pgTable("storage_configs", {
  id: id(), name: text("name").notNull(), currentId: uuid("current_id"),
  defaultWrite: boolean("default_write").notNull().default(false),
  writeEnabled: boolean("write_enabled").notNull().default(true), createdAt: created(),
}, t => [uniqueIndex("only_one_default_storage").on(t.defaultWrite).where(sql`${t.defaultWrite}`)]);

export const storageVersions = pgTable("storage_config_versions", {
  id: id(), configId: uuid("config_id").notNull().references(() => storageConfigs.id),
  version: integer("version").notNull(), kind: text("kind", { enum: ["minio", "cos", "s3"] }).notNull(),
  endpoint: text("endpoint").notNull(), bucket: text("bucket").notNull(), region: text("region").notNull(),
  forcePathStyle: boolean("force_path_style").notNull(), timeoutMs: integer("timeout_ms").notNull(),
  prefix: text("prefix").notNull(), secretId: uuid("secret_id").notNull().references(() => secretRefs.id),
  readEnabled: boolean("read_enabled").notNull().default(true), createdAt: created(),
}, t => [unique("storage_version_number").on(t.configId, t.version), unique("storage_version_scope").on(t.configId, t.id)]);

export const artifacts = pgTable("artifacts", {
  id: id(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  title: text("title").notNull(), currentId: uuid("current_id"), createdAt: created(),
}, t => [index("artifact_thread").on(t.threadId), unique("artifact_thread_scope").on(t.id, t.threadId)]);

export const artifactVersions = pgTable("artifact_versions", {
  id: id(), artifactId: uuid("artifact_id").notNull().references(() => artifacts.id),
  taskId: uuid("task_id").unique().references(() => tasks.id), version: integer("version").notNull(),
  schemaVersion: integer("schema_version").notNull().default(1), rendererVersion: integer("renderer_version").notNull().default(1),
  templateVersion: integer("template_version").notNull().default(1), hash: text("hash").notNull(),
  storageId: uuid("storage_id").notNull().references(() => storageVersions.id), objectKey: text("object_key").notNull(),
  createdAt: created(),
}, t => [
  unique("artifact_version_number").on(t.artifactId, t.version),
  unique("artifact_version_scope").on(t.artifactId, t.id),
  unique("artifact_immutable_object").on(t.storageId, t.objectKey),
]);

export const assets = pgTable("assets", {
  id: id(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  name: text("name").notNull(), type: text("type").notNull(), size: integer("size").notNull(),
  width: integer("width").notNull(), height: integer("height").notNull(), hash: text("hash").notNull(),
  storageId: uuid("storage_id").notNull().references(() => storageVersions.id), objectKey: text("object_key").notNull(),
  createdAt: created(),
}, t => [index("asset_thread").on(t.threadId), unique("asset_immutable_object").on(t.storageId, t.objectKey)]);

export const artifactAssets = pgTable("artifact_asset_refs", {
  versionId: uuid("version_id").notNull().references(() => artifactVersions.id),
  assetId: uuid("asset_id").notNull().references(() => assets.id),
}, t => [unique("artifact_asset_unique").on(t.versionId, t.assetId)]);

export const pendingObjects = pgTable("pending_objects", {
  id: id(), storageId: uuid("storage_id").notNull().references(() => storageVersions.id),
  objectKey: text("object_key").notNull(), createdAt: created(),
  holdUntil: timestamp("hold_until", { withTimezone: true }).notNull(),
  cleaning: boolean("cleaning").notNull().default(false),
}, t => [unique("pending_object_key").on(t.storageId, t.objectKey), index("pending_expiry").on(t.holdUntil)]);
