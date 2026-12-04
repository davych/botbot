import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { BotContent, BotDocument } from "@/shared/contracts/bot-content";
import type { Publication } from "@/shared/contracts/artifacts";
import { fillMention, fixturePassword, measureTextContrast } from "./fixtures";

type Id = { id: string };
type Chat = { recent: (Id & { state: string })[]; history: { body: string; replyTaskId?: string; publication?: Publication }[] };
const evidence = process.env.BOTBOT_CONTENT_EVIDENCE;
const nameA = "栖木";
const nameB = "远山";
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

async function api<T>(context: APIRequestContext, path: string, data?: object): Promise<T> {
  const response = data ? await context.post(path, { data }) : await context.get(path);
  expect(response.ok(), path + " HTTP " + response.status()).toBe(true);
  return response.json();
}

async function person(context: APIRequestContext, name: string) {
  const email = "content-" + randomUUID() + "@example.test";
  const password = fixturePassword();
  const data = { name, email, password };
  let response = await context.post("/api/auth/sign-up/email", { data });
  if (response.status() === 429) {
    const seconds = Math.min(60, Number(response.headers()["retry-after"]) || 60);
    await new Promise(resolve => setTimeout(resolve, seconds * 1000 + 500));
    response = await context.post("/api/auth/sign-up/email", { data });
  }
  expect(response.ok(), "signup HTTP " + response.status()).toBe(true);
  const result = await response.json() as { user: Id };
  return { email, password, id: result.user.id };
}

function contentUrl(thread: string, bot: string, file?: string) {
  return "/api/bot-content?" + new URLSearchParams({ thread, bot, ...(file ? { file } : {}) });
}

async function picture(page: Page, name: string) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, name + ".png"), animations: "disabled" });
}

async function login(page: Page, account: { email: string; password: string }, width: number) {
  await page.setViewportSize({ width, height: width < 390 ? 620 : width < 768 ? 844 : 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "登录工作区" })).toBeVisible();
  await picture(page, "login-" + width);
  await page.getByLabel("邮箱").fill(account.email);
  await page.getByLabel("密码").fill(account.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "工作区" })).toBeVisible();
}

async function openFile(page: Page, name: string, bot?: string) {
  await page.getByRole("button", { name: "查看内容", exact: true }).click();
  if (bot) await page.getByRole("menuitem", { name: bot, exact: true }).click();
  await page.getByRole("button").filter({ has: page.getByText(name, { exact: true }) }).click();
}

async function checkMemoryDownload(page: Page, title: string, updatedAt: string) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" }).format(new Date(updatedAt));
  const line = `${date} · ${title} · 第 1 版`;
  await expect(page.getByRole("region", { name: "文档预览" }).getByRole("listitem").filter({ hasText: title })).toHaveText(line);
  const link = page.getByRole("link", { name: "下载 MEMORY.md" });
  await expect(link).toHaveAttribute("href", /[?&]timeZone=Asia%2FShanghai(?:&|$)/);
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("MEMORY.md");
  expect(await readFile(await download.path(), "utf8")).toContain(`- ${line}`);
}

function sendWithBot(page: Page, bot: string, prompt: string) {
  return fillMention(page, bot, prompt).then(async () => {
    const sent = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const response = await sent;
    expect(response.status()).toBe(202);
    return response.json() as Promise<{ tasks: Id[]; replyThreadId: string }>;
  });
}

async function finished(context: APIRequestContext, thread: string, task: string) {
  await expect.poll(async () => {
    const snapshot = await api<Chat>(context, "/api/threads/" + thread);
    const state = snapshot.recent.find(row => row.id === task)?.state;
    if (["failed", "cancelled", "needs_attention"].includes(state ?? "")) throw new Error("Model run ended with " + state);
    return state;
  }, { timeout: 155_000, intervals: [250, 1000, 2500] }).toBe("succeeded");
  const history = (await api<Chat>(context, "/api/threads/" + thread)).history;
  return history.find(row => row.replyTaskId === task)!;
}

test("Bot content follows the signed-in member, Bot and initiating conversation", async ({ browser, baseURL }) => {
  test.setTimeout(420_000);
  const [owner, member, outsider] = await Promise.all([
    browser.newContext({ baseURL, timezoneId: "Asia/Shanghai" }),
    browser.newContext({ baseURL, timezoneId: "Asia/Shanghai" }),
    browser.newContext({ baseURL }),
  ]);
  try {
    const [ownerAccount, memberAccount] = await Promise.all([
      person(owner.request, "林晓"), person(member.request, "乔宁"), person(outsider.request, "余舟"),
    ]);
    const settings = await api<{ demo: boolean; models: { id: string; name: string }[] }>(owner.request, "/api/bots");
    const modelName = process.env.BOTBOT_CONTENT_MODEL ?? (settings.demo ? undefined : "Codex Local");
    const modelId = settings.models.find(model => model.name === modelName)?.id;
    if (modelName) expect(modelId, modelName).toBeTruthy();
    const botA = await api<Id>(owner.request, "/api/bots", {
      name: nameA, description: "记录讨论结论和共识", soul: "你是栖木，负责记录读书会的决定。", modelId,
    });
    const botB = await api<Id>(owner.request, "/api/bots", {
      name: nameB, description: "在分享前核对细节", soul: "你是远山，负责核对时间和数字。", modelId,
    });
    const privateA = await api<Id>(owner.request, "/api/threads", { botId: botA.id, name: "周末读书会准备" });
    const privateB = await api<Id>(owner.request, "/api/threads", { botId: botA.id, name: "一月选书讨论" });
    const privateOtherBot = await api<Id>(owner.request, "/api/threads", { botId: botB.id, name: "核对活动信息" });
    const room = await api<Id & { threadId: string }>(owner.request, "/api/channels", { name: "读书会" });
    const otherRoom = await api<Id & { threadId: string }>(owner.request, "/api/channels", { name: "志愿者值班" });
    for (const [channel, bot] of [[room, botA], [room, botB], [otherRoom, botA]]) {
      await api(owner.request, "/api/channels/" + channel.id, { action: "bind", botId: bot.id });
    }
    await api(owner.request, "/api/channels/" + room.id, { action: "invite", email: memberAccount.email });
    const { invites: [invitation] } = await api<{ invites: Id[] }>(member.request, "/api/workspace");
    await api(member.request, "/api/channels/invitations", { id: invitation.id, accept: true });

    for (const file of ["MEMORY.md", "SOUL.md"]) {
      for (const suffix of ["", "&download=1", "&draft=1", "&draft=1&download=1"]) {
        expect((await outsider.request.get(contentUrl(room.threadId, botA.id, file) + suffix)).status()).toBe(404);
        expect((await member.request.get(contentUrl(privateA.id, botA.id, file) + suffix)).status()).toBe(404);
      }
      expect((await member.request.get(contentUrl(otherRoom.threadId, botA.id, file))).status()).toBe(404);
      expect((await owner.request.get(contentUrl(privateA.id, botB.id, file))).status()).toBe(404);
    }
    expect((await outsider.request.get(contentUrl(room.threadId, botB.id))).status()).toBe(404);
    const [ownerSoul, memberSoul, secondSoul] = await Promise.all([
      api<BotDocument>(owner.request, contentUrl(room.threadId, botA.id, "SOUL.md")),
      api<BotDocument>(member.request, contentUrl(room.threadId, botA.id, "SOUL.md") + "&userId=" + ownerAccount.id + "&role=owner"),
      api<BotDocument>(member.request, contentUrl(room.threadId, botB.id, "SOUL.md")),
    ]);
    expect(ownerSoul).toMatchObject({ role: "owner", context: "读书会" });
    expect(ownerSoul.markdown).toContain("与频道创建者协作");
    expect(memberSoul.role).toBe("member");
    expect(memberSoul.markdown).toContain("与频道成员协作");
    expect(secondSoul.markdown).toContain("核对时间和数字");
    expect(secondSoul.markdown).not.toContain("记录读书会的决定");
    for (const path of ["/api/memories", "/api/workspace/work", "/api/threads/" + room.threadId + "/search",
      "/api/threads/" + room.threadId + "/collaboration", "/api/tasks/" + randomUUID() + "/drafts"]) {
      expect((await owner.request.get(path)).status()).toBe(404);
    }

    const signOut = await owner.request.post("/api/auth/sign-out", { headers: { Origin: new URL(baseURL!).origin } });
    expect(signOut.ok()).toBe(true);
    const page = await owner.newPage();
    await login(page, ownerAccount, 1440);
    const nav = page.getByRole("navigation", { name: "工作区" });
    await nav.getByRole("link", { name: nameA, exact: true }).click();
    await nav.getByRole("button", { name: "周末读书会准备", exact: true }).click();
    await expect(page.getByRole("heading", { name: "周末读书会准备", exact: true })).toBeVisible();
    await nav.getByRole("button", { name: "新建对话", exact: true }).click();
    await expect(page.getByText("新对话", { exact: true }).first()).toBeVisible();
    await openFile(page, "MEMORY.md");
    await expect(page.getByText("当前场景还没有交付记录。")).toBeVisible();
    await page.getByRole("button", { name: "关闭内容" }).click();
    await nav.getByRole("button", { name: "一月选书讨论", exact: true }).click();
    await expect(page.getByRole("heading", { name: "一月选书讨论", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "消息", exact: true }).fill("我们定在周六下午三点读书。用一句话确认。");
    const send = page.getByRole("button", { name: "发送", exact: true });
    await expect(send).toBeEnabled();
    const privateRequest = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");
    await send.click();
    const [privateRun] = (await (await privateRequest).json()).tasks;
    const text = await finished(owner.request, privateB.id, privateRun.id);
    expect(text.body.length).toBeGreaterThan(0);
    await expect(page.locator('[data-task-id="' + privateRun.id + '"] [data-aui-quote-selectable]').first()).toBeVisible();
    await picture(page, "private-desktop");
    await page.getByRole("button", { name: "账号和设置" }).click();
    await page.getByRole("menuitem", { name: "我的 Bot", exact: true }).click();
    await expect(page.getByRole("heading", { name: "我的 Bot", level: 1 })).toBeVisible();
    await picture(page, "bot-settings-desktop");

    const runId = randomUUID();
    const start = owner.request.post("/api/ag-ui", {
      headers: { Accept: "text/event-stream" },
      timeout: 155_000,
      data: { threadId: privateOtherBot.id, runId, state: {}, context: [], tools: [],
        messages: [{ role: "user", id: runId, content: settings.demo && !modelName ? "请生成 Markdown 文档作为活动通知。"
          : "请制作一份可下载的 Markdown 文件「物料核对单」，正文只列出读书会所需的白板和白板笔。" }],
      },
    });

    await nav.getByRole("link", { name: "读书会", exact: true }).click();
    await expect(page.getByRole("heading", { name: "读书会", exact: true })).toBeVisible();
    await openFile(page, "SOUL.md", nameB);
    await expect(page.getByText("你是远山，负责核对时间和数字。")).toBeVisible();
    await picture(page, "soul-desktop");
    await page.getByRole("button", { name: "关闭内容" }).click();
    await fillMention(page, nameA, "选中当前 Bot 的草稿");
    await openFile(page, "SOUL.md");
    await expect(page.getByText("你是栖木，负责记录读书会的决定。")).toBeVisible();
    await page.getByRole("button", { name: "关闭内容" }).click();
    await page.getByRole("textbox", { name: "消息", exact: true }).fill("");
    const sent = await sendWithBot(page, nameA, settings.demo && !modelName ? "请生成 Markdown 文档作为活动通知。"
      : "请整理一份可下载的 Markdown 文件，标题用「周六读书会通知」。我们星期六下午三点在社区阅览室集合。");
    await nav.getByRole("link", { name: "志愿者值班", exact: true }).click();
    await expect(page.getByRole("heading", { name: "志愿者值班", exact: true })).toBeVisible();
    const first = (await finished(owner.request, sent.replyThreadId, sent.tasks[0].id)).publication!;
    expect(first?.versionId).toBeTruthy();
    const otherFiles = await api<BotContent>(owner.request, contentUrl(otherRoom.threadId, botA.id));
    expect(otherFiles.artifacts).toHaveLength(0);
    const memberPage = await member.newPage();
    await memberPage.goto("/?thread=" + room.threadId);
    const secondRun = await sendWithBot(memberPage, nameA, settings.demo && !modelName ? "请把周末读书会会议纪要整理成 Markdown 文档。"
      : "请写一份可下载的 Markdown，题为「图书归还提示」。告诉大家周五前把书还到社区阅览室。");
    const second = (await finished(member.request, secondRun.replyThreadId, secondRun.tasks[0].id)).publication!;
    expect(second?.versionId).toBeTruthy();
    await openFile(memberPage, "MEMORY.md", nameA);
    await expect(memberPage.getByText("频道成员发起的文件", { exact: false })).toBeVisible();
    const memberFiles = await api<BotContent>(member.request, contentUrl(room.threadId, botA.id));
    await checkMemoryDownload(memberPage, second.title, memberFiles.artifacts.find(row => row.id === second.id)!.updatedAt);
    await picture(memberPage, "member-memory-desktop");

    const streamed = await start;
    const frames = await streamed.text();
    expect(streamed.headers()["content-type"]).toContain("text/event-stream");
    for (const type of ["RUN_STARTED", "TEXT_MESSAGE_CONTENT", "RUN_FINISHED"]) expect(frames).toContain(type);
    const privateItem = (await finished(owner.request, privateOtherBot.id, streamed.headers()["x-botbot-task-id"])).publication!;
    expect(privateItem.versionId).toBeTruthy();
    const privateFiles = await api<BotContent>(owner.request, contentUrl(privateOtherBot.id, botB.id));
    expect(privateFiles.artifacts[0]).toMatchObject({ id: privateItem.id });
    await page.goto("/?thread=" + privateOtherBot.id);
    await openFile(page, "MEMORY.md");
    await checkMemoryDownload(page, privateItem.title, privateFiles.artifacts[0].updatedAt);
    const privateDownload = "/api/artifacts/" + privateItem.id + "/download?version=" + privateItem.versionId;
    expect((await owner.request.get(privateDownload)).status()).toBe(200);
    expect((await member.request.get(privateDownload)).status()).toBe(404);
    expect((await owner.request.get(privateDownload + "&thread=" + room.threadId + "&bot=" + botB.id)).status()).toBe(404);
    const firstMemory = contentUrl(room.threadId, botA.id, "MEMORY.md");
    for (const [actor, wanted, unwanted] of [[owner.request, first, second], [member.request, second, first]] as const) {
      const work = await api<BotDocument>(actor, firstMemory);
      expect(work.markdown).toContain(wanted.title);
      if (wanted.title !== unwanted.title) expect(work.markdown).not.toContain(unwanted.title);
      const download = await actor.get(firstMemory + "&download=1");
      expect(download.headers()["content-disposition"]).toContain("MEMORY.md");
      expect(await download.text()).toBe(work.markdown);
      const listing = await api<BotContent>(actor, contentUrl(room.threadId, botA.id));
      expect(listing.artifacts.map(row => row.id)).toEqual(expect.arrayContaining([first.id, second.id]));
    }
    expect((await api<BotContent>(member.request, contentUrl(room.threadId, botB.id))).artifacts).toHaveLength(0);
    expect((await api<BotContent>(owner.request, contentUrl(privateB.id, botA.id))).artifacts).toHaveLength(0);

    const version = "version=" + first.versionId;
    const direct = "/api/artifacts/" + first.id + "?" + version;
    const download = "/api/artifacts/" + first.id + "/download?" + version;
    for (const path of [direct, download]) {
      expect((await member.request.get(path)).status()).toBe(200);
      expect((await outsider.request.get(path)).status()).toBe(404);
      expect((await owner.request.get(path + "&thread=" + otherRoom.threadId + "&bot=" + botA.id)).status()).toBe(404);
      expect((await owner.request.get(path + "&thread=" + room.threadId + "&bot=" + botB.id)).status()).toBe(404);
      expect((await owner.request.get(path + "&thread=" + privateA.id + "&bot=" + botA.id)).status()).toBe(404);
    }
    expect((await outsider.request.get("/artifacts/" + first.id + "?" + version)).status()).toBe(404);

    await page.goto("/?thread=" + room.threadId + "&reply=" + sent.replyThreadId);
    const reply = page.getByRole("region", { name: "回复线程", exact: true });
    await expect(reply.getByTestId("artifact-card").filter({ hasText: first.title })).toBeVisible();
    await openFile(page, first.title);
    await expect(page.getByRole("region", { name: "预览内容" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "版本" })).toHaveValue(first.versionId);
    const downloadable = page.getByRole("link", { name: /下载 Markdown/ });
    const [downloaded] = await Promise.all([page.waitForEvent("download"), downloadable.click()]);
    expect(downloaded.suggestedFilename()).toMatch(/\.md$/);
    const bytes = await (await owner.request.get(download)).body();
    await page.reload();
    await expect(page.getByRole("combobox", { name: "版本" })).toHaveValue(first.versionId);
    expect(await (await owner.request.get(download)).body()).toEqual(bytes);
    await picture(page, "reply-file-desktop");
    await page.getByRole("button", { name: "返回内容列表" }).click();
    await picture(page, "content-desktop");

    for (const width of [320, 390]) {
      const mobile = await browser.newContext({ baseURL, isMobile: true, hasTouch: true });
      try {
        const phone = await mobile.newPage();
        await login(phone, ownerAccount, width);
        await picture(phone, "navigation-" + width);
        await phone.getByRole("link", { name: nameA, exact: true }).click();
        await expect(phone.getByRole("textbox", { name: "消息", exact: true })).toBeVisible();
        await phone.goBack();
        await expect(phone.getByRole("navigation", { name: "工作区" })).toBeVisible();
        await phone.getByRole("link", { name: "读书会", exact: true }).click();
        await expect(phone.getByRole("heading", { name: "读书会", exact: true })).toBeVisible();
        const field = phone.getByRole("textbox", { name: "消息", exact: true });
        await field.fill("草稿：下次请带上书。");
        const before = await measureTextContrast(phone.getByRole("heading", { name: "读书会", exact: true }));
        expect(before.contrast).toBeGreaterThan(4.5);
        await picture(phone, "channel-" + width);
        await openFile(phone, "MEMORY.md", nameA);
        await expect(phone.getByText("频道创建者发起的文件", { exact: false })).toBeVisible();
        await picture(phone, "memory-" + width);
        await phone.goBack();
        await expect(field).toHaveValue("草稿：下次请带上书。");
        const send = phone.getByRole("button", { name: "发送", exact: true });
        await expect(send).toBeEnabled();
        const box = await send.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        await send.click();
        await expect(phone.getByRole("region", { name: "会话消息" }).getByText("草稿：下次请带上书。", { exact: true }).last()).toBeVisible();
        await expect(field).toHaveValue("");
        for (const label of ["待处理", "个人记忆", "搜索历史", "搜索 Bot", "会话详情", "协作任务", "加入队列"]) {
          await expect(phone.getByRole("button", { name: label, exact: true })).toHaveCount(0);
        }
      } finally { await mobile.close(); }
    }
    await api(owner.request, "/api/channels/" + room.id, { action: "remove-member", userId: memberAccount.id });
    expect((await member.request.get(firstMemory + "&timeZone=Asia%2FShanghai&download=1")).status()).toBe(404);
    expect((await member.request.get(download)).status()).toBe(404);
  } finally { await Promise.all([owner.close(), member.close(), outsider.close()]); }
});

test("channel replies keep AG-UI tool decisions and cancellation inside chat", async ({ browser, baseURL }) => {
  const origin = process.env.BOTBOT_CONTENT_APPROVAL_ORIGIN;
  test.skip(!origin, "Requires the existing HTTPS model and MCP fixture");
  test.setTimeout(135_000);
  const [owner, member] = await Promise.all([browser.newContext({ baseURL }), browser.newContext({ baseURL })]);
  try {
    await person(owner.request, "顾然");
    const guest = await person(member.request, "程悦");
    const { models } = await api<{ models: { id: string; name: string }[] }>(owner.request, "/api/bots");
    const modelName = process.env.BOTBOT_CONTENT_APPROVAL_MODEL ?? "BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型";
    const model = models.find(row => row.name === modelName);
    expect(model, "existing policy-approved fixture model").toBeTruthy();
    const bot = await api<Id>(owner.request, "/api/bots", { name: "值班助手", soul: "核对合成值班表。", modelId: model!.id });
    const room = await api<Id & { threadId: string }>(owner.request, "/api/channels", { name: "志愿者值班" });
    await api(owner.request, "/api/channels/" + room.id, { action: "bind", botId: bot.id });
    await api(owner.request, "/api/channels/" + room.id, { action: "invite", email: guest.email });
    const { invites: [invitation] } = await api<{ invites: Id[] }>(member.request, "/api/workspace");
    await api(member.request, "/api/channels/invitations", { id: invitation.id, accept: true });
    const connection = await api<Id>(owner.request, "/api/mcp", {
      name: "合成值班记录", scope: "channel", channelId: room.id, url: origin + "/mcp", enabled: true, allowRead: true,
    });
    const page = await owner.newPage();
    const seed = randomUUID().slice(0, 8);
    for (const approved of [true, false]) {
      const recordId = "chat-" + seed + (approved ? "-allow" : "-deny");
      await page.setViewportSize({ width: approved ? 390 : 320, height: 844 });
      await page.goto("/?thread=" + room.threadId);
      const sent = await sendWithBot(page, "值班助手", "/ai-fixture mcp-write " + recordId);
      await page.locator('[data-reply-id="' + sent.replyThreadId + '"]').click();
      const approvalButton = page.getByRole("button", { name: approved ? "批准执行" : "拒绝", exact: true });
      await expect(approvalButton).toBeVisible({ timeout: 30_000 });
      const [approval] = await api<Id[]>(owner.request, "/api/tasks/" + sent.tasks[0].id + "/approvals");
      const unauthorized = await member.request.post("/api/ag-ui", {
        data: { threadId: sent.replyThreadId, runId: randomUUID(), messages: [], tools: [], state: {}, context: [],
          resume: [{ interruptId: approval.id, status: "resolved", payload: { approved: true } }] },
      });
      expect(unauthorized.status()).toBe(404);
      await approvalButton.scrollIntoViewIfNeeded();
      await picture(page, "approval-" + (approved ? "390" : "320"));
      const resumed = page.waitForRequest(request => request.url().endsWith("/api/ag-ui") && request.postDataJSON()?.resume?.length);
      await approvalButton.click();
      expect((await resumed).postDataJSON().resume[0]).toMatchObject({ interruptId: approval.id, payload: { approved } });
      const response = await finished(owner.request, sent.replyThreadId, sent.tasks[0].id);
      expect(response.body).toContain(approved ? "AI_R1_WRITE_OK_V1" : "远程操作未执行");
      const state = await api<{ preview: string }>(owner.request, "/api/mcp", { action: "test", id: connection.id,
        tool: { name: "lookup_round1_record", input: { recordId } } });
      expect(JSON.parse(state.preview).marked).toBe(approved);
    }
    await page.goto("/?thread=" + room.threadId);
    const sent = await sendWithBot(page, "值班助手", "/ai-fixture slow");
    await page.locator('[data-reply-id="' + sent.replyThreadId + '"]').click();
    await expect(page.getByText("公开推理摘要", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "停止生成", exact: true }).click();
    await expect(page.getByText("已停止生成", { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息", exact: true })).toBeVisible();
  } finally { await Promise.all([owner.close(), member.close()]); }
});

test("scoped preview and download reuse the CSV and PowerPoint renderers", async ({ page }) => {
  test.skip(process.env.BOTBOT_CONTENT_FORMAT_FIXTURE !== "1", "Requires the isolated demo Worker and private object storage");
  test.setTimeout(155_000);
  await person(page.request, "文件格式验收");
  const bot = await api<Id>(page.request, "/api/bots", { name: "活动助理", soul: "整理合成活动资料。" });
  const thread = await api<Id>(page.request, "/api/threads", { botId: bot.id, name: "活动资料" });
  await page.goto("/?thread=" + thread.id);
  for (const [prompt, kind] of [["请制作预算表格，场地 320 元，材料 240 元。", "table"],
    ["请做 3 页活动提案幻灯片，保留 28 人和 90 分钟。", "slide_deck"]]) {
    const submission = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");
    await page.getByRole("textbox", { name: "消息", exact: true }).fill(prompt);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const [task] = (await (await submission).json()).tasks;
    const item = (await finished(page.request, thread.id, task.id)).publication!;
    expect(item).toMatchObject({ kind });
    await openFile(page, item.title);
    await expect(page.getByRole("region", { name: kind === "table" ? "表格数据" : "幻灯片画布" })).toBeVisible();
    const file = await page.request.get("/api/artifacts/" + item.id + "/download?" + new URLSearchParams({
      thread: thread.id, bot: bot.id, version: item.versionId,
    }));
    expect(file.status()).toBe(200);
    if (kind === "table") expect(await file.text()).toContain("320");
    else expect((await file.body()).subarray(0, 2).toString()).toBe("PK");
    await picture(page, kind === "table" ? "fixture-table" : "fixture-slides");
    await page.getByRole("button", { name: "关闭内容" }).click();
  }
});
