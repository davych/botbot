import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { BaseEvent } from "@ag-ui/core";
import { taskStates } from "@/shared/contracts/activity";
import type { MessageQuote } from "@/shared/contracts/chat";
import type { CollaborationInput, CollaborationRole } from "@/shared/contracts/collaboration";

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
  id: id(), name: text("name").notNull(), ownerId: text("owner_id").references(() => user.id),
  kind: text("kind", { enum: ["private", "channel"] }).notNull().default("private"),
  channelId: uuid("channel_id").references((): AnyPgColumn => channels.id),
  parentMessageId: uuid("parent_message_id").unique().references((): AnyPgColumn => messages.id),
  botId: uuid("bot_id").references((): AnyPgColumn => bots.id),
  createdBy: text("created_by").references(() => user.id),
  headMessageId: uuid("head_message_id"),
  hasBranches: boolean("has_branches").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: created(),
}, t => [index("thread_owner").on(t.ownerId), index("thread_channel").on(t.channelId, t.createdAt),
  check("thread_reply_scope", sql`${t.parentMessageId} IS NULL OR ${t.kind} = 'channel'`), check("thread_scope",
  sql`(${t.kind} = 'private' AND ${t.ownerId} IS NOT NULL AND ${t.channelId} IS NULL)
    OR (${t.kind} = 'channel' AND ${t.channelId} IS NOT NULL AND ${t.ownerId} IS NULL AND ${t.botId} IS NULL)`)]);

export const messages = pgTable("messages", {
  id: id(), seq: seq(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  authorId: text("author_id").references(() => user.id), authorName: text("author_name").notNull(),
  role: text("role", { enum: ["user", "assistant"] }).notNull(), body: text("body").notNull(),
  quote: jsonb("quote").$type<MessageQuote>(),
  clientId: text("client_id"), createdAt: created(),
  parentId: uuid("parent_id").references((): AnyPgColumn => messages.id),
  authorBotId: uuid("author_bot_id").references((): AnyPgColumn => bots.id),
  replyTaskId: uuid("reply_task_id").unique().references((): AnyPgColumn => tasks.id),
}, t => [
  unique("message_scope").on(t.id, t.threadId),
  unique("message_idempotency").on(t.threadId, t.authorId, t.clientId),
  check("message_author", sql`(${t.role} = 'user' and ${t.authorId} is not null and ${t.authorBotId} is null and ${t.replyTaskId} is null) or (${t.role} = 'assistant' and ${t.authorId} is null)`),
  index("message_order").on(t.threadId, t.seq),
  index("message_parent").on(t.threadId, t.parentId),
]);

export const threadReads = pgTable("thread_reads", {
  actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  throughSeq: bigint("through_seq", { mode: "number" }).notNull(),
}, t => [primaryKey({ columns: [t.actorId, t.threadId] })]);

export const messageFeedback = pgTable("message_feedback", {
  messageId: uuid("message_id").notNull().references(() => messages.id),
  actorId: text("actor_id").notNull().references(() => user.id),
  rating: text("rating", { enum: ["positive", "negative"] }).notNull(), updatedAt: updated(),
}, t => [unique("message_feedback_actor").on(t.messageId, t.actorId)]);

export const collaborations = pgTable("collaborations", {
  id: id(), threadId: uuid("thread_id").notNull().unique().references(() => threads.id),
  sourceId: uuid("source_id").notNull().references(() => messages.id),
  actorId: text("actor_id").notNull().references(() => user.id),
  version: integer("version").notNull().default(1), createdAt: created(),
});

export const collaborationRevisions = pgTable("collaboration_revisions", {
  id: id(), collaborationId: uuid("collaboration_id").notNull().references(() => collaborations.id),
  version: integer("version").notNull(), requestId: uuid("request_id").notNull(),
  requestMessageId: uuid("request_message_id").notNull().references(() => messages.id),
  brief: text("brief").notNull(), assignments: jsonb("assignments").$type<CollaborationInput["assignments"]>().notNull(),
  decision: text("decision", { enum: ["accepted", "needs_changes"] }), createdAt: created(),
}, t => [unique("collaboration_revision").on(t.collaborationId, t.version), unique("collaboration_request").on(t.collaborationId, t.requestId)]);

export const tasks = pgTable("agent_tasks", {
  id: id(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  messageId: uuid("message_id").notNull(),
  retryOf: uuid("retry_of"),
  actorId: text("actor_id").notNull().references(() => user.id),
  botId: uuid("bot_id").references((): AnyPgColumn => bots.id),
  botVersionId: uuid("bot_version_id").references((): AnyPgColumn => botVersions.id),
  modelVersionId: uuid("model_version_id").references((): AnyPgColumn => modelVersions.id),
  providerVersionId: uuid("provider_version_id").references((): AnyPgColumn => providerVersions.id),
  collaborationRevisionId: uuid("collaboration_revision_id").references(() => collaborationRevisions.id),
  collaborationRole: text("collaboration_role").$type<CollaborationRole>(),
  collaborationOrder: integer("collaboration_order"),
  modelName: text("model_name"), providerName: text("provider_name"),
  jobId: uuid("job_id"), runId: uuid("run_id"), fence: integer("fence").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }), detail: text("detail"),
  options: jsonb("options").$type<import("@/shared/contracts/chat").TaskOptions>().notNull().default({}),
  storageVersionId: uuid("storage_version_id").references((): AnyPgColumn => storageVersions.id),
  deliveryStatus: text("delivery_status", { enum: ["uploading", "failed", "ready"] }),
  state: text("state", { enum: taskStates }).notNull().default("queued"),
  createdAt: created(), updatedAt: updated(),
}, t => [
  foreignKey({ columns: [t.messageId, t.threadId], foreignColumns: [messages.id, messages.threadId] }),
  foreignKey({ columns: [t.retryOf, t.threadId], foreignColumns: [t.id, t.threadId] }),
  unique("task_thread_scope").on(t.id, t.threadId),
  uniqueIndex("task_message_target").on(t.messageId, t.botId).where(sql`${t.retryOf} is null and ${t.botId} is not null`),
  uniqueIndex("task_message_default_target").on(t.messageId).where(sql`${t.retryOf} is null and ${t.botId} is null`),
  unique("task_single_retry").on(t.retryOf),
  index("task_message").on(t.messageId),
  index("task_thread").on(t.threadId, t.createdAt),
  index("task_collaboration_revision").on(t.collaborationRevisionId, t.collaborationOrder),
  uniqueIndex("task_one_running").on(t.threadId).where(sql`${t.state} in ('running','waiting_approval','waiting_tool','cancel_requested')`),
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
  kind: text("kind", { enum: ["document", "table", "slide_deck"] }).notNull().default("slide_deck"),
  title: text("title").notNull(), currentId: uuid("current_id"), createdAt: created(),
}, t => [index("artifact_thread").on(t.threadId), unique("artifact_thread_scope").on(t.id, t.threadId),
  check("artifact_kind", sql`${t.kind} in ('document', 'table', 'slide_deck')`)]);

export const artifactVersions = pgTable("artifact_versions", {
  id: id(), artifactId: uuid("artifact_id").notNull().references(() => artifacts.id),
  taskId: uuid("task_id").unique().references(() => tasks.id), version: integer("version").notNull(),
  title: text("title"),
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
  id: id(), threadId: uuid("thread_id").references(() => threads.id),
  draftId: uuid("draft_id"), draftBotId: uuid("draft_bot_id").references(() => bots.id),
  draftOwnerId: text("draft_owner_id").references(() => user.id),
  name: text("name").notNull(), type: text("type").notNull(), size: integer("size").notNull(),
  width: integer("width").notNull(), height: integer("height").notNull(), hash: text("hash").notNull(),
  storageId: uuid("storage_id").notNull().references(() => storageVersions.id), objectKey: text("object_key").notNull(),
  createdAt: created(),
}, t => [index("asset_thread").on(t.threadId), unique("asset_immutable_object").on(t.storageId, t.objectKey),
  unique("asset_scope").on(t.id, t.threadId), index("asset_chat_draft").on(t.draftOwnerId, t.draftId, t.draftBotId),
  check("asset_chat_scope", sql`(${t.threadId} is not null and ${t.draftId} is null and ${t.draftBotId} is null and ${t.draftOwnerId} is null)
    or (${t.threadId} is null and ${t.draftId} is not null and ${t.draftBotId} is not null and ${t.draftOwnerId} is not null)`)]);

export const messageAssets = pgTable("message_asset_refs", {
  messageId: uuid("message_id").notNull(), threadId: uuid("thread_id").notNull(),
  assetId: uuid("asset_id").notNull(), position: integer("position").notNull(),
}, t => [
  unique("message_asset_unique").on(t.messageId, t.assetId),
  foreignKey({ columns: [t.messageId, t.threadId], foreignColumns: [messages.id, messages.threadId] }),
  foreignKey({ columns: [t.assetId, t.threadId], foreignColumns: [assets.id, assets.threadId] }),
]);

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

export const providerConnections = pgTable("provider_connections", {
  id: id(), name: text("name").notNull(),
  kind: text("kind", { enum: ["openai", "deepseek"] }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  currentId: uuid("current_id"), createdAt: created(),
});

export const providerVersions = pgTable("provider_connection_versions", {
  id: id(), providerId: uuid("provider_id").notNull().references(() => providerConnections.id),
  version: integer("version").notNull(), endpoint: text("endpoint").notNull(),
  secretId: uuid("secret_id").notNull().references(() => secretRefs.id),
  timeoutMs: integer("timeout_ms").notNull(), concurrency: integer("concurrency").notNull(),
  createdAt: created(),
}, t => [unique("provider_version_number").on(t.providerId, t.version), unique("provider_version_scope").on(t.providerId, t.id)]);

export type ModelCapabilities = { text: boolean; stream: boolean; tools: boolean; image: boolean; structured: boolean;
  publicReasoningSummary?: boolean; contextWindow: number; outputTokens: number };

export const modelProfiles = pgTable("model_profiles", {
  id: id(), name: text("name").notNull(), enabled: boolean("enabled").notNull().default(true),
  providerId: uuid("provider_id").notNull().references(() => providerConnections.id), currentId: uuid("current_id"),
  createdAt: created(),
});

export const modelVersions = pgTable("model_profile_versions", {
  id: id(), profileId: uuid("profile_id").notNull().references(() => modelProfiles.id),
  version: integer("version").notNull(), modelId: text("model_id").notNull(), capabilities: jsonb("capabilities").$type<ModelCapabilities>().notNull(),
  createdAt: created(),
}, t => [unique("model_version_number").on(t.profileId, t.version), unique("model_version_scope").on(t.profileId, t.id)]);

export const bots = pgTable("bots", {
  id: id(), ownerId: text("owner_id").notNull().references(() => user.id), name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  kind: text("kind", { enum: ["private", "system"] }).notNull().default("private"),
  published: boolean("published").notNull().default(false), enabled: boolean("enabled").notNull().default(true),
  currentId: uuid("current_id"), createdAt: created(),
}, t => [index("bot_owner").on(t.ownerId)]);

export const botVersions = pgTable("bot_versions", {
  id: id(), botId: uuid("bot_id").notNull().references(() => bots.id),
  version: integer("version").notNull(), description: text("description").notNull(),
  soul: text("soul").notNull(), modelId: uuid("model_id").references(() => modelProfiles.id),
  createdAt: created(),
}, t => [unique("bot_version_number").on(t.botId, t.version), unique("bot_version_scope").on(t.botId, t.id)]);

export const skills = pgTable("skills", {
  id: id(), kind: text("kind", { enum: ["custom", "platform"] }).notNull(),
  ownerId: text("owner_id").references(() => user.id),
  published: boolean("published").notNull().default(false), createdAt: created(),
}, t => [index("skill_owner").on(t.ownerId), check("skill_owner_scope",
  sql`(${t.kind} = 'custom' AND ${t.ownerId} IS NOT NULL AND NOT ${t.published}) OR (${t.kind} = 'platform' AND ${t.ownerId} IS NULL)`)]);

export const skillVersions = pgTable("skill_versions", {
  id: id(), skillId: uuid("catalog_id").notNull().references(() => skills.id),
  name: text("name").notNull(), version: integer("version").notNull(),
  description: text("description").notNull(), instructions: text("instructions").notNull(),
  createdAt: created(),
}, t => [unique("skill_catalog_version_number").on(t.skillId, t.version)]);

export const toolDefinitions = pgTable("tool_definitions", {
  id: text("id").primaryKey(), name: text("name").notNull(), description: text("description").notNull(),
  createdAt: created(),
});

export const botSkills = pgTable("bot_skill_bindings", {
  botVersionId: uuid("bot_version_id").notNull().references(() => botVersions.id),
  skillId: uuid("skill_id").notNull().references(() => skillVersions.id),
  trackLatest: boolean("track_latest").notNull().default(false),
}, t => [unique("bot_skill_binding").on(t.botVersionId, t.skillId)]);

export const botTools = pgTable("bot_tool_bindings", {
  botVersionId: uuid("bot_version_id").notNull().references(() => botVersions.id),
  toolId: text("tool_id").notNull().references(() => toolDefinitions.id),
}, t => [unique("bot_tool_binding").on(t.botVersionId, t.toolId)]);

export const usageRecords = pgTable("usage_records", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  modelVersionId: uuid("model_version_id").references(() => modelVersions.id),
  providerVersionId: uuid("provider_version_id").references(() => providerVersions.id),
  step: integer("step").notNull(), inputTokens: integer("input_tokens").notNull(), outputTokens: integer("output_tokens").notNull(),
  inputSource: text("input_source", { enum: ["reported", "estimated", "missing"] }),
  outputSource: text("output_source", { enum: ["reported", "estimated", "missing"] }),
  createdAt: created(),
}, t => [unique("usage_by_step").on(t.taskId, t.step)]);

export const auditEvents = pgTable("audit_events", {
  id: id(), actorId: text("actor_id").references(() => user.id),
  action: text("action").notNull(), subjectId: text("subject_id").notNull(),
  createdAt: created(),
}, t => [index("audit_created").on(t.createdAt)]);

export const agentRuns = pgTable("agent_runs", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  parentId: uuid("parent_id").references((): AnyPgColumn => agentRuns.id),
  fence: integer("fence").notNull(), state: text("state").notNull().default("running"),
  protocol: integer("protocol").notNull().default(1), createdAt: created(), updatedAt: updated(),
}, t => [unique("run_fence").on(t.taskId, t.fence)]);

export const checkpoints = pgTable("task_checkpoints", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  version: integer("version").notNull().default(1), step: integer("step").notNull(),
  messageId: uuid("message_id").notNull(), text: text("text").notNull(), finish: text("finish").notNull(),
  createdAt: created(),
}, t => [unique("checkpoint_step").on(t.taskId, t.step)]);

export const toolCalls = pgTable("tool_calls", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  step: integer("step").notNull(), position: integer("position").notNull(), modelId: text("model_id").notNull(),
  name: text("name").notNull(), args: jsonb("args").$type<unknown>().notNull(),
  state: text("state", { enum: ["pending", "started", "succeeded", "denied", "waiting_approval", "failed"] }).notNull().default("pending"),
  output: jsonb("output").$type<unknown>(), updatedAt: updated(), createdAt: created(),
}, t => [unique("tool_call_step").on(t.taskId, t.step, t.position)]);

export const taskNotes = pgTable("task_notes", {
  callId: uuid("call_id").primaryKey().references(() => toolCalls.id),
  threadId: uuid("thread_id").notNull().references(() => threads.id), note: text("note").notNull(), createdAt: created(),
}, t => [index("thread_task_notes").on(t.threadId, t.createdAt)]);

export const channels = pgTable("channels", {
  id: id(), name: text("name").notNull(), description: text("description").notNull().default(""),
  ownerId: text("owner_id").notNull().references(() => user.id), createdAt: created(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  mainThreadId: uuid("main_thread_id").references((): AnyPgColumn => threads.id),
});

export const channelMembers = pgTable("channel_members", {
  channelId: uuid("channel_id").notNull().references(() => channels.id),
  userId: text("user_id").notNull().references(() => user.id), createdAt: created(),
}, t => [unique("channel_member").on(t.channelId, t.userId), index("channel_membership").on(t.userId, t.channelId)]);

export const channelBots = pgTable("channel_bots", {
  channelId: uuid("channel_id").notNull().references(() => channels.id),
  botId: uuid("bot_id").notNull().references(() => bots.id), createdAt: created(),
}, t => [unique("channel_bot").on(t.channelId, t.botId)]);

export const channelInvitations = pgTable("channel_invitations", {
  id: id(), channelId: uuid("channel_id").notNull().references(() => channels.id),
  inviterId: text("inviter_id").notNull().references(() => user.id), inviteeId: text("invitee_id").notNull().references(() => user.id),
  state: text("state", { enum: ["pending", "accepted", "declined", "revoked"] }).notNull().default("pending"), createdAt: created(),
}, t => [uniqueIndex("pending_invitation").on(t.channelId, t.inviteeId).where(sql`${t.state} = 'pending'`),
  index("invitations_by_invitee").on(t.inviteeId, t.state)]);

export const channelEvents = pgTable("channel_events", {
  seq: seq().primaryKey(), channelId: uuid("channel_id").notNull().references(() => channels.id),
  kind: text("kind", { enum: ["member", "bot", "message", "task", "artifact", "thread"] }).notNull(),
  threadId: uuid("thread_id").references(() => threads.id),
  subjectId: text("subject_id"), state: text("state"), version: integer("version").notNull().default(1), createdAt: created(),
}, t => [index("channel_event_cursor").on(t.channelId, t.seq)]);

export const channelPeers = pgTable("channel_live_peers", {
  id: uuid("id").primaryKey(), channelId: uuid("channel_id").notNull().references(() => channels.id),
  threadId: uuid("thread_id").notNull().references(() => threads.id),
  actorId: text("actor_id").notNull().references(() => user.id),
  sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, t => [index("channel_peer_lease").on(t.channelId, t.expiresAt)]);

export const channelSignals = pgTable("channel_live_signals", {
  seq: seq().primaryKey(), from: uuid("sender").notNull().references(() => channelPeers.id, { onDelete: "cascade" }),
  to: uuid("recipient").notNull().references(() => channelPeers.id, { onDelete: "cascade" }),
  negotiationId: uuid("negotiation_id").notNull(),
  signal: jsonb("signal").$type<import("@/shared/contracts/channel-rtc").RtcSignal>().notNull(),
  createdAt: created(),
}, t => [index("channel_signal_recipient").on(t.to, t.seq)]);

export const mcpConnections = pgTable("mcp_connections", {
  id: id(), name: text("name").notNull(),
  scope: text("scope", { enum: ["private", "channel", "system"] }).notNull(),
  ownerId: text("owner_id").notNull().references(() => user.id),
  channelId: uuid("channel_id").references(() => channels.id),
  currentId: uuid("current_id"), enabled: boolean("enabled").notNull().default(true), createdAt: created(),
}, t => [check("mcp_channel_scope", sql`(${t.scope} = 'channel') = (${t.channelId} IS NOT NULL)`),
  index("mcp_owner_scope").on(t.ownerId, t.scope), index("mcp_channel").on(t.channelId)]);

export const mcpVersions = pgTable("mcp_connection_versions", {
  id: id(), connectionId: uuid("connection_id").notNull().references(() => mcpConnections.id),
  version: integer("version").notNull(), url: text("url").notNull(),
  secretId: uuid("secret_id").references(() => secretRefs.id),
  authKind: text("auth_kind", { enum: ["none", "bearer", "api-key"] }).notNull(),
  tools: jsonb("tools").$type<import("@/shared/contracts/mcp").RemoteTool[]>().notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: created(),
}, t => [unique("mcp_version_number").on(t.connectionId, t.version), unique("mcp_version_scope").on(t.connectionId, t.id)]);

export const botMcp = pgTable("bot_mcp_bindings", {
  botVersionId: uuid("bot_version_id").notNull().references(() => botVersions.id),
  connectionId: uuid("connection_id").notNull().references(() => mcpConnections.id),
}, t => [unique("bot_mcp_unique").on(t.botVersionId, t.connectionId)]);

export const taskMcp = pgTable("task_mcp_pins", {
  taskId: uuid("task_id").notNull().references(() => tasks.id),
  versionId: uuid("version_id").notNull().references(() => mcpVersions.id),
}, t => [unique("task_mcp_unique").on(t.taskId, t.versionId)]);

export const toolApprovals = pgTable("tool_approvals", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  callId: uuid("call_id").notNull().unique().references(() => toolCalls.id),
  state: text("state", { enum: ["pending", "approved", "denied"] }).notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  preview: jsonb("preview").$type<import("@/shared/contracts/mcp").McpApprovalPreview>(),
  createdAt: created(), updatedAt: updated(),
}, t => [index("task_approval_state").on(t.taskId, t.state)]);

export type ThreadSummary = { goals: string[]; constraints: string[]; completed: string[]; pending: string[]; numbers: string[]; artifacts: string[] };

export const threadContexts = pgTable("thread_contexts", {
  id: id(), threadId: uuid("thread_id").notNull().references(() => threads.id),
  version: integer("version").notNull(), throughSeq: bigint("through_seq", { mode: "number" }).notNull(),
  sourceIds: jsonb("source_ids").$type<string[]>().notNull(), summary: jsonb("summary").$type<ThreadSummary>().notNull(),
  createdAt: created(),
}, t => [unique("thread_summary_version").on(t.threadId, t.version), unique("thread_summary_coverage").on(t.threadId, t.throughSeq)]);

export const userBotMemories = pgTable("user_bot_memories", {
  id: id(), userId: text("user_id").notNull().references(() => user.id),
  botId: uuid("bot_id").notNull().references(() => bots.id), text: text("text").notNull(),
  sourceId: uuid("source_id").notNull().references(() => threads.id),
  deleted: boolean("deleted").notNull().default(false), createdAt: created(), updatedAt: updated(),
}, t => [index("memory_private_scope").on(t.userId, t.botId, t.deleted)]);

export const slideDrafts = pgTable("slide_drafts", {
  id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id),
  attempt: integer("attempt").notNull(), status: text("status", { enum: ["candidate", "invalid", "ready"] }).notNull(),
  spec: jsonb("spec").$type<import("@/shared/contracts/slides").SlideSpec>(),
  checks: jsonb("checks").$type<import("@/shared/contracts/slides").SlideCheck[]>().notNull().default([]),
  screenshotHash: text("screenshot_hash"), createdAt: created(),
}, t => [unique("slide_draft_attempt").on(t.taskId, t.attempt), check("slide_repair_limit", sql`${t.attempt} between 0 and 2`)]);
