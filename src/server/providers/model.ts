import { createOpenAI } from "@ai-sdk/openai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { streamText, type LanguageModel } from "ai";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { auditEvents, modelProfiles, modelVersions, providerConnections, providerVersions, type ModelCapabilities } from "../db/schema";
import { HttpError, type Actor } from "../dal";
import { requireAdmin } from "../storage/config";
import { deepSeekModelIds, type ProviderKind } from "@/shared/contracts/config";
import { providerSecret, resolveModel } from "./config";
import { providerFetch, validateEndpoint } from "./network";

async function instantiate(kind: ProviderKind, config: typeof providerVersions.$inferSelect, modelId: string, capabilities: ModelCapabilities) {
  const baseURL = validateEndpoint({ kind, endpoint: config.endpoint });
  const publicSummary = kind === "openai" && capabilities.publicReasoningSummary === true;
  if (publicSummary && baseURL !== process.env.BOTBOT_PUBLIC_SUMMARY_ENDPOINT) throw new HttpError(409, "此连接未授权公开推理摘要。");
  const apiKey = await providerSecret(config.secretId);
  const fetchModel = providerFetch(kind, baseURL, publicSummary ? "/responses" : undefined);
  const options = { apiKey, baseURL, fetch: publicSummary ? ((input, init) => {
    if (typeof init?.body !== "string") throw new Error("Responses 请求需要 JSON 正文。");
    const body = JSON.parse(init.body);
    // The SDK otherwise requests encrypted reasoning for stateless Responses calls.
    delete body.include;
    return fetchModel(input, { ...init, body: JSON.stringify(body) });
  }) satisfies typeof fetch : fetchModel };
  const model: LanguageModel = kind === "openai"
    ? publicSummary ? createOpenAI(options).responses(modelId) : createOpenAI(options).chat(modelId)
    : createDeepSeek(options)(modelId);
  // Persisted checkpoints store tool calls and answer text. DeepSeek thinking mode expects prior reasoning with tools.
  const providerOptions: Parameters<typeof streamText>[0]["providerOptions"] = publicSummary
    ? { openai: { store: false, forceReasoning: true, reasoningSummary: "concise", strictJsonSchema: false } }
    : kind === "deepseek" && deepSeekModelIds.some(id => id === modelId)
    ? { deepseek: { thinking: { type: "disabled" } } } : undefined;
  return { model, apiKey, timeoutMs: config.timeoutMs, providerOptions, publicSummary };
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
    ...await instantiate(provider.row.kind, provider.version, profile.version.modelId, profile.version.capabilities),
    capabilities: profile.version.capabilities,
  };
}

export async function probeModel(who: Actor, profileId: string) {
  requireAdmin(who);
  const { kind, modelVersion, providerVersion } = await resolveModel(profileId);
  let textAndStream = false;
  try {
    const { model, providerOptions } = await instantiate(kind, providerVersion, modelVersion.modelId, modelVersion.capabilities);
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
