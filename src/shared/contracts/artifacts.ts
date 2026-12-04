import { z } from "zod";
import { expectations, slideSpec } from "./slides";

export function artifactDownloadName(title: string, version: number, extension: string) {
  const suffix = ` - 第 ${version} 版.${extension}`;
  const encoder = new TextEncoder();
  const limit = 255 - encoder.encode(suffix).byteLength;
  let cleaned = title.toWellFormed().replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, "_").trim();
  const trailingExtension = "." + extension.toLowerCase();
  while (cleaned.toLowerCase().endsWith(trailingExtension)) cleaned = cleaned.slice(0, -trailingExtension.length).trimEnd();
  let name = "";
  let bytes = 0;
  for (const character of cleaned) {
    bytes += encoder.encode(character).byteLength;
    if (bytes > limit) break;
    name += character;
  }
  return (name.trimEnd() || "artifact") + suffix;
}

export const artifactKinds = ["document", "table", "slide_deck"] as const;
export type ArtifactKind = typeof artifactKinds[number];
const title = z.string().trim().min(1).max(90);
export const documentSpec = z.object({ schemaVersion: z.literal(1), title, markdown: z.string().trim().min(1).max(32_000) }).strict();
const cell = z.union([z.string().max(500), z.number().finite(), z.null()]);
export const tableSpec = z.object({
  schemaVersion: z.literal(1), title,
  columns: z.array(title).min(1).max(24),
  rows: z.array(z.array(cell).min(1).max(24)).max(250),
}).strict();
const base = { baseVersionId: z.uuid().optional() };
const handoff = z.string().trim().min(1).max(2500).optional().describe("用户要求随文件在聊天中交代的信息。只使用这版交付内容中的事实和数字，没有交接要求时留空。");

export const artifactTools = {
  create_document: { label: "准备文档", description: "根据用户要求交付可预览的 Markdown 文档。使用普通 Markdown，不使用 HTML、外部图片或脚本。", inputSchema: z.object({ ...base, spec: documentSpec, handoff }).strict() },
  create_table: { label: "准备表格", description: "根据用户要求交付真实的行列表格。原样保留数值和行列含义，每行必须与列数一致。", inputSchema: z.object({ ...base, spec: tableSpec, handoff }).strict() },
  create_presentation: { label: "准备演示文稿", description: "制作可预览的演示文稿。按要求保留页数、主题、数字和来源，仅引用本任务提供的素材 ID。requirements 记录用户明确给出的约束。", inputSchema: z.object({ ...base, requirements: expectations.optional(), spec: slideSpec }).strict() },
} as const;
export type ArtifactTool = keyof typeof artifactTools;
export function isArtifactTool(name: string): name is ArtifactTool {
  return Object.hasOwn(artifactTools, name);
}

export type ArtifactContent =
  | { kind: "document"; spec: z.infer<typeof documentSpec> }
  | { kind: "table"; spec: z.infer<typeof tableSpec> }
  | { kind: "slide_deck"; spec: z.infer<typeof slideSpec> };

export type ArtifactSource = { threadId: string; messageId: string; botId?: string | null; botName?: string | null };
export type Publication = { id: string; versionId: string; version: number; title: string; kind?: ArtifactKind; source?: ArtifactSource };
export type ArtifactListing = Publication & { kind: ArtifactKind; updatedAt: string };
export type ArtifactVersionView = ArtifactContent & {
  id: string; threadId: string; title: string; versionId: string; version: number; currentId: string; source?: ArtifactSource;
  versions: { id: string; version: number; createdAt?: string }[];
  download: { extension: string; label: string };
};
export const artifactFormats: Record<ArtifactKind, { extension: string; label: string; mime: string }> = {
  document: { extension: "md", label: "Markdown", mime: "text/markdown; charset=utf-8" },
  table: { extension: "csv", label: "CSV", mime: "text/csv; charset=utf-8" },
  slide_deck: { extension: "pptx", label: "PowerPoint", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
};
