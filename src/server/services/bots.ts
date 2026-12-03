import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { auditEvents, bots, botMcp, botSkills, botTools, botVersions, modelProfiles, skillVersions, toolDefinitions } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { modelCatalog, resolveModel } from "../providers/config";
import { botInput, botSkillInput } from "@/shared/contracts/config";
import { bindBotConnections, connectionList } from "../mcp/config";

export async function saveBot(who: Actor, input: z.infer<typeof botInput>) {
  if (input.kind === "system") requireAdmin(who);
  if (!input.modelId && process.env.BOTBOT_DEMO !== "true") throw new HttpError(400, "请选择已启用的模型。");
  return db.transaction(async tx => {
    const [prior] = input.id ? await tx.select().from(bots).where(eq(bots.id, input.id)).for("update") : [];
    if (input.id && (!prior || prior.kind !== input.kind || (prior.kind === "private" && prior.ownerId !== who.id))) {
      throw new HttpError(404, "找不到可管理的 Bot。");
    }
    const selected = input.modelId && await resolveModel(input.modelId, tx);
    if (selected && (!selected.modelVersion.capabilities.stream || !selected.modelVersion.capabilities.text ||
      ((input.tools.length || input.mcpIds.length) && !selected.modelVersion.capabilities.tools))) {
      throw new HttpError(409, "该模型缺少 Bot 所需的文本流或工具能力。");
    }
    if (input.modelId && !await tx.query.modelProfiles.findFirst({ where: eq(modelProfiles.id, input.modelId) })) {
      throw new HttpError(404, "找不到模型。");
    }
    const skillIds = [...new Set(input.skills)];
    const toolIds = [...new Set(input.tools)];
    if (skillIds.length && (await tx.select().from(skillVersions).where(inArray(skillVersions.id, skillIds))).length !== skillIds.length) {
      throw new HttpError(404, "找不到 Skill 版本。");
    }
    if (toolIds.length && (await tx.select().from(toolDefinitions).where(inArray(toolDefinitions.id, toolIds))).length !== toolIds.length) {
      throw new HttpError(404, "找不到工具。");
    }
    const props = { name: input.name, enabled: input.enabled, published: input.kind === "system" && input.published };
    const [bot] = prior
      ? await tx.update(bots).set(props).where(eq(bots.id, prior.id)).returning()
      : await tx.insert(bots).values({ ...props, ownerId: who.id, kind: input.kind }).returning();
    const current = await tx.query.botVersions.findFirst({ where: eq(botVersions.botId, bot.id), orderBy: desc(botVersions.version) });
    const [saved] = await tx.insert(botVersions).values({
      botId: bot.id, version: (current?.version ?? 0) + 1, description: input.description, soul: input.soul, modelId: input.modelId,
    }).returning();
    if (skillIds.length) await tx.insert(botSkills).values(skillIds.map(skillId => ({ botVersionId: saved.id, skillId })));
    if (toolIds.length) await tx.insert(botTools).values(toolIds.map(toolId => ({ botVersionId: saved.id, toolId })));
    await bindBotConnections(tx, who, saved.id, input.kind, input.mcpIds);
    await tx.update(bots).set({ currentId: saved.id }).where(eq(bots.id, bot.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "bot.saved", subjectId: bot.id });
    return { id: bot.id, versionId: saved.id };
  });
}

export async function botSettings(who: Actor) {
  const rows = await db.select({
    id: bots.id, name: bots.name, kind: bots.kind, enabled: bots.enabled, published: bots.published,
    current: botVersions,
  }).from(bots).innerJoin(botVersions, eq(botVersions.id, bots.currentId)).where(who.role === "admin"
    ? or(and(eq(bots.ownerId, who.id), eq(bots.kind, "private")), eq(bots.kind, "system"))
    : and(eq(bots.ownerId, who.id), eq(bots.kind, "private"))).orderBy(bots.name);
  const [catalog, skills, tools, mcp] = await Promise.all([modelCatalog(), db.select().from(skillVersions), db.select().from(toolDefinitions), connectionList(who)]);
  const versionIds = rows.map(row => row.current.id);
  const [skillsByVersion, toolsByVersion, mcpByVersion] = versionIds.length ? await Promise.all([
    db.select().from(botSkills).where(inArray(botSkills.botVersionId, versionIds)),
    db.select().from(botTools).where(inArray(botTools.botVersionId, versionIds)),
    db.select().from(botMcp).where(inArray(botMcp.botVersionId, versionIds)),
  ]) : [[], [], []];
  return {
    bots: rows.map(row => ({ ...row, skills: skillsByVersion.filter(s => s.botVersionId === row.current.id).map(s => s.skillId),
      tools: toolsByVersion.filter(t => t.botVersionId === row.current.id).map(t => t.toolId),
      mcpIds: mcpByVersion.filter(m => m.botVersionId === row.current.id).map(m => m.connectionId) })),
    ...catalog, skills, tools, mcp, demo: process.env.BOTBOT_DEMO === "true",
  };
}

export async function systemBots() {
  return db.select({ id: bots.id, name: bots.name, description: botVersions.description })
    .from(bots).innerJoin(botVersions, eq(botVersions.id, bots.currentId))
    .where(and(eq(bots.kind, "system"), eq(bots.published, true), eq(bots.enabled, true))).orderBy(bots.name);
}

export async function botHistory(who: Actor, id: string) {
  const bot = await db.query.bots.findFirst({ where: eq(bots.id, id) });
  if (!bot || (bot.kind === "private" ? bot.ownerId !== who.id : who.role !== "admin")) throw new HttpError(404, "找不到 Bot。");
  return db.select().from(botVersions).where(eq(botVersions.botId, id)).orderBy(desc(botVersions.version)).limit(50);
}

export async function privateBot(database: typeof db | Transaction, actorId: string, id: string) {
  const [result] = await database.select({ bot: bots, version: botVersions }).from(bots)
    .innerJoin(botVersions, eq(botVersions.id, bots.currentId))
    .where(and(eq(bots.id, id), eq(bots.enabled, true), or(
      and(eq(bots.kind, "private"), eq(bots.ownerId, actorId)), and(eq(bots.kind, "system"), eq(bots.published, true)),
    )));
  if (!result) throw new HttpError(404, "找不到可私聊的 Bot。");
  return result;
}

export async function saveSkill(who: Actor, input: z.infer<typeof botSkillInput>) {
  requireAdmin(who);
  return db.transaction(async tx => {
    await tx.execute("select pg_advisory_xact_lock(17400002)");
    const latest = await tx.query.skillVersions.findFirst({ where: eq(skillVersions.name, input.name), orderBy: desc(skillVersions.version) });
    const [result] = await tx.insert(skillVersions).values({ ...input, version: (latest?.version ?? 0) + 1 }).returning();
    return result;
  });
}
