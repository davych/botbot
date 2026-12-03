import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { adminContext, configureStorage, register } from "./fixtures";

test("two members share authors, messages and preview versions until removal", async ({ browser, context, page }) => {
  const guest = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL ?? "http://localhost:5300" });
  const admin = await adminContext(browser);
  try {
    const alice = await register(context.request, "林晨");
    const bob = await register(guest.request, "余笙");
    await configureStorage(admin.request, "频道验收 MinIO", "channel/" + randomUUID());
    const own = await context.request.post("/api/bots", { data: { name: "协作助手", description: "整理频道内的共创活动。" } });
    expect(own.status()).toBe(201);
    const privateBot = await own.json();
    const system = await admin.request.post("/api/bots", { data: {
      name: "公共资料助手", kind: "system", published: true, description: "帮助整理公开主题的资料。",
    } });
    expect(system.status()).toBe(201);
    const systemBot = await system.json();
    const newChannel = await context.request.post("/api/channels", { data: { name: "社区共创", description: "讨论社区活动安排" } });
    expect(newChannel.status()).toBe(201);
    const channel = await newChannel.json();
    const path = "/api/channels/" + channel.id;
    for (const botId of [privateBot.id, systemBot.id]) {
      expect((await context.request.post(path, { data: { action: "bind", botId } })).status()).toBe(200);
    }
    await page.goto("/?thread=" + channel.threadId);
    await expect(page.getByRole("heading", { name: "社区共创" })).toBeVisible();
    await page.getByRole("button", { name: "邀请成员" }).click();
    await page.getByLabel("成员邮箱").fill(bob.email);
    await page.getByRole("button", { name: "发送邀请" }).click();
    await expect(page.getByText("邀请已发送。")).toBeVisible();
    const guestPage = await guest.newPage();
    await guestPage.goto("/");
    await guestPage.getByRole("link", { name: /^频道(?:\s|$)/ }).click();
    await guestPage.getByRole("button", { name: "加入频道" }).click();
    await expect(guestPage.getByRole("heading", { name: "社区共创" })).toBeVisible();
    expect((await guest.request.get("/api/bots?id=" + privateBot.id)).status()).toBe(404);
    expect((await guest.request.post("/api/threads", { data: { botId: privateBot.id } })).status()).toBe(404);
    const guestOwn = await (await guest.request.post("/api/channels", { data: { name: "其他频道" } })).json();
    expect((await guest.request.post("/api/channels/" + guestOwn.id, { data: { action: "bind", botId: privateBot.id } })).status()).toBe(404);

    const mention = guestPage.getByRole("button", { name: "@协作助手", exact: true });
    await mention.focus();
    await mention.press("Space");
    await expect(mention).toHaveAttribute("aria-pressed", "true");
    const secondMention = guestPage.getByRole("button", { name: "@公共资料助手", exact: true });
    await secondMention.press("Space");
    await expect(secondMention).toHaveAttribute("aria-pressed", "true");
    await expect(mention).toHaveAttribute("aria-pressed", "true");
    await secondMention.press("Space");
    await guestPage.getByRole("textbox", { name: "消息" }).fill("请把周六讨论整理成三项行动。");
    await guestPage.getByRole("button", { name: "发送", exact: true }).click();
    const mainUrl = "/api/threads/" + channel.threadId;
    const invented = await guest.request.post(mainUrl + "/messages", { data: {
      clientId: randomUUID(), text: "普通消息会交给协作助手本人查看，邮箱 contact@协作助手.com", botIds: [privateBot.id],
    } });
    expect((await invented.json()).tasks).toEqual([]);
    expect((await guest.request.post("/api/threads", { data: { channelId: channel.id } })).status()).toBe(409);
    const firstParent = page.getByRole("region", { name: "会话消息" }).locator("[data-message-id]").filter({ hasText: "三项行动" });
    const linkToReply = firstParent.locator("[data-reply-id]");
    await expect(linkToReply).toBeVisible();
    const firstChild = await linkToReply.getAttribute("data-reply-id");
    expect(firstChild).toBeTruthy();
    const snapshotUrl = "/api/threads/" + firstChild;
    await expect.poll(async () => {
      const snapshot = await (await context.request.get(snapshotUrl)).json();
      return snapshot.recent[0]?.state;
    }, { timeout: 20_000 }).toBe("succeeded");
    const a = await (await context.request.get(snapshotUrl)).json();
    const b = await (await guest.request.get(snapshotUrl)).json();
    expect(a.history).toEqual(b.history);
    expect(a.recent).toEqual(b.recent);
    expect(a.history.map((message: { authorName: string }) => message.authorName)).toEqual(["余笙", "协作助手"]);
    expect((await (await context.request.get(mainUrl)).json()).history.map((message: { role: string }) => message.role)).toEqual(["user", "user"]);
    await expect(page.locator("[data-message-id='" + a.history[1].id + "']")).toHaveCount(0);
    await linkToReply.click();
    const panel = page.getByRole("region", { name: "回复线程", exact: true });
    await expect(panel.locator("[data-message-id='" + a.history[1].id + "']")).toBeVisible();
    await expect(panel.getByRole("button", { name: "上一分支", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(panel.locator("[data-message-id='" + a.history[1].id + "']")).toBeVisible();
    await expect(page).toHaveURL(new RegExp("reply=" + firstChild));
    await panel.getByRole("button", { name: "关闭回复线程" }).click();
    await expect(linkToReply).toBeFocused();

    await mention.click();
    await guestPage.getByRole("textbox", { name: "消息" }).fill("写一份周六 14:00 在社区教室集合的通知。");
    await guestPage.getByRole("button", { name: "发送", exact: true }).click();
    await guestPage.getByRole("region", { name: "会话消息" }).locator("[data-message-id]").filter({ hasText: "社区教室集合" })
      .locator("[data-reply-id]").click();
    const guestReply = guestPage.getByRole("region", { name: "回复线程", exact: true });
    await page.getByRole("region", { name: "会话消息" }).locator("[data-message-id]").filter({ hasText: "社区教室集合" })
      .locator("[data-reply-id]").click();
    const ownerReply = page.getByRole("region", { name: "回复线程", exact: true });
    await expect(ownerReply).toHaveAttribute("data-rtc-open", "1", { timeout: 20_000 });
    const card = guestReply.getByTestId("artifact-card").getByRole("link", { name: /预览 活动通知/ });
    await expect(card).toBeVisible({ timeout: 35_000 });
    const link = (await card.getAttribute("href"))!;
    const item = (await (await context.request.get(mainUrl)).json()).artifacts[0];
    await expect(guestPage.locator("a[href='" + link + "']")).toBeVisible();
    expect((await guest.request.get("/api/artifacts/" + item.id)).status()).toBe(200);
    const download = "/api/artifacts/" + item.id + "/download?version=" + item.versionId;
    expect((await guest.request.get(download)).status()).toBe(200);
    const revised = await (await guest.request.post(mainUrl + "/messages", { data: {
      clientId: randomUUID(), text: "@协作助手 修订活动通知，集合时间改为 15:00。",
      options: { baseVersionId: item.versionId },
    } })).json();
    expect(revised.replyThreadId).toBeTruthy();
    await expect.poll(async () => {
      const state = await (await guest.request.get(mainUrl)).json();
      return state.artifacts.find((artifact: { id: string }) => artifact.id === item.id)?.version;
    }, { timeout: 25_000 }).toBe(2);
    expect((await guest.request.get(download)).status()).toBe(200);

    const duplicateTargets = { clientId: randomUUID(), text: "@公共资料助手 @协作助手 核对目标去重。",
      botIds: [systemBot.id, systemBot.id, privateBot.id] };
    const sendUrl = mainUrl + "/messages";
    const [first, again] = await Promise.all([
      guest.request.post(sendUrl, { data: duplicateTargets }), guest.request.post(sendUrl, { data: duplicateTargets }),
    ]);
    const one = await first.json();
    const two = await again.json();
    expect(one.tasks).toHaveLength(2);
    expect(two.replyThreadId).toBe(one.replyThreadId);
    expect(one.tasks.map((row: { threadId: string }) => row.threadId)).toEqual([one.replyThreadId, one.replyThreadId]);
    expect(two.tasks.map((row: { id: string }) => row.id).sort()).toEqual(one.tasks.map((row: { id: string }) => row.id).sort());
    await guestReply.getByRole("textbox", { name: "消息" }).fill("收到，明天再跟进。");
    await guestReply.getByRole("textbox", { name: "消息" }).press("Enter");
    await expect(guestReply.getByText("收到，明天再跟进。", { exact: true })).toBeVisible();
    await expect(ownerReply).toHaveAttribute("data-rtc-received", "1");
    await expect(ownerReply.getByText("收到，明天再跟进。", { exact: true })).toHaveCount(1);
    await guestPage.setViewportSize({ width: 390, height: 844 });
    await expect(guestPage.getByRole("region", { name: "会话消息", exact: true })).toBeHidden();
    await card.click();
    await expect(guestPage.getByRole("dialog", { name: "活动通知" })).toBeVisible();
    expect((await context.request.post(path, { data: { action: "remove-member", userId: bob.user.id } })).status()).toBe(200);
    await expect(guestPage.getByRole("alert").filter({ hasText: "访问权限" })).toBeVisible();
    await expect(guestPage.getByRole("article", { name: "文档预览" })).toHaveCount(0);
    const [thread, task, artifact] = await Promise.all([
      guest.request.get(snapshotUrl), guest.request.get("/api/tasks/" + a.recent[0].id + "/events"), guest.request.get("/api/artifacts/" + item.id),
    ]);
    expect([thread.status(), task.status(), artifact.status()]).toEqual([404, 404, 404]);
    expect((await guest.request.post(path + "/rtc", { data: { action: "join", peerId: randomUUID(), threadId: firstChild } })).status()).toBe(404);
    expect((await guest.request.get(download)).status()).toBe(404);
    expect(a.thread.ownerId).toBeNull();
    expect(alice.user.id).not.toBe(bob.user.id);
  } finally { await guest.close(); await admin.close(); }
});
