import { expect, test, type Page } from "@playwright/test";
import { register } from "./fixtures";

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(text);
  await page.getByRole("textbox", { name: "消息", exact: true }).press("Enter");
  await expect(message(page, text)).toBeVisible();
}

function message(page: Page, text: string) {
  return page.getByRole("region", { name: "会话消息" }).getByText(text, { exact: true });
}

test("authorized channel members exchange DataChannel messages, deduplicate presence, and recover history", async ({ browser, baseURL }) => {
  const owner = await browser.newContext({ baseURL });
  const guest = await browser.newContext({ baseURL });
  const outsider = await browser.newContext({ baseURL });
  try {
    await register(owner.request, "在线值班");
    const invited = await register(guest.request, "活动协作");
    await register(outsider.request, "外部访客");
    const created = await owner.request.post("/api/channels", { data: { name: "双会话传输" } });
    expect(created.status()).toBe(201);
    const channel = await created.json() as { id: string; threadId: string };
    const url = "/?thread=" + channel.threadId;
    const rtcUrl = "/api/channels/" + channel.id + "/rtc";
    const denied = await outsider.request.post(rtcUrl, { data: { action: "join", threadId: channel.threadId,
      peerId: "f84534ae-bcc7-4fee-b5f3-dd3ed7775218" } });
    expect(denied.status()).toBe(404);
    expect((await outsider.request.get("/api/threads/" + channel.threadId)).status()).toBe(404);
    const a = await owner.newPage();
    const b = await guest.newPage();
    await a.goto(url);
    await a.getByRole("button", { name: "邀请成员", exact: true }).click();
    await a.getByLabel("成员邮箱").fill(invited.email);
    await a.getByRole("button", { name: "发送邀请" }).click();
    await expect(a.getByText("邀请已发送。")).toBeVisible();
    await b.goto("/?view=channels");
    await b.getByRole("button", { name: "加入频道" }).click();
    await expect(a.locator("[data-rtc-open]")).toHaveAttribute("data-rtc-open", "1", { timeout: 20_000 });
    await expect(b.locator("[data-rtc-open]")).toHaveAttribute("data-rtc-open", "1");
    await expect(a.getByRole("button", { name: "频道设置", exact: true })).toContainText("2 在线");
    await send(a, "收到后端认证过的正向消息");
    await expect(b.locator("[data-rtc-received]")).toHaveAttribute("data-rtc-received", "1");
    await expect(a.locator("[data-rtc-sent]")).toHaveAttribute("data-rtc-sent", "1");
    await expect(message(b, "收到后端认证过的正向消息")).toHaveCount(1);
    await send(b, "收到后端认证过的反向消息");
    await expect(a.locator("[data-rtc-received]")).toHaveAttribute("data-rtc-received", "1");
    await expect(b.locator("[data-rtc-sent]")).toHaveAttribute("data-rtc-sent", "1");
    await expect(message(a, "收到后端认证过的反向消息")).toHaveCount(1);
    const duplicate = await guest.newPage();
    await duplicate.goto(url);
    await expect(a.locator("[data-rtc-open]")).toHaveAttribute("data-rtc-open", "2");
    await expect(a.getByRole("button", { name: "频道设置", exact: true })).toContainText("2 在线");
    await b.close();
    await duplicate.close();
    await expect(a.locator("[data-rtc-open]")).toHaveAttribute("data-rtc-open", "0", { timeout: 20_000 });
    await expect(a.getByRole("button", { name: "频道设置", exact: true })).toContainText("1 在线");
    await send(a, "这条需要从历史补齐");
    const rejoined = await guest.newPage();
    await rejoined.goto(url);
    await expect(message(rejoined, "这条需要从历史补齐")).toHaveCount(1);
    await expect(rejoined.locator("[data-rtc-open]")).toHaveAttribute("data-rtc-open", "1");
    await expect(rejoined.locator("[data-rtc-received]")).toHaveAttribute("data-rtc-received", "0");
    await expect(message(rejoined, "收到后端认证过的正向消息")).toHaveCount(1);
    const invite = a.getByRole("button", { name: "邀请成员", exact: true });
    await invite.click();
    const duplicateInvite = a.getByRole("dialog", { name: "邀请成员", exact: true });
    await duplicateInvite.getByLabel("成员邮箱").fill(invited.email);
    await duplicateInvite.getByRole("button", { name: "发送邀请", exact: true }).click();
    await expect(duplicateInvite.getByRole("alert")).toContainText("该账号已是频道成员");
    await a.keyboard.press("Escape");
    await expect(invite).toBeFocused();
    expect((await guest.request.post("/api/channels/" + channel.id, { data: { action: "delete" } })).status()).toBe(403);
    await a.getByRole("button", { name: "频道设置", exact: true }).click();
    const settings = a.getByRole("dialog", { name: "频道设置", exact: true });
    await settings.getByRole("button", { name: "编辑频道", exact: true }).click();
    const channelEditor = a.getByRole("dialog", { name: "编辑频道", exact: true });
    await channelEditor.getByLabel("频道名称").fill("已更新的双会话频道");
    await channelEditor.getByRole("button", { name: "保存频道" }).click();
    await expect(channelEditor).toHaveCount(0);
    await expect(rejoined.getByRole("heading", { level: 1, name: "已更新的双会话频道" })).toBeVisible();
    await settings.getByRole("button", { name: "删除频道", exact: true }).click();
    await a.getByRole("button", { name: "确认删除频道", exact: true }).click();
    await expect(a).toHaveURL(/view=channels/);
    await expect(rejoined).toHaveURL(/view=channels$/);
    await expect(rejoined.getByRole("textbox", { name: "消息", exact: true })).toHaveCount(0);
    await expect(rejoined.getByRole("link", { name: "已更新的双会话频道", exact: true })).toHaveCount(0);
    expect((await guest.request.get("/api/threads/" + channel.threadId)).status()).toBe(404);
    await rejoined.goto(url);
    await expect(rejoined.getByText("此会话当前不可用。", { exact: false })).toBeVisible();
    await expect(rejoined).toHaveURL(new RegExp(channel.threadId));
    await expect(rejoined.getByRole("textbox", { name: "消息", exact: true })).toHaveCount(0);
  } finally { await Promise.all([owner.close(), guest.close(), outsider.close()]); }
});
