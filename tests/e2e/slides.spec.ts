import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { adminContext, configureStorage, register } from "./fixtures";

test("slide subjob repairs overflowing content, then rejects a failed revision", async ({ browser, context, page }) => {
  const admin = await adminContext(browser);
  try {
    await configureStorage(admin.request, "幻灯片验收 MinIO", "slides-test/" + randomUUID());
    await register(context.request, "幻灯片验收");
    const space = await (await context.request.get("/api/workspace")).json();
    const threadId = space.threads[0].id;
    const url = "/api/threads/" + threadId;
    await page.goto("/?thread=" + threadId);
    await page.getByRole("button", { name: "添加素材", exact: true }).click();
    const bytes = await sharp({ create: { width: 360, height: 240, channels: 3, background: "#709178" } }).png().toBuffer();
    await page.getByLabel("上传图片").setInputFiles({ name: "field-photo.png", mimeType: "image/png", buffer: bytes });
    await page.getByRole("button", { name: "上传并选中" }).click();
    await expect(page.getByRole("checkbox", { name: "field-photo.png" })).toBeChecked();
    await page.getByRole("dialog", { name: "添加素材" }).getByRole("button", { name: "关闭" }).click();
    await page.getByRole("textbox", { name: "消息" }).fill("/fixture-repair 制作四页社区共创活动幻灯片。");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const previews = page.getByTestId("artifact-card");
    const preview = previews.getByRole("link", { name: /^预览 社区共创活动/ });
    await expect(preview).toBeVisible({ timeout: 45_000 });
    const initial = await (await context.request.get(url)).json();
    const artifact = initial.artifacts[0];
    const drafts = await (await context.request.get("/api/tasks/" + initial.recent[0].id + "/drafts")).json();
    expect(drafts.map((row: { status: string }) => row.status)).toEqual(["invalid", "ready"]);
    expect(drafts[0].checks.some((check: { code: string }) => check.code === "overflow")).toBe(true);
    await preview.click();
    await expect(page.getByRole("img", { name: "活动素材" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "社区共创活动" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /下载 PowerPoint/ })).toBeVisible();
    const updated = await context.request.post(url + "/messages", { data: {
      text: "修订封面标题", clientId: randomUUID(), options: { baseVersionId: artifact.versionId },
    } });
    expect(updated.status()).toBe(202);
    await expect.poll(async () => (await (await context.request.get(url)).json()).artifacts[0]?.version, { timeout: 35_000 }).toBe(2);
    const current = (await (await context.request.get(url)).json()).artifacts[0];
    const bad = await context.request.post(url + "/messages", { data: {
      text: "/fixture-overflow 修订封面但保留超长内容", clientId: randomUUID(), options: { baseVersionId: current.versionId },
    } });
    expect(bad.status()).toBe(202);
    const badId = (await bad.json()).tasks[0].id;
    await expect.poll(async () => (await (await context.request.get(url)).json()).recent
      .find((task: { id: string }) => task.id === badId)?.state, { timeout: 40_000 }).toBe("needs_attention");
    const failed = await (await context.request.get("/api/tasks/" + badId + "/drafts")).json();
    expect(failed.map((row: { status: string }) => row.status)).toEqual(["invalid", "invalid", "invalid"]);
    const latest = await (await context.request.get("/api/artifacts/" + artifact.id)).json();
    expect(latest.currentId).toBe(current.versionId);
    expect(latest.versions).toHaveLength(2);
  } finally { await admin.close(); }
});
