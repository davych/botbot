import { FileTextIcon, PresentationIcon, Table2Icon } from "lucide-react";
import type { ArtifactKind } from "@/shared/contracts/artifacts";

export const artifactTypes = {
  document: { label: "文档", Icon: FileTextIcon },
  table: { label: "表格", Icon: Table2Icon },
  slide_deck: { label: "演示文稿", Icon: PresentationIcon },
} satisfies Record<ArtifactKind, { label: string; Icon: typeof FileTextIcon }>;

export function artifactHref(id: string, versionId?: string) {
  return `/artifacts/${id}${versionId ? `?version=${versionId}` : ""}`;
}
