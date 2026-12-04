import { z } from "zod";
import { soulInput } from "./bot-content";
import { botAvatarIcons } from "./bot-avatar";

const name = z.string().trim().min(1).max(80);
export const providerEndpoints = { openai: "https://api.openai.com/v1", deepseek: "https://api.deepseek.com" } as const;
export const deepSeekModelIds = ["deepseek-flash", "deepseek-v4-pro"] as const;
export type ProviderKind = keyof typeof providerEndpoints;
export type ModelChoice = { id: string; name: string; providerId: string; provider: string };
export type ChatModel = ModelChoice & { image: boolean; modelVersionId: string; providerVersionId: string };
export type UnavailableModel = { id: string; name: string; reason: "model_disabled" | "provider_disabled" | "chat_unsupported" | "unconfigured" };

export const providerInput = z.object({
  id: z.uuid().optional(), name, kind: z.enum(["openai", "deepseek"]),
  apiKey: z.string().min(8).max(500).optional(), endpoint: z.url().optional(), enabled: z.boolean().default(true),
  timeoutMs: z.number().int().min(2000).max(180_000).default(60_000),
  concurrency: z.number().int().min(1).max(20).default(5),
});
export const capabilities = z.object({
  text: z.boolean().default(true), stream: z.boolean().default(true),
  tools: z.boolean().default(false), image: z.boolean().default(false), structured: z.boolean().default(false),
  publicReasoningSummary: z.boolean().optional(),
  contextWindow: z.number().int().min(2048).max(2_000_000).default(32_768),
  outputTokens: z.number().int().min(128).max(32_768).default(4096),
}).refine(input => input.outputTokens < input.contextWindow / 2);
export const modelInput = z.object({
  id: z.uuid().optional(), name, providerId: z.uuid(), modelId: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true), capabilities,
});
export const botInput = z.object({
  id: z.uuid().optional(), versionId: z.uuid().optional(), name,
  description: z.string().trim().max(8000).default(""), soul: soulInput.default(""),
  avatarIcon: z.enum(botAvatarIcons).optional(),
  avatarUrl: z.url({ protocol: /^https$/ }).max(2048).nullable().optional(),
  modelId: z.uuid().nullable().default(null), kind: z.enum(["private", "system"]).default("private"),
  published: z.boolean().default(false), enabled: z.boolean().default(true),
  skills: z.array(z.uuid()).max(10).default([]), skillIds: z.array(z.uuid()).max(10).optional(),
  tools: z.array(z.string().max(60)).max(10).optional(),
  mcpIds: z.array(z.uuid()).max(8).default([]),
});
export const botSkillInput = z.object({
  id: z.uuid().optional(), name, description: z.string().trim().max(200),
  instructions: z.string().trim().min(1).max(8000), published: z.boolean().optional(),
});
export type Skill = {
  id: string; versionId: string; version: number; name: string; description: string;
  instructions: string; kind: "custom" | "platform"; published: boolean;
};
