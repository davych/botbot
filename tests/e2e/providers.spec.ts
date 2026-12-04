import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { adminContext, fillMention, register } from "./fixtures";

async function create(request: APIRequestContext, path: string, data: object, status = 201) {
  const response = await request.post(path, { data });
  expect(response.status()).toBe(status);
  return response.json();
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}

test("administrators open two configured routes and members select a real route for private and mentioned messages", async ({ browser, context, page }) => {
  const origin = process.env.BOTBOT_TEST_PROVIDER_ORIGIN;
  test.skip(!origin, "Set BOTBOT_TEST_PROVIDER_ORIGIN in the isolated demo Web and Worker.");
  test.setTimeout(130_000);
  const directory = process.env.BOTBOT_CAPTURE_DIR;
  if (directory) await mkdir(directory, { recursive: true });
  const url = new URL(origin!);
  expect(url.hostname).toBe("127.0.0.1");
  const run = randomUUID().slice(0, 8);
  const gateway = { name: "演示兼容网关 " + run, path: "/gateway/v1", key: "fixture-gateway-key", model: "gateway-chat", label: "通用对话 " + run, answer: "演示兼容网关已收到消息。" };
  const deepseek = { name: "DeepSeek 示例 " + run, path: "/deepseek", key: "fixture-deepseek-key", model: "deepseek-flash", label: "DeepSeek Flash " + run, answer: "DeepSeek 测试端已收到消息。" };
  const seen: Array<{ path?: string; key?: string; model: string; thinking?: object; text?: string }> = [];
  const server = createServer(async (incoming, response) => {
    const route = [gateway, deepseek].find(item => incoming.url === item.path + "/chat/completions");
    if (!route || incoming.headers.authorization !== "Bearer " + route.key) { response.writeHead(401).end(); return; }
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    seen.push({ path: incoming.url, key: incoming.headers.authorization, model: payload.model, thinking: payload.thinking, text: payload.messages.at(-1)?.content });
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [delta, finish_reason] of [[{ role: "assistant", content: route.answer }, null], [{}, "stop"]]) {
      response.write("data: " + JSON.stringify({ id: "provider-fixture", object: "chat.completion.chunk", created: 1, model: payload.model,
        choices: [{ index: 0, delta, finish_reason }] }) + "\n\n");
    }
    response.end("data: [DONE]\n\n");
  });
  server.listen(Number(url.port), url.hostname);
  await once(server, "listening");

  const admin = await adminContext(browser);
  try {
    await register(context.request, "演示成员");
    const adminPage = await admin.newPage();
    await adminPage.setViewportSize({ width: 1440, height: 1160 });
    await adminPage.goto("/admin");
    const section = adminPage.getByRole("region", { name: "Provider 与模型" });
    const addConnection = section.getByRole("button", { name: "添加连接" });
    const connection = adminPage.getByRole("dialog", { name: "添加连接" });
    const model = adminPage.getByRole("dialog", { name: "添加模型" });
    const choices = [];
    for (const [fixture, kind] of [[gateway, "openai"], [deepseek, "deepseek"]] as const) {
      await addConnection.click();
      await connection.getByLabel("连接名称").fill(fixture.name);
      await connection.getByLabel("接口类型").selectOption(kind);
      await connection.getByLabel(/API Base URL/).fill(origin! + fixture.path);
      await connection.getByLabel("API Key").fill(fixture.key);
      const [saved] = await Promise.all([
        adminPage.waitForResponse(reply => reply.url().endsWith("/api/admin/providers") && reply.request().method() === "POST"),
        connection.getByRole("button", { name: "保存连接" }).click(),
      ]);
      expect(saved.status()).toBe(201);
      const { id: providerId } = await saved.json();
      await expect(connection).toHaveCount(0);
      await expect(section.getByText("Provider 连接已保存。")).toBeVisible();
      const providerRow = section.getByRole("button", { name: fixture.name, exact: true });
      const detail = adminPage.getByRole("dialog", { name: fixture.name, exact: true });
      await providerRow.click();
      if (kind === "openai") {
        await detail.getByRole("button", { name: "编辑连接" }).click();
        const editing = adminPage.getByRole("dialog", { name: "编辑连接" });
        await expect(editing.getByLabel("API Key")).toHaveValue("");
        await editing.getByLabel("API Base URL").fill(origin + "/unused/v1");
        await editing.getByRole("button", { name: "保存连接" }).click();
        await expect(editing.getByRole("alert")).toContainText("请重新填写 API Key");
        await editing.getByRole("button", { name: "取消" }).click();
      }
      await detail.getByRole("button", { name: "添加模型" }).click();
      await expect(model).toHaveAccessibleDescription(fixture.name);
      await model.getByLabel("模型名称").fill(fixture.label);
      if (kind === "deepseek") {
        await model.getByRole("button", { name: "deepseek-v4-pro", exact: true }).click();
        await expect(model.getByLabel("API 模型 ID")).toHaveValue("deepseek-v4-pro");
        await model.getByRole("button", { name: "deepseek-flash", exact: true }).click();
      } else await model.getByLabel("API 模型 ID").fill(fixture.model);
      await model.getByRole("checkbox", { name: "工具调用", exact: true }).check();
      const [savedModel] = await Promise.all([
        adminPage.waitForResponse(reply => reply.url().endsWith("/api/admin/models") && reply.request().method() === "POST"),
        model.getByRole("button", { name: "保存模型" }).click(),
      ]);
      expect(savedModel.status()).toBe(201);
      const { id: modelProfileId } = await savedModel.json();
      choices.push({ providerId, modelProfileId });
      await expect(model).toHaveCount(0);
      await detail.getByRole("button", { name: fixture.label, exact: true }).click();
      const modelEditor = adminPage.getByRole("dialog", { name: "编辑模型" });
      await modelEditor.getByRole("button", { name: "探测模型" }).click();
      await expect(modelEditor.getByText("文本和流式探测通过。")).toBeVisible();
      expect(seen.at(-1)).toMatchObject({ path: fixture.path + "/chat/completions", key: "Bearer " + fixture.key, model: fixture.model });
      await adminPage.keyboard.press("Escape");
      await expect(providerRow).toBeFocused();
    }
    expect(seen.at(-1)?.thinking).toEqual({ type: "disabled" });
    const [routeA, routeB] = choices;
    await adminPage.evaluate(() => window.scrollTo(0, 0));
    if (directory) await adminPage.screenshot({ path: join(directory, "providers-admin.png"), animations: "disabled" });
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await addConnection.click();
    await expect(connection.getByLabel(/API Base URL/)).toBeVisible();
    expect(await adminPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await adminPage.keyboard.press("Escape");
    await expect(addConnection).toBeFocused();

    const hidden = await create(admin.request, "/api/admin/providers", {
      name: "未开放连接", kind: "openai", endpoint: "https://disabled.example.test/v1", apiKey: "fixture-hidden-key", enabled: false,
    });
    const hiddenModel = await create(admin.request, "/api/admin/models", { name: "未开放模型", providerId: hidden.id, modelId: "hidden-chat", capabilities: {} });
    const sameNamed = await create(admin.request, "/api/admin/models", {
      name: deepseek.label, providerId: routeA.providerId, modelId: gateway.model, capabilities: { tools: true },
    });
    const workspace = await (await context.request.get("/api/workspace")).json();
    expect(workspace.models.find((item: { id: string }) => item.id === routeA.modelProfileId)).toMatchObject({
      id: routeA.modelProfileId, providerId: routeA.providerId, name: gateway.label, provider: gateway.name,
      image: false, modelVersionId: expect.any(String), providerVersionId: expect.any(String),
    });
    expect(JSON.stringify(workspace.models)).not.toMatch(/fixture-.*-key|127\.0\.0\.1|未开放连接/);
    expect((await context.request.get("/admin")).status()).toBe(404);
    expect((await context.request.get("/api/admin/providers")).status()).toBe(403);
    expect((await context.request.post("/api/admin/providers", { data: { name: "越权", kind: "openai", endpoint: origin + gateway.path, apiKey: gateway.key } })).status()).toBe(403);
    expect((await context.request.post("/api/admin/models", { data: { action: "probe", id: "invalid" } })).status()).toBe(403);

    const bot = await create(context.request, "/api/bots", { name: "演示助手", description: "仅用于 Provider 路由验收。", modelId: routeA.modelProfileId });
    const thread = await create(context.request, "/api/threads", { botId: bot.id, name: "演示活动私聊" });
    const threadPath = "/?thread=" + thread.id;
    const sendPath = "/api/threads/" + thread.id + "/messages";
    const invalid = { text: "无效选择", clientId: randomUUID() };
    for (const [selection, expected] of [
      [{ ...routeA, providerId: "invalid" }, 400],
      [{ ...routeA, providerId: randomUUID() }, 409],
      [{ ...routeA, providerId: routeB.providerId }, 409],
      [{ ...routeA, endpoint: origin + gateway.path }, 400],
      [{ providerId: hidden.id, modelProfileId: hiddenModel.id }, 409],
    ] as const) {
      expect((await context.request.post(sendPath, { data: { ...invalid, providerSelection: selection } })).status()).toBe(expected);
    }
    expect((await (await context.request.get(sendPath)).json()).history).toHaveLength(0);

    // Render just this run's fixtures so older demo records do not affect the menu or capture.
    const fixtureIds = new Set([routeA.modelProfileId, routeB.modelProfileId, sameNamed.id]);
    let showModels = true;
    await page.route("**/api/workspace", async route => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({ response, json: {
        ...data, models: showModels ? data.models.filter((item: { id: string }) => fixtureIds.has(item.id)) : [],
      } });
    });
    await page.goto(threadPath);
    const switchModel = page.getByRole("button", { name: /^切换模型/ });
    const menu = page.getByRole("menu");
    const defaultModel = menu.getByRole("menuitemradio", { name: "Bot 默认", exact: true });
    const deepseekModel = menu.getByRole("menuitemradio", { name: `${deepseek.label} ${deepseek.name}`, exact: true });
    await expect(switchModel).toHaveText(gateway.label);
    await switchModel.press("ArrowDown");
    await expect(defaultModel).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: gateway.label, exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: `${deepseek.label} ${gateway.name}`, exact: true })).toBeVisible();
    await expect(deepseekModel).toBeVisible();
    await expect(menu).not.toContainText(/Provider|未开放模型/);
    await page.keyboard.press("Escape");
    await expect(switchModel).toBeFocused();
    await send(page, "请确认场地安排。");
    await expect(page.getByText(gateway.answer, { exact: true })).toBeVisible();
    expect(seen.at(-1)?.path).toBe(gateway.path + "/chat/completions");
    await switchModel.click();
    await deepseekModel.click();
    await expect(switchModel).toHaveText(deepseek.label);
    await send(page, "再确认宣传计划。");
    await expect(page.getByText(deepseek.answer, { exact: true })).toBeVisible();
    expect(seen.at(-1)).toMatchObject({ path: deepseek.path + "/chat/completions", model: "deepseek-flash", thinking: { type: "disabled" } });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(switchModel).toBeInViewport();
    await expect(page.getByRole("button", { name: "发送", exact: true })).toBeInViewport();
    await switchModel.click();
    await expect(deepseekModel).toHaveAttribute("aria-checked", "true");
    await expect(menu).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (directory) await page.screenshot({ path: join(directory, "providers-chat-mobile.png"), animations: "disabled" });
    await defaultModel.click();
    await expect(switchModel).toHaveText(gateway.label);
    await send(page, "确认活动通知已准备好。");
    await expect(page.getByText(gateway.answer, { exact: true })).toHaveCount(2);
    expect(seen.at(-1)?.path).toBe(gateway.path + "/chat/completions");
    await switchModel.click();
    await deepseekModel.click();
    await page.reload();
    await expect(switchModel).toHaveText(deepseek.label);
    await expect(page.getByText(deepseek.answer, { exact: true })).toBeVisible();
    await create(admin.request, "/api/admin/models", {
      id: routeB.modelProfileId, providerId: routeB.providerId, name: deepseek.label, modelId: deepseek.model, enabled: false, capabilities: { tools: true },
    });
    await send(page, "保留这段待发文字。");
    await expect(page.getByRole("status").filter({ hasText: "请选择其他模型或切回 Bot 默认" })).toBeVisible();
    await expect(page.getByText(/模型已停用。下一条将使用 Bot 默认模型/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息", exact: true })).toHaveValue("保留这段待发文字。");
    await create(admin.request, "/api/admin/models", {
      id: routeB.modelProfileId, providerId: routeB.providerId, name: deepseek.label, modelId: deepseek.model, capabilities: { tools: true },
    });

    const channel = await create(context.request, "/api/channels", { name: "演示筹备频道" });
    await create(context.request, "/api/channels/" + channel.id, { action: "bind", botId: bot.id }, 200);
    await page.goto("/?thread=" + channel.threadId);
    await expect(switchModel).toHaveCount(0);
    await send(page, "这是给频道成员的消息。");
    await expect(page.getByText("这是给频道成员的消息。", { exact: true })).toHaveCount(1);
    const before = seen.length;
    await fillMention(page, "演示助手", "请整理讨论事项。");
    await expect(switchModel).toHaveText(gateway.label);
    await switchModel.click();
    await expect(defaultModel).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByText("仅在 @Bot 时生效", { exact: true })).toBeVisible();
    await deepseekModel.click();
    expect(seen).toHaveLength(before);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const parent = page.getByRole("region", { name: "会话消息" }).locator("[data-message-id]").filter({ hasText: "请整理讨论事项。" });
    await parent.locator("[data-reply-id]").click();
    await expect(page.getByRole("region", { name: "回复线程", exact: true }).getByText(deepseek.answer, { exact: true })).toBeVisible();
    expect(seen.at(-1)).toMatchObject({ path: deepseek.path + "/chat/completions", text: expect.stringContaining("@演示助手") });
    await page.goto(threadPath);
    await expect(switchModel).toHaveText(deepseek.label);
    await expect(page.getByText(gateway.answer, { exact: true })).toHaveCount(2);

    await switchModel.click();
    await defaultModel.click();
    showModels = false;
    await page.reload();
    await expect(switchModel).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await admin.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
