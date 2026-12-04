import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { fixturePassword, register } from "./fixtures";

test.skip(process.env.BOTBOT_ISOLATED_WORKSPACE !== "true", "Requires an isolated stack with a configured model");

type Bot = { id: string; name: string; avatarUrl?: string };
type Room = { id: string; threadId: string; unread?: boolean };
type Id = { id: string };
const path = (id: string) => "/?thread=" + id;
const nav = (page: Page) => page.getByRole("navigation", { name: "工作区" });
const threadRow = (page: Page, id: string) => nav(page).locator(`[data-thread-id="${id}"]`);
const channelRow = (page: Page, id: string) => nav(page).locator(`a[href="${path(id)}"]`);

async function api<T>(request: APIRequestContext, endpoint: string, data?: object): Promise<T> {
  const response = data ? await request.post(endpoint, { data }) : await request.get(endpoint);
  expect(response.ok(), endpoint + " HTTP " + response.status()).toBeTruthy();
  return response.json();
}

async function picture(page: Page, name: string) {
  const directory = process.env.BOTBOT_AI_EVIDENCE;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled" });
}

async function send(request: APIRequestContext, threadId: string, content: string) {
  const id = randomUUID();
  return api<{ message: Id; tasks: Id[] }>(request, "/api/ag-ui", {
    threadId, runId: id, state: {}, tools: [], context: [], messages: [{ id, role: "user", content }],
  });
}

test("creates Bots with a built-in icon or validated image and displays both after reload", async ({ page }) => {
  await register(page.request, "头像验收");
  await page.goto("/?view=bots");
  const dialog = page.getByRole("dialog");
  const create = () => page.getByRole("button", { name: "创建 Bot", exact: true }).click();
  const fill = async (name: string) => {
    await dialog.getByLabel("Bot 名称").fill(name);
    const { models } = await api<{ models: Id[] }>(page.request, "/api/bots");
    await dialog.getByRole("combobox", { name: "模型", exact: true }).selectOption(models[0].id);
  };
  const save = async () => {
    await dialog.getByRole("button", { name: "创建 Bot", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await create();
  await fill("指南针助手");
  await dialog.getByRole("button", { name: "指南针", exact: true }).click();
  await dialog.getByRole("textbox", { name: "SOUL.md", exact: true }).fill("# 行为\n\n用简体中文回答。");
  await expect(dialog.getByRole("textbox", { name: /HTTP|能力|语气/ })).toHaveCount(0);
  await picture(page, "bot-create-desktop");
  await save();

  await page.setViewportSize({ width: 390, height: 844 });
  await create();
  await fill("上传头像助手");
  const input = dialog.getByLabel("选择头像图片");
  await input.setInputFiles({ name: "假头像.png", mimeType: "image/png", buffer: Buffer.from("<svg></svg>") });
  await dialog.getByRole("button", { name: "创建 Bot", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("请选择静态 PNG、JPEG 或 WebP 图片。");
  await input.setInputFiles({ name: "纸鸢.png", mimeType: "image/png", buffer: await readFile("docs/fixtures/round2/a/sample.png") });
  await picture(page, "bot-upload-390");
  await save();
  await page.reload();
  await expect(page.getByRole("article", { name: "指南针助手" }).locator("svg.lucide-compass")).toBeVisible();
  const image = page.getByRole("article", { name: "上传头像助手" }).locator("img");
  await expect(image).toHaveAttribute("src", /^data:image\/webp;base64,/);
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(96);
  await expect(page.getByRole("article", { name: "上传头像助手" })).toBeInViewport();
  await picture(page, "bot-list-390");
});

test("keeps groups, workspace shell and read state across independent clients", async ({ page, browser, baseURL }) => {
  const password = fixturePassword();
  const owner = await register(page.request, "接收端", { password });
  const sameUser = await browser.newContext({ baseURL });
  const guest = await browser.newContext({ baseURL });
  try {
    await api(sameUser.request, "/api/auth/sign-in/email", { email: owner.email, password });
    const member = await register(guest.request, "发送端");
    const { models } = await api<{ models: (Id & { name: string })[] }>(page.request, "/api/bots");
    const modelId = models.find(row => row.name.includes("公开摘要"))!.id;
    const bot = await api<Bot>(page.request, "/api/bots", { name: "导航助手", modelId });
    const first = await api<Id>(page.request, "/api/threads", { botId: bot.id, name: "第一段私聊" });
    const second = await api<Id>(page.request, "/api/threads", { botId: bot.id, name: "第二段私聊" });
    const channel = await api<Room>(page.request, "/api/channels", { name: "收件验收频道" });
    await api(page.request, "/api/channels/" + channel.id, { action: "invite", email: member.email });
    const { invites: [invitation] } = await api<{ invites: Id[] }>(guest.request, "/api/workspace?navigation=1");
    await api(guest.request, "/api/channels/invitations", { id: invitation.id, accept: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path(first.id));
    await expect(page.getByRole("heading", { name: "第一段私聊" })).toBeVisible();
    const group = page.getByRole("button", { name: /^折叠 导航助手/ });
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("textbox", { name: "消息", exact: true }).fill("保留这段草稿");

    let serverNavigations = 0;
    page.on("request", request => { if (new URL(request.url()).searchParams.has("_rsc")) serverNavigations++; });
    await page.locator(".workspace-rail").evaluate(element => element.setAttribute("data-test-shell", "persist"));
    await threadRow(page, second.id).getByRole("button", { name: "第二段私聊", exact: true }).click();
    await expect(page.getByRole("heading", { name: "第二段私聊" })).toBeFocused();

    await send(sameUser.request, first.id, "/ai-fixture no-summary");
    await expect(threadRow(page, first.id).locator("[data-unread]")).toBeVisible();
    const otherPage = await sameUser.newPage();
    await otherPage.goto("/?view=chats");
    const unread = async () => (await api<{ threads: (Id & { unreadSeq?: number })[] }>(sameUser.request, "/api/workspace?navigation=1"))
      .threads.find(row => row.id === first.id)?.unreadSeq ?? 0;
    expect(await unread()).toBeGreaterThan(0);
    await page.reload();
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await expect(threadRow(page, first.id).locator("[data-unread]")).toBeVisible();
    await picture(page, "sidebar-unread-desktop");
    await threadRow(page, first.id).getByRole("button", { name: "第一段私聊", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "消息", exact: true })).toHaveValue("保留这段草稿");
    await expect.poll(unread).toBe(0);
    await expect(threadRow(page, first.id).locator("[data-unread]")).toHaveCount(0);

    const a = await send(guest.request, channel.threadId, "跨客户端消息甲");
    await send(guest.request, channel.threadId, "跨客户端消息乙");
    await expect(channelRow(page, channel.threadId).locator("[data-unread]")).toBeVisible();
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await page.locator(".workspace-rail").evaluate(element => element.setAttribute("data-test-shell", "persist"));
    await channelRow(page, channel.threadId).click();
    await expect(page.getByRole("heading", { name: "收件验收频道" })).toBeFocused();
    await expect(page.getByText("跨客户端消息乙", { exact: true })).toBeVisible();
    await expect(channelRow(page, channel.threadId).locator("[data-unread]")).toHaveCount(0);
    await expect(group).toHaveAttribute("aria-expanded", "true");
    expect(await page.locator(".workspace-rail").getAttribute("data-test-shell")).toBe("persist");
    const child = await api<Id>(guest.request, `/api/threads/${channel.threadId}/replies`, { messageId: a.message.id });
    await send(guest.request, child.id, "来自回复线程");
    const reply = page.locator(`[data-reply-id="${child.id}"]`);
    await expect(reply.getByText("未读", { exact: true })).toBeVisible();
    await reply.click();
    await expect(page.getByText("来自回复线程", { exact: true })).toBeVisible();
    await expect(channelRow(page, channel.threadId).locator("[data-unread]")).toHaveCount(0);
    await send(page.request, channel.threadId, "发送端自己的消息");
    await expect.poll(async () => (await api<{ channels: Room[] }>(sameUser.request, "/api/workspace?navigation=1"))
      .channels.find(row => row.id === channel.id)?.unread).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("region", { name: "回复线程", exact: true }).getByRole("button", { name: "关闭回复线程" }).click();
    await page.getByRole("button", { name: "返回对话列表" }).click();
    await expect(group).toBeVisible();
    await group.click();
    const collapsed = page.getByRole("button", { name: /^展开 导航助手/ });
    await expect(collapsed).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    await expect(collapsed).toHaveAttribute("aria-expanded", "false");
    await collapsed.click();
    await picture(page, "sidebar-390");
    await page.getByRole("link", { name: "新建 Bot", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "创建 Bot" })).toBeVisible();
    await expect(page.locator(".workspace-surface")).toHaveCSS("animation-name", "none");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(page.getByRole("button", { name: "创建 Bot", exact: true })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(serverNavigations).toBe(0);
  } finally {
    await Promise.all([sameUser.close(), guest.close()]);
  }
});
