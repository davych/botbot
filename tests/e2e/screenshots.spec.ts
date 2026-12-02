import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { adminContext, configureStorage, register } from "./fixtures";

const directory = process.env.BOTBOT_CAPTURE_DIR;
const baseURL = process.env.BOTBOT_TEST_URL ?? "http://localhost:5300";

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}

test("capture the running workspace, two-member channel, preview and administrator page", async ({ page, browser, context }) => {
  test.skip(!directory, "Set BOTBOT_CAPTURE_DIR to record current local build screenshots.");
  test.setTimeout(210_000);
  await mkdir(directory!, { recursive: true });
  const admin = await adminContext(browser);
  const second = await browser.newContext({ baseURL, viewport: { width: 1366, height: 900 } });
  try {
    await configureStorage(admin.request, "工作区预览 · MinIO", "readme-fixtures");
    const adminPage = await admin.newPage();
    await adminPage.setViewportSize({ width: 1366, height: 900 });
    await adminPage.goto("/admin");
    const provider = adminPage.getByRole("region", { name: "Provider 与模型" });
    const providers: { name: string }[] = await (await admin.request.get("/api/admin/providers")).json();
    const existingProvider = providers.some(row => row.name === "OpenAI 工作区");
    if (existingProvider) {
      await provider.getByRole("listitem").filter({ hasText: "OpenAI 工作区" })
        .getByRole("button", { name: "编辑连接" }).click();
    }
    await provider.getByLabel("连接名称").fill("OpenAI 工作区");
    await expect(provider.getByLabel("连接名称").locator("..")).toHaveCSS("display", "grid");
    if (!existingProvider) await provider.getByLabel("API Key", { exact: true }).fill("synthetic-readme-key");
    await adminPage.getByRole("button", { name: "保存连接" }).click();
    await expect(adminPage.getByText("Provider 连接已保存。")).toBeVisible();
    const models: { name: string }[] = await (await admin.request.get("/api/admin/models")).json();
    if (models.some(row => row.name === "OpenAI 文本与工具")) {
      await provider.getByRole("listitem").filter({ hasText: "OpenAI 文本与工具" })
        .getByRole("button", { name: "编辑模型" }).click();
    }
    await adminPage.getByLabel("模型名称").fill("OpenAI 文本与工具");
    await adminPage.getByLabel("所属连接").selectOption({ label: "OpenAI 工作区" });
    await adminPage.getByLabel("API 模型 ID").fill("gpt-4.1-mini");
    await adminPage.getByLabel("工具调用", { exact: true }).check();
    await adminPage.getByLabel("结构化输出").check();
    await adminPage.getByRole("button", { name: "保存模型" }).click();
    await expect(adminPage.getByText("模型配置已保存。")).toBeVisible();
    await expect(provider.getByLabel("API Key", { exact: true })).toHaveValue("");
    await adminPage.evaluate(() => window.scrollTo(0, 0));
    await adminPage.screenshot({ path: join(directory!, "admin.png"), animations: "disabled" });

    await register(context.request, "林晨");
    const guest = await register(second.request, "余笙");
    await page.goto("/");
    await page.getByRole("link", { name: "我的 Bot", exact: true }).click();
    await page.getByLabel("Bot 名称").fill("项目助手");
    await page.getByLabel("说明", { exact: true }).fill("整理社区工作坊的目标、分工和后续行动。");
    await page.getByLabel("Soul").fill("用简洁的中文，优先说清谁做什么和什么时候做。");
    await page.getByRole("button", { name: "创建 Bot", exact: true }).click();
    await expect(page.getByText("Bot 版本已保存。")).toBeVisible();
    await page.getByRole("button", { name: "开始私聊", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "项目助手" })).toBeVisible();
    await send(page, "我们计划办一场社区工作坊。请先整理讨论目标和活动约束。");
    await expect(page.getByText("我们可以先整理目标与约束", { exact: false })).toBeVisible();
    await expect(page.getByText("需求已读取", { exact: false })).toBeVisible();
    await expect(page.getByText("已完成", { exact: true })).toBeVisible();
    const sendButton = await page.getByRole("button", { name: "发送", exact: true }).boundingBox();
    expect(sendButton?.width).toBeGreaterThanOrEqual(60);
    await page.screenshot({ path: join(directory!, "chat.png"), animations: "disabled" });

    await page.getByRole("link", { name: "频道", exact: true }).click();
    await page.getByLabel("频道名称").fill("社区工作坊筹备");
    await page.getByLabel("频道说明").fill("协调周六活动的议程、人员和场地。");
    await page.getByRole("button", { name: "创建频道", exact: true }).click();
    await expect(page.getByRole("heading", { name: "社区工作坊筹备" })).toBeVisible();
    await page.getByRole("button", { name: "频道设置", exact: true }).click();
    await page.getByLabel("选择 Bot").selectOption({ label: "项目助手" });
    await page.getByRole("button", { name: "加入 Bot", exact: true }).click();
    await expect(page.getByText("Bot 已加入频道。")).toBeVisible();
    await page.getByLabel("成员邮箱").fill(guest.email);
    await page.getByRole("button", { name: "发送邀请" }).click();
    await expect(page.getByText("邀请已发送。")).toBeVisible();
    await page.getByRole("dialog", { name: "频道设置" }).getByRole("button", { name: "关闭", exact: true }).click();

    const teammate = await second.newPage();
    await teammate.goto("/");
    await teammate.getByRole("link", { name: /^频道(?:\s|$)/ }).click();
    await teammate.getByRole("button", { name: "加入频道" }).click();
    await expect(teammate.getByRole("heading", { name: "社区工作坊筹备" })).toBeVisible();
    await send(page, "周六下午讨论场地、议题和分组。我们准备邀请 30 位居民。");
    await expect(teammate.getByText("周六下午讨论场地", { exact: false })).toBeVisible();
    await teammate.getByRole("button", { name: "@项目助手", exact: true }).click();
    await teammate.getByRole("button", { name: "生成幻灯片", exact: true }).click();
    await teammate.getByLabel("指定页数").fill("4");
    await teammate.getByRole("button", { name: "应用到下一条消息" }).click();
    await send(teammate, "请把活动设计成四页分享材料：活动目标、规模与分工。");
    const artifactList = teammate.getByRole("list", { name: "会话产物" });
    await expect(artifactList.getByRole("link", { name: /社区共创活动/ })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("list", { name: "会话产物" }).getByRole("link")).toBeVisible();
    const threadId = new URL(teammate.url()).searchParams.get("thread");
    const threadUrl = "/api/threads/" + threadId;
    const first = await (await second.request.get(threadUrl)).json();
    const revised = await second.request.post(threadUrl + "/messages", { data: {
      text: "保留四页正文，修订封面标题。", clientId: randomUUID(), botIds: [first.bots[0].id],
      options: { artifact: "slide_deck", baseVersionId: first.artifacts[0].versionId },
    } });
    expect(revised.status()).toBe(202);
    await expect(artifactList.getByRole("link", { name: /第 2 版/ })).toBeVisible({ timeout: 45_000 });
    await expect(teammate.getByText("林晨", { exact: true })).toBeVisible();
    await expect(teammate.getByText("项目助手", { exact: true }).last()).toBeVisible();
    await teammate.screenshot({ path: join(directory!, "channel.png"), animations: "disabled" });

    await artifactList.getByRole("link").click();
    await teammate.getByRole("combobox", { name: "版本" }).selectOption(first.artifacts[0].versionId);
    const canvas = teammate.getByLabel("幻灯片画布");
    await expect(canvas.getByRole("heading", { name: "社区共创活动", exact: true })).toBeVisible();
    await teammate.getByRole("button", { name: /活动规模/ }).click();
    await expect(teammate.getByRole("heading", { name: "活动规模" })).toBeVisible();
    await expect(canvas.getByText("120 分钟", { exact: true })).toBeVisible();
    const frame = (await canvas.boundingBox())!;
    expect(frame.width / frame.height).toBeCloseTo(16 / 9, 2);
    await teammate.screenshot({ path: join(directory!, "slides.png"), animations: "disabled" });

    for (const target of [page, teammate]) {
      await target.setViewportSize({ width: 390, height: 844 });
      expect(await target.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    await expect(teammate.getByRole("button", { name: "下一页" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息", exact: true })).toBeVisible();
    await canvas.focus();
    await teammate.keyboard.press("ArrowRight");
    await expect(teammate.getByRole("heading", { name: "活动当天" })).toBeVisible();
    await teammate.getByRole("button", { name: "全屏", exact: true }).click();
    await expect.poll(() => teammate.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await teammate.evaluate(() => document.exitFullscreen());
  } finally {
    await second.close();
    await admin.close();
  }
});
