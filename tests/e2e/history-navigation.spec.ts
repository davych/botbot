import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { register } from "./fixtures";

async function post<T>(request: APIRequestContext, path: string, data: object): Promise<T> {
  const response = await request.post(path, { data });
  expect(response.ok(), path).toBe(true);
  return response.json();
}

type Entry = { id: string; text: string };
const message = (view: Locator, id: string) => view.locator(`[data-message-id="${id}"]`);
const region = (page: Page, reply = false) => page.getByRole("region", { name: reply ? "回复线程消息" : "会话消息", exact: true });

async function jump(page: Page, query: string, reply = false) {
  const label = reply ? "搜索回复历史" : "搜索历史";
  await page.getByRole("button", { name: label, exact: true }).click();
  const search = page.getByRole("dialog", { name: label, exact: true });
  await search.getByRole("searchbox", { name: "消息或会话标题" }).fill(query);
  await search.getByRole("button").filter({ hasText: query }).click();
}

async function readPage(view: Locator) {
  const previousFirst = await view.locator("[data-message-id]").first().getAttribute("data-message-id");
  expect(previousFirst).toBeTruthy();
  await view.evaluate(node => { node.scrollTop = 24; });
  const anchor = message(view, previousFirst!);
  const offset = () => anchor.evaluate(node => node.getBoundingClientRect().top - node.closest('[role="region"]')!.getBoundingClientRect().top);
  const before = await offset();
  // Activate the existing button without Playwright scrolling the viewport to it.
  await view.getByRole("button", { name: "加载更早的消息", exact: true }).evaluate(node => (node as HTMLElement).click());
  return { previousFirst, before, offset };
}

test("main and reply search focus the mounted hit and pagination preserves the anchor on the final page", async ({ page, context }) => {
  test.setTimeout(180_000);
  await register(context.request, "频道长历史搜索验收");
  const name = "频道旧条目测试";
  const bot = await post<{ id: string }>(context.request, "/api/bots", { name: "历史定位 Bot" });
  const channel = await post<{ id: string; threadId: string }>(context.request, "/api/channels", { name });
  await post(context.request, "/api/channels/" + channel.id, { action: "bind", botId: bot.id });
  const main = "/?thread=" + channel.threadId;
  const child = await post<{ replyThreadId: string }>(context.request, `/api/threads/${channel.threadId}/messages`, {
    clientId: randomUUID(), text: "@历史定位 Bot 启动回复线程。", botIds: [bot.id], selectedMentions: true,
  });
  const replyId = child.replyThreadId;
  expect(replyId).toBeTruthy();
  const replyPath = main + "&reply=" + replyId;
  async function seed(id: string, label: string) {
    const entries: Entry[] = [];
    for (let index = 1; index <= 112; index++) {
      const text = label + " · 记录 " + String(index).padStart(3, "0") + " 号";
      const sent = await post<{ message: { id: string } }>(context.request, `/api/threads/${id}/messages`, { clientId: randomUUID(), text });
      entries.push({ id: sent.message.id, text });
    }
    return entries;
  }
  const [mainRows, replyRows] = await Promise.all([seed(channel.threadId, "主频道"), seed(replyId, "回复")]);
  const match = async (entry: Entry, reply: boolean, width: number) => {
    const view = region(page, reply);
    const node = message(view, entry.id);
    expect(new URL(page.url()).searchParams.get("thread")).toBe(channel.threadId);
    expect(new URL(page.url()).searchParams.get("reply")).toBe(reply ? replyId : null);
    await expect(page).toHaveURL(new RegExp("message=" + entry.id + "$"));
    await expect(node).toBeInViewport();
    await expect(node).toBeFocused();
    await expect(node).toHaveAttribute("data-search-hit", "true");
    await page.keyboard.press("Tab");
    await expect.poll(() => node.evaluate(element => element.contains(document.activeElement) && document.activeElement !== element)).toBe(true);
    if (width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  };
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [route, rows, reply] of [[main, mainRows, false], [replyPath, replyRows, true]] as const) {
      for (const [entry, loaded] of [[rows[104], true], [rows[2], false]] as const) {
        await page.goto(route);
        await expect(region(page, reply).locator("[data-message-id]")).toHaveCount(50);
        await expect(message(region(page, reply), entry.id)).toHaveCount(loaded ? 1 : 0);
        await jump(page, entry.text, reply);
        await match(entry, reply, width);
      }
    }
  }

  // A search from the main timeline can also open the correct child directly.
  await page.setViewportSize({ width: 1440, height: 901 });
  await page.goto(main);
  await jump(page, replyRows[2].text);
  await match(replyRows[2], true, 1440);
  await jump(page, replyRows[2].text, true);
  await match(replyRows[2], true, 1440);

  await page.goto(main);
  const seen = Promise.withResolvers<void>();
  const finishOldRequest = Promise.withResolvers<void>();
  const stale = mainRows[2];
  await page.route(`**/api/threads/${channel.threadId}?message=${stale.id}`, async route => {
    const response = await route.fetch();
    seen.resolve();
    await finishOldRequest.promise;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  await jump(page, stale.text);
  await seen.promise;
  await jump(page, mainRows[103].text);
  await match(mainRows[103], false, 1440);
  finishOldRequest.resolve();
  await page.waitForResponse(response => response.url().endsWith("message=" + stale.id), { timeout: 750 }).catch(() => {});
  await expect(page).toHaveURL(new RegExp("message=" + mainRows[103].id + "$"));
  await expect(message(region(page), stale.id)).toHaveCount(0);

  await page.goto(main);
  const view = region(page);
  await expect(view.locator("[data-message-id]")).toHaveCount(50);
  const earlier = await readPage(view);
  await expect(view.locator("[data-message-id]")).toHaveCount(100);
  await expect.poll(async () => Math.abs(await earlier.offset() - earlier.before)).toBeLessThanOrEqual(2);
  const final = await readPage(view);
  await expect(view.getByRole("button", { name: "加载更早的消息" })).toHaveCount(0);
  await expect(view.locator("[data-message-id]")).toHaveCount(113);
  await expect.poll(async () => Math.abs(await final.offset() - final.before)).toBeLessThanOrEqual(2);
  const ids = await view.locator("[data-message-id]").evaluateAll(elements => elements.map(node => (node as HTMLElement).dataset.messageId));
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.slice(1)).toEqual(mainRows.map(row => row.id));
});
