import { z } from "zod";

const url = z.url();
const auth = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("bearer"), token: z.string().min(1).max(2000).regex(/^[\x20-\x7e]+$/) }),
  z.object({ kind: z.literal("api-key"), name: z.string().regex(/^x-[a-z0-9-]{1,58}$/i), token: z.string().min(1).max(2000).regex(/^[\x20-\x7e]+$/) }),
]);
export const mcpScope = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("private") }),
  z.object({ scope: z.literal("channel"), channelId: z.uuid() }),
  z.object({ scope: z.literal("system") }),
]);
export const mcpInput = z.intersection(mcpScope, z.object({
  id: z.uuid().optional(), name: z.string().trim().min(1).max(80), url, auth: auth.optional(),
  enabled: z.boolean().default(true), allowRead: z.boolean().default(false),
}));
export type McpInput = z.infer<typeof mcpInput>;
export type McpAuth = z.infer<typeof auth>;
export const mcpAuth = auth;

export const safeToolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export type RemoteTool = { name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean };
export const remoteToolInput = z.object({ name: safeToolName, input: z.record(z.string(), z.unknown()) });
