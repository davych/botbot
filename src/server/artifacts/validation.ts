import { chromium } from "@playwright/test";
import { type RunningTask } from "../agent/state";
import { assetIds, scopedAssets } from "../services/artifacts";
import { imageLimit, readObject } from "../storage/objects";
import { sha256 } from "../storage/s3";
import { checkRequirements, type Expectations, type SlideCheck, type SlideSpec } from "@/shared/contracts/slides";
import { validationToken } from "./access";
import { db } from "../db";
import { resolveBotScope } from "../services/bot-scope";

export async function verifySlides(task: RunningTask, id: string, spec: SlideSpec, expected: Expectations, permittedAssets: string[], signal: AbortSignal) {
  const checks = checkRequirements(spec, expected);
  if (checks.length) return { checks };
  const needed = assetIds(spec);
  if (needed.some(id => !permittedAssets.includes(id))) return { checks: [{ code: "asset_scope", detail: "引用了未授权用于本次任务的图片。" }] };
  try {
    const scope = await resolveBotScope(task.actorId, task.threadId, task.botId);
    const rows = await scopedAssets(task.actorId, task.threadId, needed, db,
      { parent: true, versionId: task.options.baseVersionId, scope });
    for (const asset of rows) await readObject(asset, imageLimit, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return { checks: [{ code: "asset_missing", detail: "画像素材无法读取或校验失败。" }] };
  }
  signal.throwIfAborted();
  const base = new URL(process.env.BOTBOT_WEB_URL ?? "http://localhost:3000");
  const origin = base.origin;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--disable-background-networking", "--disable-sync"],
  });
  const close = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({
      viewport: { width: 1040, height: 740 },
      extraHTTPHeaders: { Authorization: validationToken(id, task.fence) },
      serviceWorkers: "block",
    });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const allowed = url.origin === origin && (url.pathname === "/internal/slide-check/" + id ||
        url.pathname.startsWith("/api/internal/slide-check/" + id + "/assets/") || url.pathname.startsWith("/_next/static/"));
      return allowed ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const response = await page.goto(new URL("/internal/slide-check/" + id, origin).href, { waitUntil: "load", timeout: 20_000 });
    if (!response?.ok()) throw new Error("Slide validation page unavailable");
    await page.locator("[data-slide]").last().waitFor({ timeout: 6000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const layout = await page.evaluate(() => {
      const findings: SlideCheck[] = [];
      for (const page of document.querySelectorAll<HTMLElement>("[data-slide]")) {
        const limit = page.getBoundingClientRect();
        const region = page.querySelector<HTMLElement>(".slide-main")?.getBoundingClientRect() ?? limit;
        const pageNumber = Number(page.dataset.slide);
        for (const node of page.querySelectorAll<HTMLElement>("[data-check], img, th, td")) {
          const box = node.getBoundingClientRect();
          const img = node instanceof HTMLImageElement;
          const element = node.dataset.check || node.tagName.toLowerCase();
          if (img && (!node.complete || node.naturalWidth < 1)) {
            findings.push({ code: "image_render", page: pageNumber, element, detail: "图片未成功显示。" });
          }
          const text = node.matches("h1, p, th, td") ? document.createRange() : null;
          text?.selectNodeContents(node);
          let outside = false;
          for (const bounds of text ? [box, text.getBoundingClientRect()] : [box]) {
            if (bounds.left < region.left - 2 || bounds.right > region.right + 2 ||
                bounds.top < region.top - 2 || bounds.bottom > region.bottom + 2) outside = true;
          }
          const overflow = node.classList.contains("slide-main") &&
            (node.scrollWidth > node.clientWidth + 3 || node.scrollHeight > node.clientHeight + 3);
          if (outside || overflow) {
            findings.push({ code: "overflow", page: pageNumber, element, detail: "元素超出幻灯片内容区。" });
          }
        }
      }
      return findings.slice(0, 60);
    });
    const count = await page.locator("[data-slide]").count();
    if (count !== spec.slides.length) layout.push({ code: "render_count", detail: "浏览器显示页数与 Spec 不一致。" });
    if (layout.length) return { checks: layout };
    const sample = await page.locator("[data-slide]").first().screenshot({ timeout: 6000, animations: "disabled" });
    return { checks: [], screenshotHash: sha256(sample) };
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close();
  }
}
