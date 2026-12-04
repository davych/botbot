import { z } from "zod";
import type { ArtifactListing } from "./artifacts";
import { uuid } from "./chat";

export const botFiles = ["MEMORY.md", "SOUL.md"] as const;
export type BotFile = typeof botFiles[number];
export type BotContent = {
  botName: string;
  context: string;
  role: "private" | "owner" | "member";
  artifacts: ArtifactListing[];
};
export type BotDocument = Pick<BotContent, "botName" | "context" | "role"> & {
  markdown: string;
  editable?: { versionId: string; soul: string };
};

export const soulInput = z.string().max(8000);
export const soulUpdate = z.object({ soul: soulInput, versionId: uuid });
export const appendSoul = "append_bot_soul";
export const maintainMemory = "maintain_bot_memory";

export function botContentTarget(query: URLSearchParams) {
  if (!query.has("thread") && !query.has("bot")) return undefined;
  return { threadId: uuid.parse(query.get("thread")), botId: uuid.parse(query.get("bot")) };
}
