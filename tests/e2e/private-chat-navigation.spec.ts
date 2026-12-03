import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { register } from "./fixtures";

const composer = (page: Page) => page.getByRole("textbox", { name: "消息", exact: true });
const viewport = (page: Page) => page.getByRole("region", { name: "会话消息", exact: true });
const path = (id: string) => "/?thread=" + id;
const select = async (page: Page, group: string, name: string) => {
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole("button", { name: "切换会话侧栏" }).click();
  await page.getByRole("list", { name: group, exact: true }).getByRole("link", { name, exact: true }).click();
};

async function create(request: APIRequestContext, endpoint: string, data: object, status = 201) {
  const response = await request.post(endpoint, { data });
  expect(response.status()).toBe(status);
  return response.json();
}

test("deleted and foreign Chat addresses stay unavailable, with no other Composer or late navigation", async ({ page, context, browser, baseURL }) => {
  await register(context.request, "私聊链接验收甲");
  const botName = "正常入口";
  const bot = await create(context.request, "/api/bots", { name: botName });
  const good = await create(context.request, "/api/threads", { botId: bot.id, name: "旧 Chat 可打开" });
  const removed = await create(context.request, "/api/threads", { botId: bot.id, name: "业主已删除的会话" });
  expect((await context.request.patch("/api/threads/" + removed.id, { data: { action: "delete" } })).status()).toBe(200);
  const disabledBot = await create(context.request, "/api/bots", { name: "停用历史" });
  const disabled = await create(context.request, "/api/threads", { botId: disabledBot.id, name: "停用后仍可读" });
  await create(context.request, "/api/bots", { id: disabledBot.id, name: "停用历史", enabled: false });
  const guest = await browser.newContext({ baseURL });
  try {
    await register(guest.request, "私聊链接验收乙");
    const foreignBot = await create(guest.request, "/api/bots", { name: "账号乙的 Bot" });
    const foreign = await create(guest.request, "/api/threads", { botId: foreignBot.id, name: "乙账号名称不能泄露" });
    await page.goto(path(good.id));
    await composer(page).fill("只能留在这个 Chat 的草稿");
    await expect(page.getByRole("heading", { name: good.name })).toBeVisible();

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const id of [removed.id, foreign.id]) {
        await page.goto(path(id));
        await expect(page.getByRole("heading", { name: "无法打开此 Chat" })).toBeVisible();
        await expect(page.getByRole("status").filter({ hasText: "此会话当前不可用。" })).toBeVisible();
        await expect(page).toHaveURL(new RegExp("thread=" + id + "$"));
        await expect(composer(page)).toHaveCount(0);
        await expect(page.getByText(foreign.name)).toHaveCount(0);
      }
      await page.getByRole("link", { name: "返回 Bots", exact: true }).click();
      await expect(page.getByRole("heading", { name: "我的 Bot", exact: true })).toBeVisible();
      await select(page, "Bots", botName);
      await expect(page).toHaveURL(new RegExp("thread=" + good.id + "$"));
      await expect(composer(page)).toHaveValue("只能留在这个 Chat 的草稿");
      await page.goto(path(disabled.id));
      await expect(page.getByRole("heading", { name: disabled.name })).toBeVisible();
      await expect(page.getByText(/Bot 已不可用，仍可查看之前的消息/)).toBeVisible();
      await expect(composer(page)).toHaveCount(0);
    }

    const requestArrived = Promise.withResolvers<void>();
    const finishOldRead = Promise.withResolvers<void>();
    await page.route("**/api/threads/" + foreign.id, async route => {
      try {
        const result = await route.fetch();
        expect(result.status()).toBe(404);
        requestArrived.resolve();
        await finishOldRead.promise;
        await route.fulfill({ response: result });
      } catch (error) {
        requestArrived.reject(error);
        // Client-side navigation can already have aborted this request.
        if (!/already|closed|abort/i.test(String(error))) throw error;
      }
    }, { times: 1 });
    await page.goto(path(foreign.id));
    await requestArrived.promise;
    await expect(composer(page)).toHaveCount(0);
    await select(page, "Bots", botName);
    await expect(composer(page)).toHaveValue("只能留在这个 Chat 的草稿");
    finishOldRead.resolve();
    await page.waitForResponse(response => response.url().endsWith("/api/threads/" + foreign.id) && response.status() === 404,
      { timeout: 750 }).catch(() => {});
    await expect(page).toHaveURL(new RegExp("thread=" + good.id + "$"));
    await expect(composer(page)).toHaveValue("只能留在这个 Chat 的草稿");
  } finally { await guest.close(); }
});

test("returning restores the same private Chat and offset inside a long message, including new arrivals", async ({ page, context }) => {
  await register(context.request, "阅读位置验收");
  const botName = "阅读位置助手";
  const otherBotName = "另一位助手";
  const bot = await create(context.request, "/api/bots", { name: botName });
  const otherBot = await create(context.request, "/api/bots", { name: otherBotName });
  const chat = await create(context.request, "/api/threads", { botId: bot.id, name: "长消息" });
  const other = await create(context.request, "/api/threads", { botId: otherBot.id, name: "独立记录" });
  const channel = await create(context.request, "/api/channels", { name: "阅读切换频道" });
  const endpoint = "/api/threads/" + chat.id;
  const text = Array.from({ length: 100 }, (_, index) => "第 " + (index + 1) + " 行 · 保留观察到的中间位置和未发草稿。").join("\n");
  const sent = await create(context.request, endpoint + "/messages", { clientId: randomUUID(), text }, 202);
  const messageId = sent.message.id as string;
  await expect.poll(async () => {
    const snapshot = await (await context.request.get(endpoint)).json();
    return snapshot.active.length;
  }).toBe(0);
  await create(context.request, "/api/threads", { botId: bot.id, name: "同一 Bot 最近创建的另一条 Chat" });

  const offset = () => viewport(page).evaluate((view, id) => {
    const node = view.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (!node) throw new Error("Long user message missing");
    return view.getBoundingClientRect().top - node.getBoundingClientRect().top;
  }, messageId);
  const at = (id: string) => expect(page).toHaveURL(new RegExp("thread=" + id + "$"));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(path(chat.id));
    const draft = "未发送的长 Chat 草稿 · " + width;
    await composer(page).fill(draft);
    await viewport(page).focus();
    await page.keyboard.press("Home");
    await expect.poll(offset).toBeLessThan(20);
    await viewport(page).hover();
    await page.mouse.wheel(0, 420);
    await expect.poll(offset).toBeGreaterThan(250);
    const before = await offset();
    const restore = async () => {
      await at(chat.id);
      await expect(composer(page)).toHaveValue(draft);
      await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
    };
    await select(page, "协作频道", channel.name);
    await at(channel.threadId);
    if (width === 390) await create(context.request, endpoint + "/messages", { clientId: randomUUID(), text: "离开以后才到的新消息。" }, 202);
    await select(page, "Bots", botName);
    await restore();
    if (width === 390) await expect(page.getByRole("button", { name: /回到最新.*新消息/ })).toBeVisible();
    await page.goBack();
    await at(channel.threadId);
    await page.goForward();
    await restore();
    await select(page, "Bots", otherBotName);
    await at(other.id);
    await select(page, "Bots", botName);
    await restore();
    await page.getByRole("button", { name: /回到最新/ }).click();
    await expect.poll(() => viewport(page).evaluate(view => view.scrollHeight - view.clientHeight - view.scrollTop)).toBeLessThanOrEqual(2);
    await page.reload();
    await expect(composer(page)).toHaveValue(draft);
    await expect.poll(() => viewport(page).evaluate(view => view.scrollHeight - view.clientHeight - view.scrollTop)).toBeLessThanOrEqual(2);
  }
});
