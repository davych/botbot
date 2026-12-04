import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { botSkillInput, Skill } from "@/shared/contracts/config";
import { HttpError, type Actor } from "../dal";
import { db, type Transaction } from "../db";
import { auditEvents, botSkills, bots, skillVersions, skills } from "../db/schema";
import { requireAdmin } from "../storage/config";

const publicSkill = and(eq(skills.kind, "platform"), eq(skills.published, true));
const fields = {
  id: skills.id, kind: skills.kind, published: skills.published, versionId: skillVersions.id,
  version: skillVersions.version, name: skillVersions.name, description: skillVersions.description,
  instructions: skillVersions.instructions,
};

function current(database: typeof db | Transaction, filter: SQL | undefined) {
  return database.selectDistinctOn([skills.id], fields).from(skills)
    .innerJoin(skillVersions, eq(skillVersions.skillId, skills.id)).where(filter)
    .orderBy(skills.id, desc(skillVersions.version));
}

export async function listSkills(who: Actor, platform = false): Promise<Skill[]> {
  if (platform) requireAdmin(who);
  const rows = await current(db, platform ? eq(skills.kind, "platform") : or(eq(skills.ownerId, who.id), publicSkill));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export async function saveSkill(who: Actor, input: z.infer<typeof botSkillInput>, kind: Skill["kind"]) {
  if (kind === "platform") requireAdmin(who);
  const owner = kind === "custom" ? eq(skills.ownerId, who.id) : eq(skills.kind, "platform");
  return db.transaction(async tx => {
    const legacyPublish = kind === "platform" && !input.id && input.published === undefined;
    if (legacyPublish) await tx.execute(sql`select pg_advisory_xact_lock(17400002)`);
    const existing = input.id
      ? await tx.query.skills.findFirst({ where: and(eq(skills.id, input.id), owner) })
      : legacyPublish ? (await tx.select({ id: skills.id }).from(skills)
        .innerJoin(skillVersions, eq(skillVersions.skillId, skills.id))
        .where(and(owner, eq(skillVersions.name, input.name))).orderBy(asc(skills.createdAt)).limit(1))[0] : undefined;
    if (input.id && !existing) throw new HttpError(404, "找不到可管理的 Skill。");
    const [row] = existing
      ? await tx.select().from(skills).where(eq(skills.id, existing.id)).for("update")
      : await tx.insert(skills).values({ kind, ownerId: kind === "custom" ? who.id : null }).returning();
    const published = kind === "platform" && (input.published ?? (legacyPublish || row.published));
    const latest = await tx.query.skillVersions.findFirst({
      where: eq(skillVersions.skillId, row.id), orderBy: desc(skillVersions.version),
    });
    const { name, description, instructions } = input;
    const unchanged = latest?.name === name && latest.description === description && latest.instructions === instructions;
    const pinned = latest && !unchanged && !legacyPublish ? await tx.query.botSkills.findFirst({
      where: and(eq(botSkills.skillId, latest.id), eq(botSkills.trackLatest, false)),
    }) : undefined;
    const [revision] = unchanged ? [latest] : latest && !legacyPublish && !pinned
      ? await tx.update(skillVersions).set({ name, description, instructions }).where(eq(skillVersions.id, latest.id)).returning()
      : await tx.insert(skillVersions).values({
        skillId: row.id, name, description, instructions, version: (latest?.version ?? 0) + 1,
      }).returning();
    await tx.update(skills).set({ published }).where(eq(skills.id, row.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "skill.saved", subjectId: row.id });
    return { ...revision, catalogId: row.id, kind, published };
  });
}

export async function resolveSkillBindings(
  tx: Transaction, who: Actor, kind: "private" | "system", versions: string[], catalog?: string[], previousVersion?: string | null,
) {
  const ids = [...new Set(catalog ?? versions)];
  if (!ids.length) return [];
  const visible = kind === "private" ? or(publicSkill, eq(skills.ownerId, who.id)) : publicSkill;
  const rows = catalog
    ? await current(tx, and(visible, inArray(skills.id, ids)))
    : await tx.select(fields).from(skills).innerJoin(skillVersions, eq(skillVersions.skillId, skills.id))
      .where(and(visible, inArray(skillVersions.id, ids)));
  if (rows.length !== ids.length) throw new HttpError(404, "有 Skill 已下架或没有使用权限。");
  const previous = catalog && previousVersion ? await tx.select({
    skillId: botSkills.skillId, trackLatest: botSkills.trackLatest, catalogId: skillVersions.skillId,
  }).from(botSkills).innerJoin(skillVersions, eq(skillVersions.id, botSkills.skillId))
    .where(and(eq(botSkills.botVersionId, previousVersion), eq(botSkills.trackLatest, false))) : [];
  return rows.flatMap(row => {
    const pinned = previous.filter(binding => binding.catalogId === row.id);
    return pinned.length ? pinned.map(({ skillId, trackLatest }) => ({ skillId, trackLatest }))
      : [{ skillId: row.versionId, trackLatest: Boolean(catalog) }];
  });
}

export function runtimeSkills(versionId: string, botId: string) {
  return db.select({
    id: skillVersions.id, name: skillVersions.name, version: skillVersions.version, text: skillVersions.instructions,
  }).from(botSkills)
    .innerJoin(skills, sql`${skills.id} = (select catalog_id from skill_versions where id = ${botSkills.skillId})`)
    .innerJoin(skillVersions, sql`${skillVersions.id} = case when ${botSkills.trackLatest}
      then (select id from skill_versions where catalog_id = ${skills.id} order by version desc limit 1)
      else ${botSkills.skillId} end`)
    .innerJoin(bots, eq(bots.id, botId))
    .where(and(eq(botSkills.botVersionId, versionId), or(publicSkill,
      and(eq(skills.ownerId, bots.ownerId), eq(bots.kind, "private")))))
    .orderBy(asc(skillVersions.name), asc(skillVersions.version));
}
