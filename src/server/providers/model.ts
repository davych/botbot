import { createOpenAI } from "@ai-sdk/openai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { streamText, type LanguageModel } from "ai";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { auditEvents, modelProfiles, modelVersions, providerConnections, providerVersions } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { deepSeekModelIds, type ProviderKind } from "@/shared/contracts/config";
import { providerSecret, resolveModel } from "./config";
import { providerFetch, validateEndpoint } from "./network";

async function instantiate(kind: ProviderKind, config: typeof providerVersions.$inferSelect, modelId: string) {
  const baseURL = validateEndpoint({ kind, endpoint: config.endpoint });
  const apiKey = await providerSecret(config.secretId);
  const options = { apiKey, baseURL, fetch: providerFetch(kind, baseURL) };
  const model: LanguageModel = kind === "openai" ? createOpenAI(options).chat(modelId) : createDeepSeek(options)(modelId);
  // Persisted checkpoints store tool calls and answer text. DeepSeek thinking mode expects prior reasoning with tools.
  const providerOptions = kind === "deepseek" && deepSeekModelIds.some(id => id === modelId)
    ? { deepseek: { thinking: { type: "disabled" } } } : undefined;
  return { model, apiKey, timeoutMs: config.timeoutMs, providerOptions };
}

export async function pinnedModel(modelVersionId: string, providerVersionId: string) {
  const [profile] = await db.select({ version: modelVersions, profile: modelProfiles })
    .from(modelVersions).innerJoin(modelProfiles, eq(modelVersions.profileId, modelProfiles.id))
    .where(eq(modelVersions.id, modelVersionId));
  const [provider] = await db.select({ version: providerVersions, row: providerConnections })
    .from(providerVersions).innerJoin(providerConnections, eq(providerVersions.providerId, providerConnections.id))
    .where(eq(providerVersions.id, providerVersionId));
  if (!profile?.profile.enabled || !provider?.row.enabled || profile.profile.providerId !== provider.row.id) {
    throw new HttpError(409, "此任务的模型或 Provider 已停用。");
  }
  return {
    ...await instantiate(provider.row.kind, provider.version, profile.version.modelId),
    capabilities: profile.version.capabilities,
  };
}

export async function probeModel(who: Actor, profileId: string) {
  requireAdmin(who);
  const { kind, modelVersion, providerVersion } = await resolveModel(profileId);
  let textAndStream = false;
  try {
    const { model, providerOptions } = await instantiate(kind, providerVersion, modelVersion.modelId);
    const result = streamText({ model, providerOptions, prompt: "Reply with exactly OK.", maxRetries: 0, maxOutputTokens: 128, onError: () => {},
      abortSignal: AbortSignal.timeout(providerVersion.timeoutMs) });
    let data = "";
    for await (const fragment of result.textStream) data += fragment;
    textAndStream = (await result.finishReason) === "stop" && data.trim().length > 0;
  } catch {
    // The upstream body can contain user or credential data.
  }
  await db.insert(auditEvents).values({ actorId: who.id, action: textAndStream ? "model.probe_ok" : "model.probe_failed", subjectId: modelVersion.id });
  return { textAndStream };
}
