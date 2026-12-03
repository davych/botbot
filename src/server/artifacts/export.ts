import PptxGenJS from "pptxgenjs";
import sharp from "sharp";
import type { ArtifactContent } from "@/shared/contracts/artifacts";
import type { SlideSpec } from "@/shared/contracts/slides";

const palettes = {
  forest: { background: "E7EDE0", text: "202E25", accent: "3B664B" },
  ink: { background: "20322C", text: "F3F6EA", accent: "93CDA3" },
  sand: { background: "F8EDDF", text: "3B2923", accent: "84543D" },
};

export function downloadDisposition(title: string, version: number, extension: string) {
  const suffix = ` - 第 ${version} 版.${extension}`;
  const limit = 255 - Buffer.byteLength(suffix);
  let cleaned = title.toWellFormed().replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, "_").trim();
  const trailingExtension = "." + extension.toLowerCase();
  while (cleaned.toLowerCase().endsWith(trailingExtension)) cleaned = cleaned.slice(0, -trailingExtension.length).trimEnd();
  let name = "";
  let bytes = 0;
  for (const character of cleaned) {
    bytes += Buffer.byteLength(character);
    if (bytes > limit) break;
    name += character;
  }
  const filename = encodeURIComponent((name.trimEnd() || "artifact") + suffix)
    .replace(/['()*]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="artifact - v${version}.${extension}"; filename*=UTF-8''${filename}`;
}

export function csv(spec: Extract<ArtifactContent, { kind: "table" }>["spec"]) {
  function quote(value: string | number | null) {
    const literal = typeof value === "string" && /^[\s\p{Cf}\p{Cc}]*(?:[=+\-@＝＋－＠]|\t|\r|\n)/u.test(value)
      ? "'" + value : String(value ?? "");
    return '"' + literal.replaceAll('"', '""') + '"';
  }
  return "\uFEFF" + [spec.columns, ...spec.rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
}

export async function powerpoint(spec: SlideSpec, image: (id: string) => Promise<{ bytes: Uint8Array }>) {
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  const text = (value: string) => value.toWellFormed().replace(/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\ufffe\uffff]/gu, "");
  deck.title = text(spec.title);
  deck.subject = text(spec.title);
  const colors = palettes[spec.theme];
  const media = new Map<string, { data: string; width: number; height: number }>();
  for (const [index, page] of spec.slides.entries()) {
    const slide = deck.addSlide();
    slide.background = { color: colors.background };
    const common = { fontFace: "Noto Sans CJK SC", color: colors.text, margin: 0, fit: "shrink" as const, valign: "middle" as const };
    const inset = 0.76;
    const width = page.image ? 7.2 : 11.8;
    const subtitle = (input: string, x: number, y: number, w: number, h: number, fontSize = 21) => {
      slide.addText(text(input), { ...common, x, y, w, h, fontSize });
    };
    const bullets = (lines: string[], x: number, w: number) => lines.forEach((line, i) => {
      slide.addText(text(line), { ...common, x, y: 2.8 + i * (3.65 / lines.length), w, h: 3.4 / lines.length,
        fontSize: lines.length > 4 ? 17 : 21, bullet: { indent: 15 } });
    });
    slide.addText(text(page.title), { ...common, x: inset, y: page.layout === "cover" ? 1.75 : 1.04, w: width,
      h: page.layout === "cover" ? 1.85 : 1.35, bold: true, fontSize: page.layout === "cover" ? 42 : 32 });
    switch (page.layout) {
      case "cover": subtitle(page.subtitle, inset, 3.85, width, 1.43, 23); break;
      case "body": bullets(page.bullets, inset, width); break;
      case "columns":
        bullets(page.left, inset, (width - 0.45) / 2);
        bullets(page.right, inset + (width + 0.45) / 2, (width - 0.45) / 2);
        break;
      case "metrics": page.metrics.forEach((metric, i) => {
        const w = width / page.metrics.length, x = inset + w * i;
        slide.addShape(deck.ShapeType.line, { x, y: 3.15, w: w - 0.22, h: 0, line: { color: colors.accent } });
        subtitle(metric.label, x, 3.33, w - 0.18, 0.72, 15);
        slide.addText(text(metric.value), { ...common, x, y: 4.08, w: w - 0.18, h: 1.23, fontSize: 31, color: colors.accent, bold: true });
      }); break;
      case "table":
        slide.addTable([page.headers.map(label => ({ text: text(label), options: { bold: true } })), ...page.rows.map(row => row.map(value => ({ text: text(value) })))],
          { x: inset, y: 2.68, w: width, h: 3.45, autoPage: false, fontFace: common.fontFace,
            fontSize: 12, color: colors.text, border: { color: colors.accent, pt: 0.5 }, margin: 0.06 });
        break;
      case "chart": {
        const max = Math.max(1, ...page.bars.map(bar => bar.value));
        page.bars.forEach((bar, i) => {
          const y = 2.8 + i * (3.55 / page.bars.length);
          subtitle(bar.label, inset, y, width * 0.29, 0.47, 14);
          if (bar.value > 0) slide.addShape(deck.ShapeType.rect, { x: inset + width * 0.3, y: y + 0.08,
            w: width * 0.48 * bar.value / max, h: 0.28, line: { transparency: 100 }, fill: { color: colors.accent } });
          subtitle(String(bar.value), inset + width * 0.8, y, width * 0.2, 0.47, 14);
        });
        break;
      }
    }
    if (page.image) {
      let asset = media.get(page.image.assetId);
      if (!asset) {
        const { bytes } = await image(page.image.assetId);
        const png = await sharp(bytes, { limitInputPixels: 16_000_000 }).resize(1600, 1200, { fit: "inside", withoutEnlargement: true })
          .png().toBuffer({ resolveWithObject: true });
        asset = { data: "image/png;base64," + png.data.toString("base64"), width: png.info.width, height: png.info.height };
        media.set(page.image.assetId, asset);
      }
      const scale = Math.min(4.35 / asset.width, 3.5 / asset.height);
      const w = asset.width * scale, h = asset.height * scale;
      slide.addImage({ data: asset.data, x: 8.25 + (4.35 - w) / 2, y: 2.25 + (3.5 - h) / 2, w, h, altText: text(page.image.alt) });
    }
    if (page.sources?.length) subtitle(page.sources.join("  ·  "), inset, 6.45, 11.65, 0.46, 10);
    slide.addText(String(index + 1).padStart(2, "0") + " / " + String(spec.slides.length).padStart(2, "0"), {
      ...common, fontSize: 11, color: colors.accent, x: 11.26, y: 0.61, w: 1.28, h: 0.2, align: "right",
    });
  }
  const data = await deck.write({ outputType: "nodebuffer", compression: true });
  if (!Buffer.isBuffer(data)) throw new Error("Expected a PowerPoint buffer");
  return new Uint8Array(data);
}
