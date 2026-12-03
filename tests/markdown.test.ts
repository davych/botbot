import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Markdown } from "@/components/markdown";

test("Bot Markdown supports review structure and keeps untrusted content inert", () => {
  const text = [
    "### 核对结论", "**预算正确**", "- 清点物料", "[查看说明](https://example.test/notes)",
    "| 项目 | 数量 |\n| --- | ---: |\n| 水 | 20 |", "```html\n<strong>**字面文本**</strong>\n```",
    "<button>普通文本</button>", "[不安全的链接](javascript:void(0))", "![外部图片](https://example.test/image.png)",
  ].join("\n\n");
  const html = renderToStaticMarkup(createElement(Markdown, { text }));
  expect(html).toContain("<h3>核对结论</h3>");
  expect(html).toContain("<strong>预算正确</strong>");
  expect(html).toContain("<li>清点物料</li>");
  expect(html).toContain('href="https://example.test/notes"');
  expect(html).toContain('role="region" aria-label="消息表格"');
  expect(html).toContain("<table");
  expect(html).toContain("&lt;strong&gt;**字面文本**&lt;/strong&gt;");
  expect(html).toContain("&lt;button&gt;普通文本&lt;/button&gt;");
  expect(html).not.toMatch(/javascript:|<img|<button/);
});

test("artifact document preview keeps its inert links", () => {
  const html = renderToStaticMarkup(createElement(Markdown, { text: "[说明](https://example.test)", document: true }));
  expect(html).toContain("<span");
  expect(html).toContain("说明");
  expect(html).not.toContain("href=");
});
