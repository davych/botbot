import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { adminContext, configureStorage, register } from "./fixtures";

test("private MinIO preview keeps immutable old versions and denies another account", async ({ browser, context, page }) => {
  const admin = await adminContext(browser);
  try {
    const first = await configureStorage(admin.request, "MinIO · 验证", "pilot/" + randomUUID());
    const testResult = await admin.request.post("/api/admin/storage", { data: { action: "test", versionId: first.versionId } });
    expect(await testResult.json()).toEqual({ put: true, get: true, head: true, hash: true, delete: true });
    await register(context.request, "预览创建者", { role: "admin" });
    const workspace = await context.request.get("/api/workspace");
    const me = await workspace.json();
    expect(me.actor.role).toBe("user");
    expect((await context.request.get("/api/admin/storage")).status()).toBe(403);
    const threadId = me.threads[0].id;
    const bot = await (await context.request.post("/api/bots", { data: { name: "私有验收 Bot", description: "私聊内容验收" } })).json();
    const privateThread = await (await context.request.post("/api/threads", { data: { botId: bot.id } })).json();
    const memoryPath = "/api/bot-content?" + new URLSearchParams({ thread: privateThread.id, bot: bot.id, file: "MEMORY.md" });
    expect((await context.request.get(memoryPath)).status()).toBe(200);
    const task = await context.request.post("/api/threads/" + privateThread.id + "/messages", { data: { text: "私聊验收", clientId: randomUUID() } });
    expect(task.status()).toBe(202);
    const { tasks } = await task.json();
    const bytes = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#3b664b" } }).png().toBuffer();
    const upload = await context.request.post("/api/threads/" + threadId + "/assets", {
      multipart: { file: { name: "activity.png", mimeType: "image/png", buffer: bytes } },
    });
    expect(upload.status(), await upload.text()).toBe(201);
    const asset = await upload.json();
    const created = await context.request.post("/api/demo/preview", { data: { threadId, assetId: asset.id } });
    expect(created.status(), await created.text()).toBe(201);
    const one = await created.json();
    await configureStorage(admin.request, "MinIO · 第二位置", "pilot/" + randomUUID());
    const changed = await context.request.post("/api/demo/preview", { data: { threadId, baseId: one.versionId } });
    expect(changed.status(), await changed.text()).toBe(201);
    expect((await changed.json()).version).toBe(2);
    const stale = await context.request.post("/api/demo/preview", { data: { threadId, baseId: one.versionId } });
    expect(stale.status()).toBe(409);
    await page.goto("/artifacts/" + one.id + "?version=" + one.versionId);
    await expect(page.getByRole("img", { name: "社区活动现场" })).toBeVisible();
    await expect.poll(() => page.locator("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(240);
    await expect(page.getByRole("combobox", { name: "版本" })).toHaveValue(one.versionId);
    await page.getByRole("button", { name: "下一页" }).click();
    await expect(page.getByRole("heading", { name: "活动目标" })).toBeVisible();
    const stranger = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL ?? "http://localhost:5300" });
    try {
      await register(stranger.request, "另一个账号");
      expect((await stranger.request.get("/api/threads/" + threadId)).status()).toBe(404);
      expect((await stranger.request.get("/api/artifacts/" + one.id)).status()).toBe(404);
      expect((await stranger.request.get("/api/assets/" + asset.id + "/content")).status()).toBe(404);
      expect((await stranger.request.get(memoryPath + "&download=1")).status()).toBe(404);
      expect((await stranger.request.get("/api/tasks/" + tasks[0].id + "/events")).status()).toBe(404);
    } finally { await stranger.close(); }
  } finally { await admin.close(); }
});
