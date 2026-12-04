import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { register } from "./fixtures";

type Id = { id: string };
type Room = Id & { threadId: string };
type Sent = { tasks: Id[]; replyThreadId?: string };

const aliceAvatar = "https://avatars.example.test/lin.png";
const missingAvatar = "https://avatars.example.test/missing.png";
const panel = (page: Page) => page.getByRole("region", { name: "回复线程", exact: true });
const main = (page: Page) => page.getByRole("region", { name: "会话消息", exact: true });
const input = (scope: Locator) => scope.getByRole("textbox", { name: "消息", exact: true });
const row = (scope: Locator, text: string) => scope.locator("[data-message-id]").filter({ hasText: text });

async function api<T>(request: APIRequestContext, path: string, data?: object): Promise<T> {
  const result = data ? await request.post(path, { data }) : await request.get(path);
  expect(result.ok(), `${path} returned ${result.status()}`).toBeTruthy();
  return result.json();
}

async function send(page: Page, scope: Locator, text: string, touch = false) {
  await input(scope).fill(text);
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/ag-ui"
    && response.request().method() === "POST" && response.request().postDataJSON()?.messages?.length);
  const button = scope.getByRole("button", { name: "发送", exact: true });
  if (touch) await button.tap();
  else await button.click();
  const sent = await response;
  expect(sent.status()).toBe(202);
  return sent.json() as Promise<Sent>;
}

async function assertSide(message: Locator, own: boolean, kind = "member") {
  await expect(message).toHaveAttribute("data-own", String(own));
  const avatar = message.locator(`[data-message-avatar=${kind}]`).first();
  await expect(avatar).toBeVisible();
  const [face, bubble] = await Promise.all([avatar.boundingBox(), message.locator(".chat-bubble").boundingBox()]);
  expect(own ? face!.x - bubble!.x - bubble!.width : bubble!.x - face!.x - face!.width).toBeGreaterThan(0);
}

async function assertViewport(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const bounds = await panel(page).boundingBox();
  expect(bounds?.x).toBe(0);
  expect(bounds?.width).toBe(width);
  const transcript = panel(page).getByRole("region", { name: "回复线程消息" });
  await expect(transcript).toBeVisible();
  expect(await transcript.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  await expect(input(panel(page))).toBeInViewport();
  await expect(main(page)).toHaveCount(0);
}

test("two viewers, isolated channel replies and a resizable mobile-safe thread", async ({ browser, baseURL, page, context }) => {
  test.setTimeout(160_000);
  const guest = await browser.newContext({ baseURL });
  try {
    const image = await readFile("docs/fixtures/round2/a/sample.png");
    for (const session of [context, guest]) {
      await session.route("https://avatars.example.test/**", route => route.request().url() === aliceAvatar
        ? route.fulfill({ contentType: "image/png", body: image }) : route.fulfill({ status: 404 }));
    }
    await register(context.request, "林夏", { image: aliceAvatar });
    const bob = await register(guest.request, "顾舟", { image: missingAvatar });
    const room = await api<Room>(context.request, "/api/channels", { name: "植物园周末行" });
    const channelUrl = `/?thread=${room.threadId}`;
    const threadApi = `/api/threads/${room.threadId}`;
    await api(context.request, `/api/channels/${room.id}`, { action: "invite", email: bob.email });
    const { invites: [invite] } = await api<{ invites: Id[] }>(guest.request, "/api/workspace");
    await api(guest.request, "/api/channels/invitations", { id: invite.id, accept: true });
    const second = await guest.newPage();
    await page.setViewportSize({ width: 1440, height: 860 });
    await Promise.all([page.goto(channelUrl), second.goto(channelUrl)]);
    await expect(second.getByRole("heading", { name: "植物园周末行" })).toBeVisible();
    const own = "周六十点东门集合，我带签到表。";
    const peer = "我带路线卡。下雨的话改走温室。";

    await test.step("optimistic and durable messages use the viewer's identity and avatar", async () => {
      let release!: () => void;
      const hold = new Promise<void>(resolve => { release = resolve; });
      const endpoint = "**/api/ag-ui";
      await page.route(endpoint, async route => { await hold; await route.continue(); }, { times: 1 });
      const sending = send(page, page.locator("main"), own);
      try {
        const pending = page.locator('[data-delivery="sending"]');
        await assertSide(pending, true);
        await expect(pending.locator("img")).toBeVisible();
      } finally { release(); }
      await sending;
      await assertSide(row(main(page), own), true);
      await assertSide(row(main(second), own), false);
      await expect(row(main(second), own).locator("img")).toHaveAttribute("src", aliceAvatar);
      await send(second, second.locator("main"), peer);
      await assertSide(row(main(page), peer), false);
      await assertSide(row(main(second), peer), true);
      await expect(row(main(page), peer).locator("[data-message-avatar]")).toHaveText("顾舟");
      await expect(row(main(page), peer).locator("time")).toBeVisible();
      await Promise.all([page.reload(), second.reload()]);
      await assertSide(row(main(page), own), true);
      await assertSide(row(main(second), peer), true);
    });

    let firstReply: string;
    await test.step("keyboard opens a zero-reply message and both accounts receive its replies", async () => {
      await input(page.locator("main")).fill("频道里还没发的草稿");
      const action = row(main(page), own).getByRole("button", { name: "在回复线程中回复" });
      await action.focus();
      await expect(action).toHaveCSS("opacity", "1");
      await action.press("Enter");
      await expect(panel(page).getByText("原消息", { exact: true })).toBeVisible();
      await assertSide(panel(page).locator("[data-reply-origin=true]"), true);
      firstReply = new URL(page.url()).searchParams.get("reply")!;
      await send(page, panel(page), "我会提前到东门放指路牌。\n\n```text\n东门 → 温室\n```");
      await expect(panel(page).locator("pre")).toContainText("东门 → 温室");
      const summary = row(main(second), own).getByRole("button", { name: "1 条回复" });
      await expect(summary.locator("[data-message-avatar]")).toHaveCount(1);
      await summary.click();
      await assertSide(panel(second).locator("[data-reply-origin=true]"), false);
      await assertSide(row(panel(second), "指路牌"), false);
      await send(second, panel(second), "我来核对路线和人数。");
      await assertSide(row(panel(page), "核对路线"), false);
      await assertSide(row(panel(second), "核对路线"), true);
      await expect(input(page.locator("main")).first()).toHaveValue("频道里还没发的草稿");
      await expect(main(page).getByText("我来核对路线和人数。", { exact: true })).toHaveCount(0);
      expect((await api<{ history: unknown[] }>(context.request, threadApi)).history).toHaveLength(2);
      await expect(row(main(page), own).getByRole("button", { name: "2 条回复" }).locator("[data-message-avatar]")).toHaveCount(2);
    });

    await test.step("pointer capture, width bounds, keyboard, resizing the window, and switching threads", async () => {
      const handle = page.getByRole("separator", { name: "调整回复线程宽度" });
      const width = async () => (await panel(page).boundingBox())!.width;
      const drag = async (x: number) => {
        const bounds = (await handle.boundingBox())!;
        const y = bounds.y + bounds.height / 2;
        await page.mouse.move(bounds.x + bounds.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 8 });
        await page.mouse.up();
      };
      const start = await width();
      await drag(770);
      expect(await width()).toBeGreaterThan(start);
      await drag(1200);
      expect(await width()).toBeLessThan(start);
      await drag(-100);
      expect(await width()).toBe(720);
      await drag(1540);
      expect(await width()).toBe(324);
      await handle.press("ArrowLeft");
      expect(await width()).toBe(340);
      await handle.press("Shift+ArrowLeft");
      expect(await width()).toBe(404);
      await handle.press("ArrowRight");
      expect(await width()).toBe(388);
      await handle.press("Home");
      await expect(handle).toHaveAttribute("aria-valuenow", "324");
      await handle.press("End");
      await expect(handle).toHaveAttribute("aria-valuenow", "720");
      await page.setViewportSize({ width: 1056, height: 860 });
      await expect.poll(width).toBe(436);
      expect((await main(page).boundingBox())!.width).toBeGreaterThanOrEqual(328);
      await page.setViewportSize({ width: 960, height: 860 });
      await assertViewport(page, 960);
      await page.setViewportSize({ width: 1440, height: 860 });
      await expect.poll(width).toBe(720);
      await handle.press("Home");
      await handle.press("Shift+ArrowLeft");

      const peerRow = row(main(page), peer);
      const messageId = await peerRow.getAttribute("data-message-id");
      const [a, b] = await Promise.all([context, guest].map(session => api<Id>(session.request, `${threadApi}/replies`, { messageId })));
      expect(a.id).toBe(b.id);
      expect((await context.request.post(`${threadApi}/replies`, { data: { messageId: randomUUID() } })).status()).toBe(404);
      await peerRow.hover();
      await peerRow.getByRole("button", { name: "在回复线程中回复" }).click();
      await expect(panel(page).locator("[data-reply-origin=true]")).toContainText(peer);
      expect(await width()).toBe(388);
      const close = panel(page).getByRole("button", { name: "关闭回复线程" });
      await close.click();
      await expect(panel(page)).toHaveCount(0);
      await expect(peerRow.getByRole("button", { name: "在回复线程中回复" })).toBeFocused();
      await row(main(page), own).getByRole("button", { name: "2 条回复" }).click();
      await expect(page).toHaveURL(new RegExp(`reply=${firstReply}`));
      await page.reload();
      await assertSide(row(panel(page), "核对路线"), false);
      expect(await width()).toBe(388);
    });

    for (const text of ["320 触屏从这条原消息开始回复。", "390 触屏从这条原消息开始回复。",
      ...Array.from({ length: 6 }, (_, index) => `路线记录 ${index + 1}。${"先在植物园东门核对签到牌，然后沿步道前往温室。".repeat(5)}`)]) {
      await api(context.request, `${threadApi}/messages`, { clientId: randomUUID(), text });
    }
    for (const width of [320, 390]) {
      await test.step(`${width} px coarse-pointer channel, reply, send, and return`, async () => {
        const mobile = await browser.newContext({ baseURL, hasTouch: true, isMobile: true,
          viewport: { width, height: width === 320 ? 620 : 844 }, storageState: await guest.storageState() });
        await mobile.route("https://avatars.example.test/**", route => route.fulfill({ status: 404 }));
        try {
          const touch = await mobile.newPage();
          await touch.goto(channelUrl);
          expect(await touch.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
          const fresh = row(main(touch), `${width} 触屏从这条原消息`).getByRole("button", { name: "在回复线程中回复" });
          await expect(fresh).toHaveCSS("opacity", "1");
          expect((await fresh.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          await fresh.tap();
          await assertViewport(touch, width);
          await panel(touch).getByRole("button", { name: "关闭回复线程" }).tap();
          const summary = row(main(touch), own).locator("[data-reply-id]");
          await expect(summary).toHaveCSS("opacity", "1");
          await summary.scrollIntoViewIfNeeded();
          const scrollBefore = await main(touch).evaluate(node => node.scrollTop);
          await summary.tap();
          await assertViewport(touch, width);
          await expect(panel(touch).getByRole("button", { name: "发送", exact: true })).toBeInViewport();
          await send(touch, panel(touch), `移动端确认 ${width}，收到。`, true);
          await assertSide(row(panel(touch), `移动端确认 ${width}`), true);
          await assertViewport(touch, width);
          await panel(touch).getByRole("button", { name: "关闭回复线程" }).tap();
          await expect(main(touch)).toBeVisible();
          expect(await touch.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          expect(Math.abs(await main(touch).evaluate(node => node.scrollTop) - scrollBefore)).toBeLessThan(3);
          await expect(main(touch).getByText(`移动端确认 ${width}，收到。`, { exact: true })).toHaveCount(0);
        } finally { await mobile.close(); }
      });
    }
  } finally { await guest.close(); }
});

test("streaming Bot avatars and the published file open inside the correct conversation", async ({ page }) => {
  const modelName = process.env.BOTBOT_RAINBOW_STREAM_MODEL;
  test.skip(!modelName, "Requires the configured streaming and document fixture model");
  test.setTimeout(120_000);
  await register(page.request, "林夏");
  const { models } = await api<{ models: { id: string; name: string }[] }>(page.request, "/api/bots");
  const model = models.find(row => row.name === modelName);
  expect(model, modelName).toBeTruthy();
  const name = "日程小助理";
  const avatar = "https://avatars.example.test/bot.png";
  const image = await readFile("docs/fixtures/round2/a/sample.png");
  await page.route(avatar, route => route.fulfill({ contentType: "image/png", body: image }));
  const bot = await api<Id>(page.request, "/api/bots", { name, modelId: model!.id, avatarUrl: avatar });
  const privateChat = await api<Id>(page.request, "/api/threads", { botId: bot.id });
  await page.goto(`/?thread=${privateChat.id}`);
  await send(page, page.locator("main"), "/ai-fixture slow");
  const streaming = main(page).locator('[data-streamed-reply="true"]').filter({ hasText: "第一段" });
  await expect(streaming).toBeVisible({ timeout: 25_000 });
  await assertSide(main(page).locator('[data-bot="true"]'), false, "bot");
  await expect(main(page).locator('[data-message-avatar="bot"] img')).toHaveAttribute("src", avatar);
  await expect(main(page).getByText(/最终标记 BOTBOT_AI_FIXTURE_V1/)).toBeVisible({ timeout: 35_000 });
  await page.reload();
  await assertSide(row(main(page), "/ai-fixture slow"), true);
  await assertSide(row(main(page), "BOTBOT_AI_FIXTURE_V1"), false, "bot");

  const room = await api<Room>(page.request, "/api/channels", { name: "活动筹备" });
  await api(page.request, `/api/channels/${room.id}`, { action: "bind", botId: bot.id });
  await page.goto(`/?thread=${room.threadId}`);
  await send(page, page.locator("main"), "把活动方案留在这条线程。");
  const parent = row(main(page), "把活动方案留在这条线程。");
  await parent.hover();
  await parent.getByRole("button", { name: "在回复线程中回复" }).click();
  await input(panel(page)).fill(`@${name}`);
  await panel(page).getByRole("option", { name: `@${name}` }).click();
  const sent = await send(page, panel(page), `@${name} /ai-fixture document`);
  expect(sent.replyThreadId).toBeUndefined();
  expect(sent.tasks).toHaveLength(1);
  const file = panel(page).getByRole("button", { name: /预览 合成活动方案/ });
  await expect(file).toBeVisible({ timeout: 45_000 });
  await assertSide(panel(page).locator('[data-bot="true"]'), false, "bot");
  await file.click();
  await expect(page.getByRole("region", { name: "预览内容" }).getByText(/预算 1200 元/)).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await page.getByRole("button", { name: "关闭内容" }).click();
  await expect(file).toBeFocused();
  await expect(main(page).getByTestId("artifact-card")).toHaveCount(0);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await file.click();
    const preview = page.getByRole("dialog").getByRole("region", { name: "预览内容" });
    await expect(preview.getByText(/预算 1200 元/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole("button", { name: "返回会话", exact: true }).click();
    await expect(preview).toHaveCount(0);
    await expect(file).toBeFocused();
  }
});
