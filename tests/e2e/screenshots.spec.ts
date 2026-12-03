import { mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { adminContext, configureStorage, register } from "./fixtures";

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}

async function download(page: Page, name: RegExp, path: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name }).click(),
  ]);
  await file.saveAs(path);
  return { name: file.suggestedFilename(), bytes: await readFile(path) };
}

test("one composer makes three typed artifacts with working version-specific downloads", async ({ page, browser, context }, info) => {
  test.setTimeout(210_000);
  const directory = process.env.BOTBOT_CAPTURE_DIR;
  if (directory) await mkdir(directory, { recursive: true });
  async function capture(file: string) {
    if (directory) await page.screenshot({ path: join(directory, file), animations: "disabled" });
  }
  const admin = await adminContext(browser);
  try { await configureStorage(admin.request, "聊天产物验证", "artifact-chat/" + randomUUID()); }
  finally { await admin.close(); }
  await register(context.request, "演示成员");
  const channel = await context.request.post("/api/channels", { data: { name: "社区活动筹备" } });
  expect(channel.status()).toBe(201);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "演示会话" })).toBeVisible();
  await expect(page.getByRole("button", { name: "生成幻灯片" })).toHaveCount(0);
  const thread = page.url();
  const cards = page.getByTestId("artifact-card");
  const composer = page.getByRole("textbox", { name: "消息", exact: true });
  const catalog = page.getByRole("button", { name: /^产物/ });
  await send(page, "早上好，先一起聊聊活动。");
  await expect(page.getByText(/我们可以先整理目标与约束/)).toBeVisible();
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^下载/ })).toHaveCount(0);

  await send(page, "周六 14:00 在社区教室集合。帮我写好发给同事。");
  const doc = cards.filter({ hasText: "活动通知" });
  const first = doc.getByRole("link", { name: /预览 活动通知 · 第 1 版/ });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await expect(cards).toHaveCount(1);
  const oldUrl = (await first.getAttribute("href"))!;
  await composer.fill("待发送的补充说明");
  await first.press("Enter");
  const dock = page.getByRole("complementary", { name: "活动通知" });
  await expect(dock.getByRole("heading", { name: "活动通知" })).toBeFocused();
  await expect(page.getByRole("article", { name: "文档预览" })).toContainText("周六 14:00");
  await expect(composer).toBeVisible();
  await expect(page).toHaveURL(thread);
  await page.keyboard.press("Escape");
  await expect(first).toBeFocused();
  await catalog.press("Enter");
  const items = page.getByRole("complementary", { name: "产物", exact: true });
  const search = items.getByRole("searchbox", { name: "搜索标题" });
  await search.fill("没有这份产物");
  await expect(items.getByRole("status")).toHaveText("没有匹配的产物。");
  await search.fill("活动通知");
  await items.getByRole("link", { name: /预览 活动通知/ }).click();
  await expect(dock).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = page.getByRole("dialog", { name: "活动通知" });
  await expect(mobile).toBeVisible();
  await expect(mobile.getByRole("article", { name: "文档预览" })).toContainText("周六 14:00");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture("workspace-mobile-preview.png");
  const oldDoc = await download(page, /下载 Markdown/, info.outputPath("notification-v1.md"));
  expect(oldDoc.name).toMatch(/\.md$/);
  expect(oldDoc.bytes.toString()).toContain("周六 14:00");
  await mobile.getByRole("button", { name: "返回会话" }).click();
  await expect(catalog).toBeFocused();
  await expect(composer).toHaveValue("待发送的补充说明");
  await expect(page).toHaveURL(thread);

  await page.setViewportSize({ width: 1366, height: 960 });
  await send(page, "把三项活动预算做成表格：场地 320 元，宣传 180 元，材料 240 元。");
  await cards.filter({ hasText: "活动预算表" }).getByRole("link", { name: /预览/ }).click({ timeout: 30_000 });
  await expect(page.getByRole("table")).toContainText("宣传");
  await expect(page.getByRole("cell", { name: "180" })).toBeVisible();
  await capture("workspace-desktop.png");
  const table = await download(page, /下载 CSV/, info.outputPath("budget.csv"));
  expect(table.name).toMatch(/\.csv$/);
  expect(table.bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(table.bytes.toString()).toContain('"宣传","180"');
  await page.getByRole("button", { name: "关闭预览" }).click();

  await page.getByRole("button", { name: "添加素材" }).click();
  const sheet = page.getByRole("dialog", { name: "添加素材" });
  const image = await sharp({ create: { width: 360, height: 200, channels: 3, background: "#617e65" } }).png().toBuffer();
  await sheet.getByLabel("上传图片").setInputFiles({ name: "活动示意.png", mimeType: "image/png", buffer: image });
  await sheet.getByRole("button", { name: "上传并选中" }).click();
  await expect(sheet.getByRole("checkbox", { name: "活动示意.png" })).toBeChecked();
  await sheet.getByRole("button", { name: "关闭" }).click();
  await send(page, "做三页社区活动提案，使用已附图片，注明有 28 人，活动持续 90 分钟。");
  const slides = cards.filter({ hasText: "社区共创活动" }).getByRole("link", { name: /预览/ });
  await expect(slides).toBeVisible({ timeout: 45_000 });
  await page.reload();
  await expect(cards).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });
  await slides.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await slides.click();
  const canvas = page.getByRole("region", { name: "幻灯片画布" });
  await expect(canvas.getByRole("img", { name: "活动素材" })).toBeVisible();
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("28人");
  await expect(canvas).toContainText("90分钟");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(page.getByRole("complementary", { name: "社区共创活动" })).toBeVisible();
  await expect(canvas).toContainText("90分钟");
  const pptx = info.outputPath("activity.pptx");
  const powerPoint = await download(page, /下载 PowerPoint/, pptx);
  expect(powerPoint.name).toMatch(/\.pptx$/);
  expect(execFileSync("unzip", ["-Z1", pptx], { encoding: "utf8" }).split("\n").filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))).toHaveLength(3);
  expect(execFileSync("unzip", ["-Z1", pptx], { encoding: "utf8" })).toContain("ppt/media/");
  expect(execFileSync("unzip", ["-p", pptx, "ppt/slides/slide3.xml"], { encoding: "utf8" })).toMatch(/28人.*90分钟/s);

  await page.getByRole("button", { name: "关闭预览" }).click();
  await doc.getByRole("button", { name: "引用此版本：活动通知" }).click();
  await expect(page.getByText("引用 活动通知 · 第 1 版")).toBeVisible();
  await send(page, "在原通知补上：请携带笔记本。");
  const revised = doc.getByRole("link", { name: /第 2 版/ });
  await expect(revised).toBeVisible({ timeout: 30_000 });
  expect(new URL((await revised.getAttribute("href"))!, thread).pathname).toBe(new URL(oldUrl, thread).pathname);
  await revised.click();
  await expect(page.getByRole("article", { name: "文档预览" })).toContainText("请携带笔记本");
  const compare = page.getByRole("button", { name: "对比版本", exact: true });
  await compare.click();
  const comparison = page.getByRole("dialog", { name: "对比版本", exact: true });
  const displayed = comparison.getByRole("region", { name: "已选版本", exact: true });
  const previous = comparison.getByRole("region", { name: "对比版本", exact: true });
  await expect(displayed).toContainText("请携带笔记本");
  await expect(previous).toContainText("周六 14:00");
  await expect(previous).not.toContainText("请携带笔记本");
  await expect(previous.getByRole("link", { name: /下载 Markdown · 第 1 版/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(compare).toBeFocused();
  const current = await download(page, /下载 Markdown/, info.outputPath("notification-v2.md"));
  expect(current.bytes.toString()).toContain("请携带笔记本");
  const previousUrl = new URL(oldUrl, thread);
  const previousVersion = previousUrl.searchParams.get("version")!;
  await page.route("**/api" + previousUrl.pathname + "?version=" + previousVersion, route =>
    route.fulfill({ status: 503, json: { error: "模拟预览暂不可用" } }), { times: 1 });
  await page.getByRole("combobox", { name: "版本" }).selectOption(previousVersion);
  await expect(page.getByRole("alert").filter({ hasText: "加载预览失败" })).toBeVisible();
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByRole("article", { name: "文档预览" })).toContainText("周六 14:00");
  await expect(page.getByRole("article", { name: "文档预览" })).not.toContainText("请携带笔记本");
  await page.route("**/api" + previousUrl.pathname + "/download?version=" + previousVersion, route =>
    route.fulfill({ status: 503, json: { error: "模拟下载暂不可用" } }), { times: 1 });
  await page.getByRole("link", { name: /下载 Markdown · 第 1 版/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "下载未提交" })).toBeVisible();
  const retried = page.waitForEvent("download");
  await page.getByRole("button", { name: "重试下载" }).click();
  const selectedOld = await retried;
  const selectedPath = info.outputPath("notification-selected-old.md");
  await selectedOld.saveAs(selectedPath);
  expect(await readFile(selectedPath)).toEqual(oldDoc.bytes);
  await expect(page).toHaveURL(thread);
  const [standalone] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("link", { name: "在新标签页打开独立预览" }).click(),
  ]);
  await expect(standalone).toHaveURL(new URL(oldUrl, thread).href);
  await expect(standalone.getByRole("article", { name: "文档预览" })).toContainText("周六 14:00");
  await standalone.reload();
  await expect(standalone.getByRole("combobox", { name: "版本" })).toHaveValue(previousVersion);
  await expect(standalone.getByRole("article", { name: "文档预览" })).toContainText("周六 14:00");
  await expect(standalone.getByRole("link", { name: "返回会话" })).toHaveAttribute("href", new URL(thread).pathname + new URL(thread).search);
  await standalone.close();

  await page.getByRole("button", { name: "引用预览版本" }).click();
  await expect(composer).toBeFocused();
  await expect(page.getByText("引用 活动通知 · 第 1 版")).toBeVisible();
  await send(page, "从引用的旧通知补上：到场请签到。");
  await doc.getByRole("link", { name: /第 3 版/ }).click({ timeout: 30_000 });
  const third = page.getByRole("article", { name: "文档预览" });
  await expect(third).toContainText("到场请签到");
  await expect(third).not.toContainText("请携带笔记本");

  const stranger = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL ?? "http://localhost:5300" });
  try {
    await register(stranger.request, "外部验收");
    const old = new URL(oldUrl, thread);
    const endpoint = "/api" + old.pathname + "/download" + old.search;
    expect((await stranger.request.get(endpoint)).status()).toBe(404);
    const denied = await stranger.newPage();
    await denied.goto(old.href);
    await expect(denied.getByRole("alert").filter({ hasText: "无法访问该预览版本。" })).toBeVisible();
    await expect(denied.getByRole("link", { name: /^下载/ })).toHaveCount(0);
  } finally { await stranger.close(); }
});
