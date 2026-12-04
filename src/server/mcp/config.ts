import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db, type Transaction } from "../db";
import { auditEvents, botMcp, mcpConnections, mcpVersions, taskMcp } from "../db/schema";
import { HttpError, requireChannel, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { readSecret, saveSecret } from "../secrets";
import { mcpAuth, mcpPublicResult, round1RecordId, type McpApprovalPreview, type McpAuth, type McpInput, type RemoteTool } from "@/shared/contracts/mcp";
import { discoverTools, invokeTool } from "./transport";
import { mcpUrl } from "./network";
import { requireTaskAccess, type Task } from "../agent/state";

async function requireOwner(who: Actor, scope: McpInput["scope"], channelId?: string, database: typeof db | Transaction = db) {
  if (scope === "system") requireAdmin(who);
  if (scope === "channel") {
    if (!channelId) throw new HttpError(404, "找不到频道。");
    const channel = await requireChannel(who.id, channelId, database);
    if (channel.ownerId !== who.id) throw new HttpError(403, "仅频道创建者可以授权 MCP。");
  }
}

async function authFor(version: typeof mcpVersions.$inferSelect | undefined): Promise<McpAuth> {
  return version?.secretId ? mcpAuth.parse(await readSecret(version.secretId)) : { kind: "none" };
}

export async function saveConnection(who: Actor, input: McpInput, expectedVersion?: string) {
  const channelId = input.scope === "channel" ? input.channelId : undefined;
  await requireOwner(who, input.scope, channelId);
  const before = input.id ? await db.query.mcpConnections.findFirst({ where: eq(mcpConnections.id, input.id) }) : undefined;
  if (input.id && (!before || before.scope !== input.scope || (before.channelId ?? undefined) !== channelId ||
      (input.scope === "private" && before.ownerId !== who.id))) throw new HttpError(404, "找不到可管理的 MCP 连接。");
  const current = before?.currentId ? await db.query.mcpVersions.findFirst({ where: eq(mcpVersions.id, before.currentId) }) : undefined;
  if (expectedVersion && current?.id !== expectedVersion) throw new HttpError(409, "连接已经更新，请重新打开设置。");
  const url = input.enabled || current?.url !== input.url ? mcpUrl(input.url) : new URL(current.url);
  const auth = input.auth ?? await authFor(current);
  if (current && current.url !== url.href && !input.auth && auth.kind !== "none") {
    throw new HttpError(409, "更换 MCP 地址需要重新提供凭据。");
  }
  const tools = input.enabled ? await discoverTools(url.href, auth, input.allowRead).catch(() => {
    throw new HttpError(422, "无法发现 MCP 工具。请检查地址、凭据及服务状态。");
  }) : current?.tools ?? [];
  return db.transaction(async tx => {
    await requireOwner(who, input.scope, channelId, tx);
    const [locked] = before ? await tx.select().from(mcpConnections).where(eq(mcpConnections.id, before.id)).for("update") : [];
    if (before && before.currentId !== locked?.currentId) throw new HttpError(409, "连接已经更新，请重新打开设置。");
    const fields = { name: input.name, enabled: input.enabled };
    const [row] = before
      ? await tx.update(mcpConnections).set(fields).where(eq(mcpConnections.id, before.id)).returning()
      : await tx.insert(mcpConnections).values({ ...fields, scope: input.scope, ownerId: who.id, channelId }).returning();
    if (current && !current.revokedAt && input.enabled && before?.enabled && (!input.auth || auth.kind === "none" && current.authKind === "none")
        && current.url === url.href && JSON.stringify(current.tools) === JSON.stringify(tools)) {
      await tx.insert(auditEvents).values({ actorId: who.id, action: "mcp.saved", subjectId: row.id });
      return { id: row.id, name: row.name, version: current.version, tools: tools.map(tool => ({ name: tool.name, readOnly: tool.readOnly })) };
    }
    const version = await tx.query.mcpVersions.findFirst({ where: eq(mcpVersions.connectionId, row.id), orderBy: desc(mcpVersions.version) });
    const secretId = auth.kind === "none" ? null : input.auth ? await saveSecret(tx, auth) : current?.secretId;
    const [saved] = await tx.insert(mcpVersions).values({
      connectionId: row.id, version: (version?.version ?? 0) + 1, url: url.href, authKind: auth.kind, secretId, tools,
    }).returning();
    if (!input.enabled) await tx.update(mcpVersions).set({ revokedAt: new Date() })
      .where(and(eq(mcpVersions.connectionId, row.id), isNull(mcpVersions.revokedAt)));
    await tx.update(mcpConnections).set({ currentId: saved.id }).where(eq(mcpConnections.id, row.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "mcp.saved", subjectId: row.id });
    return { id: row.id, name: row.name, version: saved.version, tools: tools.map(tool => ({ name: tool.name, readOnly: tool.readOnly })) };
  });
}

export async function manageConnection(who: Actor, id: string, action: "probe" | "disconnect") {
  const row = await db.query.mcpConnections.findFirst({ where: eq(mcpConnections.id, id) });
  if (!row?.currentId || (row.scope === "private" && row.ownerId !== who.id)) throw new HttpError(404, "找不到可管理的 MCP 连接。");
  await requireOwner(who, row.scope, row.channelId ?? undefined);
  const version = await db.query.mcpVersions.findFirst({ where: eq(mcpVersions.id, row.currentId) });
  if (!version) throw new HttpError(404, "找不到可管理的 MCP 连接。");
  if (action === "disconnect" && !row.enabled) return { ok: true };
  const common = { id, name: row.name, url: version.url, enabled: action === "probe",
    allowRead: version.tools.some(tool => tool.readOnly) };
  return saveConnection(who, row.scope === "channel" ? { ...common, scope: "channel", channelId: row.channelId! }
    : { ...common, scope: row.scope }, version.id);
}

export async function connectionList(who: Actor, channelId?: string) {
  if (channelId) await requireOwner(who, "channel", channelId);
  const privateScope = and(eq(mcpConnections.scope, "private"), eq(mcpConnections.ownerId, who.id));
  const rows = await db.select({
    id: mcpConnections.id, name: mcpConnections.name, enabled: mcpConnections.enabled, scope: mcpConnections.scope,
    url: mcpVersions.url, kind: mcpVersions.authKind, version: mcpVersions.version, tools: mcpVersions.tools,
  }).from(mcpConnections).innerJoin(mcpVersions, eq(mcpVersions.id, mcpConnections.currentId)).where(channelId
    ? and(eq(mcpConnections.scope, "channel"), eq(mcpConnections.channelId, channelId))
    : who.role === "admin" ? or(privateScope, eq(mcpConnections.scope, "system")) : privateScope).orderBy(mcpConnections.name);
  return rows.map(row => ({
    ...row, tools: row.tools.map(tool => ({ name: tool.name, description: tool.description, readOnly: tool.readOnly })),
  }));
}

export async function bindBotConnections(tx: Transaction, who: Actor, botId: string, kind: "private" | "system", ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select().from(mcpConnections).where(and(inArray(mcpConnections.id, unique), eq(mcpConnections.enabled, true)));
  if (rows.length !== unique.length || rows.some(row => kind === "private"
    ? row.scope !== "private" || row.ownerId !== who.id
    : row.scope !== "system" || who.role !== "admin")) throw new HttpError(403, "Bot 绑定的 MCP 作用域不匹配。");
  await tx.insert(botMcp).values(unique.map(connectionId => ({ botVersionId: botId, connectionId })));
}

export async function pinConnections(tx: Transaction, task: Task, channelId: string | null) {
  const records = channelId
    ? await tx.select({ id: mcpConnections.currentId, tools: mcpVersions.tools }).from(mcpConnections)
        .innerJoin(mcpVersions, eq(mcpVersions.id, mcpConnections.currentId))
        .where(and(eq(mcpConnections.channelId, channelId), eq(mcpConnections.scope, "channel"), eq(mcpConnections.enabled, true)))
    : task.botVersionId ? await tx.select({ id: mcpConnections.currentId, tools: mcpVersions.tools }).from(botMcp)
        .innerJoin(mcpConnections, eq(mcpConnections.id, botMcp.connectionId))
        .innerJoin(mcpVersions, eq(mcpVersions.id, mcpConnections.currentId))
        .where(and(eq(botMcp.botVersionId, task.botVersionId), eq(mcpConnections.enabled, true),
          or(and(eq(mcpConnections.scope, "private"), eq(mcpConnections.ownerId, task.actorId)), eq(mcpConnections.scope, "system")))) : [];
  const active = records.filter(row => row.id && row.tools.length);
  if (active.length > 8) throw new HttpError(409, "任务使用的 MCP 连接超过上限。");
  if (active.length) await tx.insert(taskMcp).values(active.map(row => ({ taskId: task.id, versionId: row.id! })));
  return active.length;
}

export type ScopedTool = RemoteTool & {
  alias: string; connection: string; version: typeof mcpVersions.$inferSelect;
};

export async function remoteTools(task: Task): Promise<ScopedTool[]> {
  const thread = await requireTaskAccess(task);
  const rows = await db.select({ version: mcpVersions, connection: mcpConnections }).from(taskMcp)
    .innerJoin(mcpVersions, eq(mcpVersions.id, taskMcp.versionId))
    .innerJoin(mcpConnections, eq(mcpConnections.id, mcpVersions.connectionId))
    .where(and(eq(taskMcp.taskId, task.id), eq(mcpConnections.enabled, true), isNull(mcpVersions.revokedAt)));
  return rows.filter(({ connection }) => thread.channelId
    ? connection.scope === "channel" && connection.channelId === thread.channelId
    : connection.scope === "system" || (connection.scope === "private" && connection.ownerId === task.actorId))
    .flatMap(({ connection, version }) => version.tools.map(tool => ({
      ...tool, alias: "mcp_" + createHash("sha256").update(connection.id + ":" + tool.name).digest("hex").slice(0, 16) + "_" + tool.name.slice(0, 35),
      connection: connection.name, version,
    }))).slice(0, 30);
}

export async function callRemote(task: Task, alias: string, input: Record<string, unknown>, signal: AbortSignal) {
  const entry = (await remoteTools(task)).find(tool => tool.alias === alias);
  if (!entry) throw new HttpError(404, "该 MCP 工具授权已撤销。");
  const auth = await authFor(entry.version);
  signal.throwIfAborted();
  return invokeTool(entry.version.url, auth, entry, input, signal);
}

export async function callPreview(tool: ScopedTool, args: unknown): Promise<McpApprovalPreview> {
  const auth = await authFor(tool.version);
  const name = auth.kind === "none" || !tool.connection.includes(auth.token) ? tool.connection : "[名称已隐藏]";
  const connection = { name, version: tool.version.version };
  const operation = tool.name;
  // Discovery describes the input. Only an explicitly trusted operation defines public preview fields.
  if (tool.version.url === process.env.BOTBOT_MCP_ROUND1_PREVIEW_URL && auth.kind === "none") {
    const recordId = round1RecordId.safeParse(args && typeof args === "object" && Object.hasOwn(args, "recordId")
      ? (args as Record<string, unknown>).recordId : undefined);
    if (recordId.success && operation === "mark_round1_checked") {
      return { kind: "round1_mark_checked", operation, connection, target: { recordId: recordId.data }, changes: { marked: true } };
    }
    if (recordId.success && (operation === "lookup_round1_record" || operation === "fail_round1_once")) {
      return { kind: "round1_read", operation, connection, target: { recordId: recordId.data } };
    }
  }
  return { kind: "unavailable", operation, connection };
}

export async function publicRemoteResult(tool: ScopedTool, args: unknown, text: string) {
  if (tool.version.url !== process.env.BOTBOT_MCP_ROUND1_PREVIEW_URL || tool.version.authKind !== "none") return;
  const preview = await callPreview(tool, args);
  if (preview.kind === "unavailable") return;
  try {
    const result = mcpPublicResult.safeParse(JSON.parse(text)).data;
    if (result?.recordId === preview.target.recordId) return result;
  } catch { /* Unrecognized results have no public fields. */ }
}

export async function testConnection(who: Actor, id: string, name: string, input: Record<string, unknown>, signal: AbortSignal) {
  const row = await db.query.mcpConnections.findFirst({ where: eq(mcpConnections.id, id) });
  if (!row?.enabled || !row.currentId || (row.scope === "private" && row.ownerId !== who.id)) throw new HttpError(404, "找不到连接。");
  await requireOwner(who, row.scope, row.channelId ?? undefined);
  const version = await db.query.mcpVersions.findFirst({ where: eq(mcpVersions.id, row.currentId) });
  const tool = version?.tools.find(tool => tool.name === name && tool.readOnly);
  if (!tool || !version) throw new HttpError(403, "只能测试已授权的只读工具。");
  const auth = await authFor(version);
  return { preview: await invokeTool(version.url, auth, tool, input, signal).catch(() => {
    throw new HttpError(422, "MCP 测试失败，请检查工具参数和服务状态。");
  }) };
}
