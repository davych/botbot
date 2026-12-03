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
export type BotDocument = Pick<BotContent, "botName" | "context" | "role"> & { markdown: string };

export function botContentTarget(query: URLSearchParams) {
  if (!query.has("thread") && !query.has("bot")) return undefined;
  return { threadId: uuid.parse(query.get("thread")), botId: uuid.parse(query.get("bot")) };
}
