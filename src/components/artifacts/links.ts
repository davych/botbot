import { FileTextIcon, PresentationIcon, Table2Icon } from "lucide-react";
import type { ArtifactKind } from "@/shared/contracts/artifacts";

export const artifactTypes = {
  document: { label: "文档", Icon: FileTextIcon },
  table: { label: "表格", Icon: Table2Icon },
  slide_deck: { label: "演示文稿", Icon: PresentationIcon },
} satisfies Record<ArtifactKind, { label: string; Icon: typeof FileTextIcon }>;

export function artifactApiHref(id: string, version?: string, target?: { botId: string; threadId: string }, download = false) {
  const query = new URLSearchParams(target ? { thread: target.threadId, bot: target.botId } : undefined);
  if (version) query.set("version", version);
  return "/api/artifacts/" + id + (download ? "/download" : "") + (query.size ? "?" + query : "");
}
