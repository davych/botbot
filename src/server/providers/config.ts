import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Transaction } from "../db";
import { auditEvents, modelProfiles, modelVersions, providerConnections, providerVersions } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { readSecret, saveSecret } from "../secrets";
import { modelInput, providerInput } from "@/shared/contracts/config";

export const apiEndpoints = { openai: "https://api.openai.com/v1", deepseek: "https://api.deepseek.com" } as const;

export function validateEndpoint(input: Pick<z.infer<typeof providerInput>, "kind" | "endpoint">) {
  const endpoint = new URL(input.endpoint ?? apiEndpoints[input.kind]);
  const base = endpoint.href.replace(/\/$/, "");
  const compatibleEndpoint = process.env.BOTBOT_OPENAI_COMPATIBLE_ENDPOINT?.replace(/\/$/, "");
  const compatible = input.kind === "openai" && base === compatibleEndpoint;
  const demoEndpoint = process.env.BOTBOT_DEMO === "true" ? process.env.BOTBOT_TEST_PROVIDER_ORIGIN : undefined;
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !["http:", "https:"].includes(endpoint.protocol) ||
      (!compatible && endpoint.origin !== demoEndpoint &&
        (endpoint.origin !== new URL(apiEndpoints[input.kind]).origin ||
          !["/", "/v1", "/v1/"].includes(endpoint.pathname)))) {
    throw new HttpError(400, "请选择官方 API 地址或部署已配置的 OpenAI 兼容地址。");
  }
  return base;
}

export async function putProvider(who: Actor, input: z.infer<typeof providerInput>) {
  requireAdmin(who);
  const endpoint = validateEndpoint(input);
  return db.transaction(async tx => {
    const [before] = input.id
      ? await tx.select().from(providerConnections).where(eq(providerConnections.id, input.id)).for("update") : [];
    if (input.id && (!before || before.kind !== input.kind)) throw new HttpError(400, "找不到此类型的连接。");
    const [row] = before
      ? await tx.update(providerConnections).set({ name: input.name, enabled: input.enabled }).where(eq(providerConnections.id, before.id)).returning()
      : await tx.insert(providerConnections).values({ name: input.name, kind: input.kind, enabled: input.enabled }).returning();
    const prior = await tx.query.providerVersions.findFirst({ where: eq(providerVersions.providerId, row.id), orderBy: desc(providerVersions.version) });
    const secretId = input.apiKey ? await saveSecret(tx, { apiKey: input.apiKey }) : prior?.secretId;
    if (!secretId) throw new HttpError(400, "首次配置需要 API Key。");
    const [config] = await tx.insert(providerVersions).values({
      providerId: row.id, version: (prior?.version ?? 0) + 1, endpoint, secretId,
      timeoutMs: input.timeoutMs, concurrency: input.concurrency,
    }).returning();
    await tx.update(providerConnections).set({ currentId: config.id }).where(eq(providerConnections.id, row.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "provider.saved", subjectId: row.id });
    return { id: row.id, versionId: config.id };
  });
}

export async function providerList(who: Actor) {
  requireAdmin(who);
  return db.select({
    id: providerConnections.id, kind: providerConnections.kind, name: providerConnections.name, enabled: providerConnections.enabled,
    endpoint: providerVersions.endpoint, timeoutMs: providerVersions.timeoutMs, concurrency: providerVersions.concurrency,
    version: providerVersions.version,
  }).from(providerConnections).innerJoin(providerVersions, eq(providerConnections.currentId, providerVersions.id)).orderBy(providerConnections.name);
}

export async function putModel(who: Actor, input: z.infer<typeof modelInput>) {
  requireAdmin(who);
  return db.transaction(async tx => {
    const provider = await tx.query.providerConnections.findFirst({ where: eq(providerConnections.id, input.providerId) });
    if (!provider) throw new HttpError(404, "找不到 Provider。");
    const [before] = input.id ? await tx.select().from(modelProfiles).where(eq(modelProfiles.id, input.id)).for("update") : [];
    if (input.id && (!before || before.providerId !== input.providerId)) throw new HttpError(400, "找不到此 Provider 下的模型配置。");
    const [row] = before
      ? await tx.update(modelProfiles).set({ name: input.name, enabled: input.enabled }).where(eq(modelProfiles.id, before.id)).returning()
      : await tx.insert(modelProfiles).values({ name: input.name, providerId: provider.id, enabled: input.enabled }).returning();
    const prior = await tx.query.modelVersions.findFirst({ where: eq(modelVersions.profileId, row.id), orderBy: desc(modelVersions.version) });
    const [version] = await tx.insert(modelVersions).values({
      profileId: row.id, version: (prior?.version ?? 0) + 1, modelId: input.modelId, capabilities: input.capabilities,
    }).returning();
    await tx.update(modelProfiles).set({ currentId: version.id }).where(eq(modelProfiles.id, row.id));
    await tx.insert(auditEvents).values({ actorId: who.id, action: "model.saved", subjectId: row.id });
    return { id: row.id, versionId: version.id };
  });
}

export function modelList(admin = false) {
  return db.select({
    id: modelProfiles.id, name: modelProfiles.name, providerId: providerConnections.id, provider: providerConnections.name,
    modelId: modelVersions.modelId, enabled: modelProfiles.enabled, capabilities: modelVersions.capabilities,
  }).from(modelProfiles).innerJoin(modelVersions, eq(modelVersions.id, modelProfiles.currentId))
    .innerJoin(providerConnections, eq(providerConnections.id, modelProfiles.providerId))
    .where(admin ? undefined : and(eq(modelProfiles.enabled, true), eq(providerConnections.enabled, true))).orderBy(modelProfiles.name);
}

export async function resolveModel(profileId: string, database: typeof db | Transaction = db) {
  const [result] = await database.select({
    modelVersion: modelVersions, providerVersion: providerVersions, kind: providerConnections.kind,
  }).from(modelProfiles).innerJoin(modelVersions, eq(modelVersions.id, modelProfiles.currentId))
    .innerJoin(providerConnections, eq(providerConnections.id, modelProfiles.providerId))
    .innerJoin(providerVersions, eq(providerVersions.id, providerConnections.currentId))
    .where(and(eq(modelProfiles.id, profileId), eq(modelProfiles.enabled, true), eq(providerConnections.enabled, true)));
  if (!result) throw new HttpError(409, "所选模型已停用。");
  return result;
}

export async function providerSecret(id: string) {
  return z.object({ apiKey: z.string().min(8) }).parse(await readSecret(id)).apiKey;
}
