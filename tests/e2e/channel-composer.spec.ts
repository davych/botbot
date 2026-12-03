import { expect, test, type Page } from "@playwright/test";
import type { ConversationSnapshot } from "../../src/components/chat/conversation";

const channelId = "4a4b379e-f73f-4ea7-8efd-a96b250cb3e0";
const threadId = "4a4b379e-f73f-4ea7-8efd-a96b250cb3e1";
const bot = { id: "4a4b379e-f73f-4ea7-8efd-a96b250cb3e2", name: "活动助手", kind: "private", enabled: true, current: { description: "", modelId: null } } as const;
const actor = { id: "channel-owner", name: "频道创建者", role: "user" };

async function openChannel(page: Page, name: string, setup?: (snapshot: ConversationSnapshot) => Promise<void>) {
  const channel = { id: channelId, threadId, name, ownerId: actor.id };
  const snapshot: ConversationSnapshot = {
    thread: { id: threadId, name, kind: "channel", channelId, mainThreadId: threadId },
    history: [], active: [], recent: [], artifacts: [], channelCursor: 0, bots: [],
  };
  await page.route("**/api/workspace", route => route.fulfill({
    json: { actor, threads: [], channels: [channel], invites: [], models: [], bots: [bot], system: [] },
  }));
  await page.route("**/api/threads/" + threadId, route => route.fulfill({ json: snapshot }));
  await page.route("**/api/channels/" + channelId + "/events?*", route => route.fulfill({
    contentType: "text/event-stream", body: "retry: 200\ndata: {}\n\n",
  }));
  await page.route("**/api/channels/" + channelId + "/rtc", route => route.fulfill({
    status: 503, json: { error: "此布局测试使用服务器同步。" },
  }));
  await setup?.(snapshot);
  await page.goto("/?thread=" + threadId);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  return snapshot;
}

test("channel names reflow on narrow screens and the full name restores focus on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const suffix of ["甲组", "乙组"]) {
    const name = "[R2-DEV] 周末活动现场执行与物料核对" + suffix;
    await openChannel(page, name);
    const heading = page.getByRole("heading", { name, exact: true });
    expect(await heading.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
    await page.unrouteAll();
  }
  await page.setViewportSize({ width: 320, height: 844 });
  const long = "[R2-DEV] 现场复盘 WeekendActivityLogisticsAndMaterialsVerification2026第三区交接";
  await openChannel(page, long);
  const fullName = page.getByRole("button", { name: "查看频道全名" });
  await fullName.press("Enter");
  await expect(page.getByRole("dialog", { name: "频道全名" }).getByText(long, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fullName).toBeFocused();
  await expect(page.getByRole("button", { name: "频道设置" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "会话详情" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("the channel member panel binds a Bot without adding controls to the Composer", async ({ page }) => {
  let bindings = 0;
  await openChannel(page, "空频道绑定", async snapshot => {
    await page.route("**/api/channels/" + channelId, async route => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: { channel: { id: channelId, threadId, name: "空频道绑定", ownerId: actor.id }, canManage: true, members: [], bots: snapshot.bots },
        });
      }
      expect(route.request().postDataJSON()).toEqual({ action: "bind", botId: bot.id });
      bindings++;
      snapshot.bots = [bot];
      await route.fulfill({ json: { ok: true } });
    });
  });
  const input = page.getByRole("textbox", { name: "消息" });
  const settings = page.getByRole("button", { name: "频道设置" });
  const add = page.getByRole("dialog", { name: "频道设置" }).getByRole("button", { name: "添加 Bot" });
  await input.fill("稍后发给成员");
  await settings.click();
  await add.press("Enter");
  const dialog = page.getByRole("dialog", { name: "添加 Bot" });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(add).toBeFocused();
  expect(bindings).toBe(0);
  await add.click();
  await dialog.getByRole("article", { name: bot.name }).getByRole("button", { name: "加入 Bot" }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(settings).toContainText("1 智能体");
  await expect(page.getByRole("listbox", { name: "可提及的 Bot" })).toHaveCount(0);
  await expect(input).toHaveValue("稍后发给成员");
  expect(bindings).toBe(1);
});

test("a task discovered after loading blocks all submissions and keeps the draft until a fresh Enter", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sent: string[] = [];
  const snapshot = await openChannel(page, "排队和运行期间的草稿", async snapshot => {
    snapshot.bots = [bot];
    await page.route("**/api/ag-ui", async route => {
      sent.push(route.request().postDataJSON().messages[0].content);
      await route.fulfill({ status: 202, json: { tasks: [] } });
    });
  });
  const input = page.getByRole("textbox", { name: "消息" });
  const send = page.getByRole("button", { name: "发送", exact: true });
  const draft = "请核对活动人数";
  await input.fill(draft);
  await expect(send).toBeEnabled();

  const task = { id: "4a4b379e-f73f-4ea7-8efd-a96b250cb3e3", actorId: actor.id, state: "queued" };
  for (const [state, label] of [["queued", "任务排队中"], ["running", "Bot 正在运行"]]) {
    snapshot.active = [{ ...task, state }];
    await expect(input).toHaveAccessibleDescription(label + " 草稿会保留，任务结束后可手动发送。");
    await expect(send).toHaveAccessibleDescription(label + " 草稿会保留，任务结束后可手动发送。");
    await expect(page.getByRole("button", { name: "停止任务" })).toBeInViewport();
    await expect(send).toBeDisabled();
    await input.press("Enter");
    await input.evaluate(element => element.closest("form")?.requestSubmit());
    await expect(input).toHaveValue(draft);
    expect(sent).toHaveLength(0);
  }

  snapshot.active = [];
  snapshot.recent = [{ ...task, state: "failed" }];
  await expect(send).toBeEnabled();
  await expect(input).toHaveAccessibleDescription("可以手动发送草稿。");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
  await input.dispatchEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
  await expect(input).toHaveValue(draft);
  expect(sent).toHaveLength(0);
  await input.press("Enter");
  await input.evaluate(element => element.closest("form")?.requestSubmit());
  await expect(input).toHaveValue("");
  await expect.poll(() => sent).toEqual([draft]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
