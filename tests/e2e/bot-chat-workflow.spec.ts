import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { adminContext, measureTextContrast, register } from "./fixtures";

async function create(request: APIRequestContext, url: string, data: object, status = 201) {
  const response = await request.post(url, { data });
  expect(response.status()).toBe(status);
  return response.json();
}

const input = (page: Page) => page.getByRole("textbox", { name: "消息", exact: true });
const send = (page: Page) => page.getByRole("button", { name: "发送", exact: true });
const history = (page: Page) => page.getByRole("button", { name: "Chat 列表", exact: true });
const submissions = (page: Page) => page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");

test("accessible Bot search and Chat unread markers stay scoped to the current user and Bot", async ({ page, context }) => {
  await register(context.request, "会话未读验收");
  const bot = await create(context.request, "/api/bots", { name: "社区读书会助手" });
  await create(context.request, "/api/bots", { name: "其他活动助手" });
  const watched = await create(context.request, "/api/threads", { botId: bot.id, name: "等待更新的 Chat" });
  const other = await create(context.request, "/api/threads", { botId: bot.id, name: "当前 Chat" });
  const messages = "/api/threads/" + watched.id + "/messages";
  await create(context.request, messages, { clientId: randomUUID(), text: "第一条已读消息" }, 202);
  await expect.poll(async () => {
    const snapshot = await (await context.request.get("/api/threads/" + watched.id)).json();
    return snapshot.active.length;
  }).toBe(0);
  await page.goto("/?thread=" + watched.id);
  await expect(page.getByText("第一条已读消息", { exact: true })).toBeVisible();
  const bots = page.getByRole("list", { name: "Bots", exact: true });
  const filter = page.getByRole("searchbox", { name: "搜索 Bot", exact: true });
  await filter.fill("完全找不到");
  await expect(bots.getByRole("status")).toHaveText("没有匹配的 Bot。");
  await filter.fill("读书会");
  await expect(bots.getByRole("link", { name: "社区读书会助手", exact: true })).toBeVisible();
  await expect(bots.getByRole("link", { name: "其他活动助手", exact: true })).toHaveCount(0);
  await history(page).click();
  const dialog = page.getByRole("dialog", { name: "Chat 列表" });
  await dialog.getByRole("button", { name: "当前 Chat", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("thread=" + other.id + "$"));
  await create(context.request, messages, { clientId: randomUUID(), text: "离开以后才写入的消息" }, 202);
  await history(page).click();
  const row = dialog.locator('[data-thread-id="' + watched.id + '"]');
  await expect(row.getByText("未读", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "等待更新的 Chat", exact: true }).click();
  await expect(page.getByText("离开以后才写入的消息", { exact: true })).toBeVisible();
  await history(page).click();
  await expect(row.getByRole("button", { name: "等待更新的 Chat", exact: true })).toBeVisible();
  await expect(row.getByText("未读", { exact: true })).toHaveCount(0);
});

test("Bot entry points and deferred first send keep Chat history, drafts and permissions scoped", async ({ page, context, browser }) => {
  await register(context.request, "Chat 验收");
  const botA = await create(context.request, "/api/bots", { name: "同名助手", description: "报名与计划" });
  const botB = await create(context.request, "/api/bots", { name: "同名助手", description: "预算与审阅" });
  const fresh = await create(context.request, "/api/bots", { name: "尚未有 Chat 的长名称机器人，用于核对窄屏的工作区入口" });
  const legacy = await create(context.request, "/api/threads", { botId: botA.id, name: "留档会议" });
  const recent = await create(context.request, "/api/threads", { botId: botA.id, name: "最近报名" });
  await create(context.request, "/api/threads", { botId: botB.id, name: "支出记录" });
  const budget = await create(context.request, "/api/threads", { botId: botB.id, name: "独立预算" });
  const rows = async (id: string) => (await context.request.get("/api/threads?bot=" + id)).json();

  await page.goto("/?thread=" + legacy.id);
  await input(page).fill("既有 Chat 未发送的草稿");
  const bots = page.getByRole("list", { name: "Bots", exact: true });
  await bots.getByRole("link", { name: /同名助手.*预算与审阅/ }).click();
  await expect(page).toHaveURL(new RegExp(budget.id));
  await input(page).fill("预算助手自己的草稿");
  await history(page).click();
  const list = page.getByRole("dialog", { name: "Chat 列表" });
  const search = list.getByRole("searchbox", { name: "搜索 Chat 标题" });
  await expect(search).toBeFocused();
  await expect(list.getByRole("button", { name: "支出记录", exact: true })).toBeVisible();
  await search.fill("不存在的 Chat");
  await expect(list.getByText("没有匹配的 Chat。")).toBeVisible();
  await search.press("Escape");
  await expect(history(page)).toBeFocused();
  await page.goBack();
  await expect(input(page)).toHaveValue("既有 Chat 未发送的草稿");
  await page.goForward();
  await expect(input(page)).toHaveValue("预算助手自己的草稿");
  await bots.getByRole("link", { name: /同名助手.*报名与计划/ }).click();
  await expect(page).toHaveURL(new RegExp(recent.id));
  await history(page).click();
  await expect(list.getByRole("button", { name: "独立预算", exact: true })).toHaveCount(0);
  await list.getByRole("button", { name: "留档会议", exact: true }).click();
  await expect(input(page)).toHaveValue("既有 Chat 未发送的草稿");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "切换会话侧栏" }).click();
  await bots.getByRole("link", { name: /尚未有 Chat 的长名称机器人/ }).click();
  await expect(input(page)).toBeFocused();
  await page.route("**/api/threads?bot=" + fresh.id, async route => {
    await new Promise(resolve => setTimeout(resolve, 450));
    await route.fulfill({ status: 503, json: { error: "测试中的历史读取失败" } });
  }, { times: 1 });
  await history(page).click();
  await expect(list.getByText("正在加载 Chat…", { exact: true })).toBeVisible();
  await expect(list.getByRole("alert")).toContainText("测试中的历史读取失败");
  await list.getByRole("button", { name: "重试加载 Chat" }).click();
  await expect(list.getByText("还没有 Chat。", { exact: false })).toBeVisible();
  await search.press("Escape");
  const initial = page.url();
  const newChat = page.getByRole("button", { name: "新建 Chat", exact: true });
  await newChat.click();
  await expect(page).not.toHaveURL(initial);
  await expect(input(page)).toBeFocused();
  await newChat.click();
  await expect(input(page)).toBeFocused();
  expect(await rows(fresh.id)).toEqual([]);
  const draftId = new URL(page.url()).searchParams.get("draft");
  expect(draftId).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await input(page).fill("第一条真实消息后创建");
  const attachmentRequests: string[] = [];
  await page.route("**/api/threads/*/assets?draftFor=*", async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataBuffer()?.toString("latin1") ?? "";
      attachmentRequests.push(body.includes("retry.png") ? "retry" : "valid");
      if (attachmentRequests.filter(item => item === "retry").length === 1 && attachmentRequests.at(-1) === "retry") {
        return route.fulfill({ status: 503, json: { error: "受控上传失败" } });
      }
    }
    await route.continue();
  });
  const bytes = Array.from(await readFile("docs/fixtures/round2/a/sample.png"));
  await input(page).evaluate((node, data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], "valid.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array(data)], "retry.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.png", { type: "image/png" }));
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, bytes);
  await expect(page.getByRole("link", { name: "预览 valid.png" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "large.png" })).toBeVisible();
  await page.getByRole("button", { name: "重试上传 retry.png" }).click();
  await expect(page.getByRole("link", { name: "预览 retry.png" })).toBeVisible();
  expect(attachmentRequests).toEqual(["valid", "retry", "retry"]);
  expect(await rows(fresh.id)).toEqual([]);
  await page.reload();
  await expect(input(page)).toHaveValue("第一条真实消息后创建");
  await expect(page.getByRole("link", { name: "预览 valid.png" })).toBeVisible();
  await expect(page.getByRole("link", { name: "预览 retry.png" })).toBeVisible();
  await expect(history(page)).toBeInViewport();
  await expect(newChat).toBeInViewport();
  const posted = submissions(page);
  let replays: string[][] = [];
  const intercept = async (route: Parameters<Parameters<Page["route"]>[1]>[0]) => {
    const data = route.request().postDataJSON();
    const again = context.request.post("/api/ag-ui", { data });
    const first = await route.fetch();
    const second = await again;
    const responses = await Promise.all([first.json(), second.json()]);
    replays = responses.map(result => [result.message?.id, ...result.tasks?.map((task: { id: string }) => task.id) ?? []]);
    await route.fulfill({ response: first });
  };
  await page.route("**/api/ag-ui", intercept, { times: 1 });
  await send(page).click();
  expect((await posted).status()).toBe(202);
  await expect(page).toHaveURL(new RegExp("thread=" + draftId));
  expect(replays[0]).toEqual(replays[1]);
  expect(replays[0]).toHaveLength(2);
  expect(await rows(fresh.id)).toHaveLength(1);
  await expect(page.getByRole("heading", { name: "第一条真实消息后创建", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "retry.png", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  const admin = await adminContext(browser);
  try {
    expect((await admin.request.get("/api/threads/" + draftId)).status()).toBe(404);
    expect(await (await admin.request.get("/api/threads?bot=" + fresh.id)).json()).toEqual([]);
    expect((await admin.request.get("/api/threads/" + draftId + "/assets?draftFor=" + fresh.id)).status()).toBe(404);
    expect((await admin.request.post("/api/ag-ui", { data: {
      threadId: randomUUID(), runId: "private-bot", state: {}, tools: [], context: [], forwardedProps: { startBotId: fresh.id },
      messages: [{ id: "private-bot", role: "user", content: "没有权限" }],
    } })).status()).toBe(404);
  } finally { await admin.close(); }
});

test("the same channel Composer stays aligned with no bots and multiple bots and dispatches only confirmed mentions", async ({ page, context }) => {
  await register(context.request, "频道 Composer 验收");
  const channel = await create(context.request, "/api/channels", { name: "入场活动准备" });
  const botA = await create(context.request, "/api/bots", { name: "活动助手", description: "报名与计划" });
  const botB = await create(context.request, "/api/bots", { name: "活动助手", description: "预算与审阅" });
  const rooms = "/?thread=" + channel.threadId;
  const memberButton = page.getByRole("button", { name: "频道设置" });
  const options = page.getByRole("listbox", { name: "可提及的 Bot" });
  const geometry: Record<number, number[][]> = { 1440: [], 390: [] };
  for (const [count, bot] of [[0, null], [1, botA], [2, botB]] as const) {
    if (bot) await create(context.request, "/api/channels/" + channel.id, { action: "bind", botId: bot.id }, 200);
    await page.goto(rooms);
    await expect(memberButton).toContainText(count + " 智能体");
    await expect(page.getByRole("button", { name: /切换模型/ })).toHaveCount(0);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const form = await page.locator("[data-composer]").boundingBox();
      const button = await send(page).boundingBox();
      if (!form || !button) throw new Error("Composer bounds are unavailable");
      geometry[width].push([form.y, form.height, button.x, button.y]);
    }
  }
  for (const width of [1440, 390]) expect(geometry[width]).toEqual(Array(3).fill(geometry[width][0]));
  await input(page).fill("@不存在");
  await expect(page.getByRole("status").filter({ hasText: "没有匹配的 Bot。" })).toBeVisible();
  await input(page).press("Escape");
  await expect(page.getByText("没有匹配的 Bot。")).toHaveCount(0);

  for (const plain of ["今晚报名截止", "邮箱 name@活动助手.test", "`@活动助手` 只是代码", "@活动助手 未选择的普通文本"]) {
    await input(page).fill(plain);
    const result = submissions(page);
    await send(page).click();
    expect((await (await result).json()).tasks).toEqual([]);
  }
  await input(page).fill("@");
  await expect(options.getByRole("option")).toHaveCount(2);
  await expect(options.getByRole("option").filter({ hasText: "预算与审阅" })).toBeVisible();
  await input(page).press("ArrowDown");
  const chosen = (await options.locator('[aria-selected="true"]').innerText()).includes("预算与审阅") ? botB : botA;
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("@活动助手 ");
  await expect(options).toHaveCount(0);
  await input(page).fill("@活动助手 请核对总预算");
  await page.reload();
  await expect(input(page)).toHaveValue("@活动助手 请核对总预算");
  const response = submissions(page);
  await send(page).click();
  const sent = await (await response).json();
  expect(sent.tasks).toHaveLength(1);
  expect(sent.tasks[0].botId).toBe(chosen.id);
  await page.locator(`[data-reply-id="${sent.replyThreadId}"]`).click();
  await expect(page.getByRole("region", { name: "回复线程", exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp("reply=" + sent.replyThreadId));
  const reply = page.getByRole("region", { name: "回复线程消息", exact: true });
  const parent = reply.locator('[data-message-id][data-own="true"]').filter({ hasText: "请核对总预算" });
  const receipt = parent.getByLabel("发送状态");
  await expect(receipt).toHaveText("已发送");
  expect((await measureTextContrast(receipt)).contrast).toBeGreaterThanOrEqual(4.5);
});
