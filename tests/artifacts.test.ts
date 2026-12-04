import { expect, test } from "vitest";
import { csv, downloadDisposition } from "@/server/artifacts/export";
import { parseArtifact } from "@/server/services/artifacts";

test("Markdown accepts text and safe links, and rejects executable markup and remote images", () => {
  const doc = (markdown: string) => parseArtifact("document", { schemaVersion: 1, title: "活动通知", markdown });
  expect(doc("## 集合\n\n见 [日程](https://example.test)。")).toMatchObject({ kind: "document" });
  for (const input of ["<script>alert(1)</script>", "![远程图](https://example.test/image.png)", "[链接](javascript:alert())",
    "[链接][id]\n\n[id]: data:text/html,test"]) expect(() => doc(input)).toThrow();
  expect(doc("示例：\`<span>\`")).toMatchObject({ kind: "document" });
});

test("CSV uses UTF-8 BOM, CRLF, escaped fields and inert spreadsheet cells", () => {
  const spec = { schemaVersion: 1 as const, title: "预算", columns: ["项目", "=备注"], rows: [
    ['带引号"的,项目', '  +SUM(A1)'], ["第二行\n内换行", -25], ["\u200b@CMD", null],
  ] };
  expect(csv(spec)).toBe('\uFEFF"项目","\'=备注"\r\n"带引号""的,项目","\'  +SUM(A1)"\r\n"第二行\n内换行","-25"\r\n"\'\u200b@CMD",""\r\n');
  expect(() => parseArtifact("table", { ...spec, rows: [["列数不符"]] })).toThrow();
});

test("artifact download names keep the business version, UTF-8 title and format", () => {
  const title = "周末 活动 (预算) '备注' /草稿:30?";
  for (const [version, extension] of [[1, "md"], [2, "csv"], [3, "pptx"]] as const) {
    const disposition = downloadDisposition(title, version, extension);
    expect(disposition).toContain(`filename="artifact - v${version}.${extension}"`);
    const encoded = disposition.split("filename*=UTF-8''")[1];
    expect(encoded).not.toMatch(/[ '()]/);
    expect(decodeURIComponent(encoded)).toBe(`周末 活动 (预算) '备注' _草稿_30_ - 第 ${version} 版.${extension}`);
  }

  const longName = decodeURIComponent(downloadDisposition("周".repeat(90), 12, "md").split("filename*=UTF-8''")[1]);
  expect(longName).toMatch(/^周+ - 第 12 版\.md$/);
  expect(Buffer.byteLength(longName)).toBeLessThanOrEqual(255);
});
