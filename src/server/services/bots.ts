import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { auditEvents, bots, botMcp, botSkills, botTools, botVersions, modelProfiles, skillVersions, toolDefinitions } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { modelCatalog, resolveModel } from "../providers/config";
import { botInput } from "@/shared/contracts/config";
import { bindBotConnections, connectionList } from "../mcp/config";
import { listSkills, resolveSkillBindings } from "./skills";

export function canManageBot(who: Pick<Actor, "id" | "role">, bot: Pick<typeof bots.$inferSelect, "kind" | "ownerId">) {
  return bot.kind === "private" ? bot.ownerId === who.id : who.role === "admin";
}

export async function lockBot(tx: Transaction, id: string) {
  const [bot] = await tx.select().from(bots).where(eq(bots.id, id)).for("no key update");
  return bot;
}

export async function saveBotSoul(tx: Transaction, who: Pick<Actor, "id" | "role">,
  bot: typeof bots.$inferSelect, current: typeof botVersions.$inferSelect, soul: string, action: string) {
  if (!canManageBot(who, bot)) throw new HttpError(404, "找不到可管理的 Bot。");
  if (current.soul === soul) return { versionId: current.id };
  const [version] = await tx.insert(botVersions).values({
    botId: bot.id, description: current.description, modelId: current.modelId, soul, version: current.version + 1,
  }).returning({ id: botVersions.id });
  const [skills, tools, connections] = await Promise.all([
    tx.select({ skillId: botSkills.skillId, trackLatest: botSkills.trackLatest }).from(botSkills).where(eq(botSkills.botVersionId, current.id)),
    tx.select({ toolId: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, current.id)),
    tx.select({ connectionId: botMcp.connectionId }).from(botMcp).where(eq(botMcp.botVersionId, current.id)),
  ]);
  if (skills.length) await tx.insert(botSkills).values(skills.map(row => ({ ...row, botVersionId: version.id })));
  if (tools.length) await tx.insert(botTools).values(tools.map(row => ({ ...row, botVersionId: version.id })));
  if (connections.length) await tx.insert(botMcp).values(connections.map(row => ({ ...row, botVersionId: version.id })));
  await tx.update(bots).set({ currentId: version.id }).where(eq(bots.id, bot.id));
  await tx.insert(auditEvents).values({ actorId: who.id, action, subjectId: bot.id });
  return { versionId: version.id };
}

export async function saveBot(who: Actor, input: z.infer<typeof botInput>, uploadedAvatar?: string) {
  if (input.kind === "system") requireAdmin(who);
  if (!input.modelId && process.env.BOTBOT_DEMO !== "true") throw new HttpError(400, "请选择已启用的模型。");
  return db.transaction(async tx => {
    const prior = input.id ? await lockBot(tx, input.id) : undefined;
    if (input.id && (!prior || prior.kind !== input.kind || !canManageBot(who, prior))) {
      throw new HttpError(404, "找不到可管理的 Bot。");
    }
    if (prior && input.versionId && prior.currentId !== input.versionId) throw new HttpError(409, "Bot 已更新，请重新打开编辑器后保存。");
    const savedTools = prior?.currentId && input.tools === undefined
      ? await tx.select({ id: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, prior.currentId)) : [];
    const toolIds = [...new Set(input.tools ?? savedTools.map(row => row.id))];
    const selected = input.modelId && await resolveModel(input.modelId, tx);
    if (selected && (!selected.modelVersion.capabilities.stream || !selected.modelVersion.capabilities.text ||
      ((toolIds.length || input.mcpIds.length) && !selected.modelVersion.capabilities.tools))) {
      throw new HttpError(409, "该模型缺少 Bot 所需的文本流或工具能力。");
    }
    if (input.modelId && !await tx.query.modelProfiles.findFirst({ where: eq(modelProfiles.id, input.modelId) })) {
      throw new HttpError(404, "找不到模型。");
    }
    const bindings = await resolveSkillBindings(tx, who, input.kind, input.skills, input.skillIds, prior?.currentId);
    if (toolIds.length && (await tx.select().from(toolDefinitions).where(inArray(toolDefinitions.id, toolIds))).length !== toolIds.length) {
      throw new HttpError(404, "找不到工具。");
    }
    const props = { name: input.name, enabled: input.enabled, published: input.kind === "system" && input.published,
      avatarUrl: uploadedAvatar ?? (input.avatarIcon ? "bot-icon:" + input.avatarIcon : input.avatarUrl) };
    const [bot] = prior
      ? await tx.update(bots).set(props).where(eq(bots.id, prior.id)).returning()
      : await tx.insert(bots).values({ ...props, ownerId: who.id, kind: input.kind }).returning();
    const current = await tx.query.botVersions.findFirst({ where: eq(botVersions.botId, bot.id), orderBy: desc(botVersions.version) });
    if (current && current.description === input.description && current.soul === input.soul && current.modelId === input.modelId) {
      const [priorSkills, priorTools, priorConnections] = await Promise.all([
        tx.select({ skillId: botSkills.skillId, trackLatest: botSkills.trackLatest }).from(botSkills).where(eq(botSkills.botVersionId, current.id)),
        tx.select({ toolId: botTools.toolId }).from(botTools).where(eq(botTools.botVersionId, current.id)),
        tx.select({ connectionId: botMcp.connectionId }).from(botMcp).where(eq(botMcp.botVersionId, current.id)),
      ]);
      const same = (left: string[], right: string[]) => [...new Set(left)].sort().join(",") === [...new Set(right)].sort().join(",");
      const key = (row: typeof bindings[number]) => row.skillId + ":" + row.trackLatest;
      if (same(priorSkills.map(key), bindings.map(key)) && same(priorTools.map(row => row.toolId), toolIds)
          && same(priorConnections.map(row => row.connectionId), input.mcpIds)) {
        await tx.insert(auditEvents).values({ actorId: who.id, action: "bot.saved", subjectId: bot.id });
        return { id: bot.id, versionId: current.id };
      }
    }
    const [saved] = await tx.insert(botVersions).values({
      botId: bot.id, version: (current?.version ?? 0) + 1, description: input.description, soul: input.soul, modelId: input.modelId,
    }).returning();
    if (bindings.length) await tx.insert(botSkills).values(bindings.map(binding => ({ ...binding, botVersionId: saved.id })));
    if (toolIds.length) await tx.insert(botTools).values(toolIds.map(toolId => ({ botVersionId: saved.id, toolId })));
    await bindBotConnections(tx, who, saved.id, input.kind, input.mcpIds);
    await tx.update(bots).set({ currentId: saved.id }).where(eq(bots.id, bot.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "bot.saved", subjectId: bot.id });
    return { id: bot.id, versionId: saved.id };
  });
}

export async function botSettings(who: Actor) {
  const rows = await db.select({
    id: bots.id, name: bots.name, avatarUrl: bots.avatarUrl, kind: bots.kind, enabled: bots.enabled, published: bots.published,
    current: botVersions,
  }).from(bots).innerJoin(botVersions, eq(botVersions.id, bots.currentId)).where(who.role === "admin"
    ? or(and(eq(bots.ownerId, who.id), eq(bots.kind, "private")), eq(bots.kind, "system"))
    : and(eq(bots.ownerId, who.id), eq(bots.kind, "private"))).orderBy(bots.name);
  const [catalog, skills, tools, mcp] = await Promise.all([modelCatalog(), listSkills(who), db.select().from(toolDefinitions), connectionList(who)]);
  const versionIds = rows.map(row => row.current.id);
  const [skillsByVersion, toolsByVersion, mcpByVersion] = versionIds.length ? await Promise.all([
    db.select({ botVersionId: botSkills.botVersionId, skillId: botSkills.skillId, catalogId: skillVersions.skillId })
      .from(botSkills).innerJoin(skillVersions, eq(botSkills.skillId, skillVersions.id)).where(inArray(botSkills.botVersionId, versionIds)),
    db.select().from(botTools).where(inArray(botTools.botVersionId, versionIds)),
    db.select().from(botMcp).where(inArray(botMcp.botVersionId, versionIds)),
  ]) : [[], [], []];
  return {
    bots: rows.map(row => ({ ...row, skills: skillsByVersion.filter(s => s.botVersionId === row.current.id).map(s => s.skillId),
      skillIds: [...new Set(skillsByVersion.filter(s => s.botVersionId === row.current.id).map(s => s.catalogId))],
      tools: toolsByVersion.filter(t => t.botVersionId === row.current.id).map(t => t.toolId),
      mcpIds: mcpByVersion.filter(m => m.botVersionId === row.current.id).map(m => m.connectionId) })),
    ...catalog, skills, tools, mcp, demo: process.env.BOTBOT_DEMO === "true",
  };
}

export async function systemBots() {
  return db.select({ id: bots.id, name: bots.name, avatarUrl: bots.avatarUrl, description: botVersions.description, modelId: botVersions.modelId })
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
