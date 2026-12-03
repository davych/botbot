import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { Execution, TaskState } from "@/shared/contracts/activity";
import type { Publication } from "@/shared/contracts/artifacts";
import { register } from "./fixtures";

test.skip(process.env.BOTBOT_AI_LAN !== "true", "Requires the LAN TLS fixture and a test admin account");

const fixtureOrigin = "https://botbot-ai-fixture.test:8443";
const modelName = "BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型";
type Id = { id: string };
type Model = Id & { name: string; providerId: string; modelId: string };
type Turn = { id: string; state: TaskState; modelVersionId: string; providerVersionId: string };
type Snapshot = {
  history: { id: string; body: string; replyTaskId?: string; publication?: Publication }[];
  executions: Execution[];
};
type Mcp = Id & { name: string; version: number; tools: { name: string; readOnly: boolean }[] };
const suffix = () => randomUUID().slice(0, 8);

async function api<T>(request: APIRequestContext, url: string, data?: unknown): Promise<T> {
  const response = data === undefined ? await request.get(url) : await request.post(url, { data });
  expect(response.ok(), `${url} HTTP ${response.status()}`).toBe(true);
  return response.json();
}

async function signIn(request: APIRequestContext) {
  await api(request, "/api/auth/sign-in/email", {
    email: process.env.BOTBOT_AI_ADMIN_EMAIL, password: process.env.BOTBOT_AI_ADMIN_PASSWORD,
  });
}

async function picture(page: Page, name: string) {
  const directory = process.env.BOTBOT_AI_EVIDENCE;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled" });
}

async function models(request: APIRequestContext) {
  const settings = await api<{ models: Model[] }>(request, "/api/bots");
  const codex = settings.models.find(row => row.name === "Codex Local");
  const fixture = settings.models.find(row => row.name === modelName);
  expect(codex).toBeDefined();
  if (fixture) {
    expect(await api(request, "/api/admin/models", { action: "probe", id: fixture.id })).toEqual({ textAndStream: true });
    return { codex: codex!, fixture };
  }
  const connections = await api<{ name: string; id: string }[]>(request, "/api/admin/providers");
  const name = "AI Round 1 · 隔离协议夹具";
  const keyFile = process.env.BOTBOT_AI_MODEL_KEY_FILE;
  if (!keyFile) throw new Error("Set BOTBOT_AI_MODEL_KEY_FILE to the generated model-key file");
  const provider = connections.find(row => row.name === name) ?? await api<Id>(request, "/api/admin/providers", {
    name, kind: "openai", endpoint: fixtureOrigin + "/v1", apiKey: (await readFile(keyFile, "utf8")).trim(),
  });
  const modelId = "botbot-round1-fixture-v1";
  const model = await api<Id>(request, "/api/admin/models", { name: modelName, providerId: provider.id, modelId,
    capabilities: { text: true, stream: true, tools: true, publicReasoningSummary: true } });
  expect(await api(request, "/api/admin/models", { action: "probe", id: model.id })).toEqual({ textAndStream: true });
  return { codex: codex!, fixture: { ...model, name: modelName, providerId: provider.id, modelId } };
}

async function privateThread(request: APIRequestContext, modelId: string, name: string, fields?: object) {
  const bot = await api<Id>(request, "/api/bots", { modelId, name, description: "仅用于 BotBot 合成数据验收。", ...fields });
  const thread = await api<Id>(request, "/api/threads", { botId: bot.id });
  return { bot, thread };
}

const snapshot = (page: Page, id: string) => api<Snapshot>(page.request, "/api/threads/" + id);
async function settled(page: Page, threadId: string, taskId: string, state: TaskState = "succeeded") {
  await expect.poll(async () => {
    const row = (await snapshot(page, threadId)).executions.find(row => row.id === taskId);
    const actual = row?.progress.state;
    if (actual && ["succeeded", "failed", "cancelled", "needs_attention"].includes(actual) && actual !== state) {
      throw new Error(`Task ${taskId} reached ${actual}, expected ${state}. ${row?.detail ?? ""}`);
    }
    return actual;
  }, { timeout: state === "succeeded" ? 178_000 : 16_000 }).toBe(state);
  const result = await snapshot(page, threadId);
  return { execution: result.executions.find(row => row.id === taskId)!, reply: result.history.find(row => row.replyTaskId === taskId), result };
}

async function send(page: Page, text: string): Promise<Turn> {
  const pending = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");
  await page.getByRole("textbox", { name: "消息" }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const response = await pending;
  expect(response.ok(), "Chat submission").toBe(true);
  return (await response.json()).tasks[0];
}

const card = (page: Page, task: Id) => page.locator(`[data-task-id='${task.id}']`);
async function events(page: Page, task: Id) {
  const response = await page.request.get(`/api/tasks/${task.id}/events`);
  expect(response.ok()).toBe(true);
  const text = await response.text();
  expect(text).not.toMatch(/AI_FIXTURE_PRIVATE|AI_FIXTURE_INTERNAL|encrypted_content|"recordId"/);
  return text;
}

test("ISSUE-012/013/006 public summary, real deltas, replay, model keyboard and retry", async ({ page }) => {
  test.setTimeout(105_000);
  await signIn(page.request);
  const { codex, fixture } = await models(page.request);
  const { thread } = await privateThread(page.request, codex.id, "AI 验收对话 " + suffix());
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?thread=" + thread.id);
  const trigger = page.getByRole("button", { name: /^切换模型，当前为/ });
  await expect(trigger).toHaveAttribute("title", "Codex Local");
  await expect(trigger).toHaveCSS("border-top-width", "0px");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Bot 默认" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: modelName })).toBeFocused();
  await picture(page, "model-menu-desktop");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await trigger.evaluate(element => element.matches(":focus-visible"))).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.press("Enter");
  await page.getByRole("menuitemradio", { name: modelName }).press("Enter");
  await expect(trigger).toHaveAttribute("title", modelName);
  await expect(trigger).toBeFocused();
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await trigger.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: modelName })).toHaveAttribute("aria-checked", "true");
  const focusedRadio = page.getByRole("menuitemradio").and(page.locator(":focus"));
  await expect(focusedRadio).toHaveCount(1);
  const focusedName = (await focusedRadio.textContent())!.trim();
  await page.keyboard.press("ArrowDown");
  await expect(focusedRadio).toHaveCount(1);
  await expect(focusedRadio).not.toHaveText(focusedName);
  await picture(page, "model-menu-390");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  const live = await send(page, "/ai-fixture summary");
  expect(live.providerVersionId).toBeTruthy();
  await expect(card(page, live).getByText("先核对合成记录中的人数。", { exact: true })).toBeVisible();
  const body = card(page, live).locator("[data-streamed-reply]");
  await expect(body).toHaveText("【受控模型】第一段。");
  await card(page, live).locator("summary").click();
  await expect(card(page, live).getByText("公开推理摘要")).toBeHidden();
  await card(page, live).locator("summary").click();
  await expect(card(page, live).getByText("公开推理摘要")).toBeVisible();
  await picture(page, "summary-stream-390");
  const first = await settled(page, thread.id, live.id);
  expect(first.reply?.body).toBe("【受控模型】第一段。第二段核对合成记录。最终标记 BOTBOT_AI_FIXTURE_V1。");
  expect(first.execution.progress.summaries.map(row => row.text)).toEqual(["先核对合成记录中的人数。再确认各时段合计。"]);
  expect(await events(page, live)).toContain("TEXT_MESSAGE_CONTENT");
  await page.reload();
  await card(page, live).locator("summary").click();
  await expect(card(page, live).getByText("先核对合成记录中的人数。再确认各时段合计。", { exact: true })).toBeVisible();
  await expect(trigger).toHaveAttribute("title", "Codex Local");
  await trigger.click();
  await page.getByRole("menuitemradio", { name: modelName }).click();

  const cursors: number[] = [];
  await page.route(/\/api\/tasks\/[^/]+\/events\?follow=true/, async route => {
    const after = Number(new URL(route.request().url()).searchParams.get("afterSeq"));
    cursors.push(after);
    if (cursors.length > 1) return route.continue();
    const event = { type: "TEXT_MESSAGE_CONTENT", messageId: "wrong", delta: "乱序探针不能展示" };
    return route.fulfill({ contentType: "text/event-stream", body: [
      { seq: after, previousSeq: after, version: 1, event },
      { seq: after + 10, previousSeq: after + 1, version: 1, event },
    ].map(frame => "data: " + JSON.stringify(frame) + "\n\n").join("") });
  });
  const stopped = await send(page, "/ai-fixture slow");
  expect(stopped.providerVersionId).toBe(live.providerVersionId);
  await expect(card(page, stopped).locator("[data-streamed-reply]")).toHaveText("【受控模型】第一段。");
  expect(cursors[0]).toBe(cursors[1]);
  await expect(page.getByText("乱序探针不能展示")).toHaveCount(0);
  const submissions: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/api/ag-ui")) submissions.push(request.url()); });
  await page.reload();
  await expect(card(page, stopped).locator("[data-streamed-reply]")).toHaveText("【受控模型】第一段。");
  await expect(page.getByRole("button", { name: "停止任务" })).toBeEnabled();
  await page.getByRole("button", { name: "停止任务" }).click();
  await settled(page, thread.id, stopped.id, "cancelled");
  await page.reload();
  await expect(card(page, stopped).getByText("已停止", { exact: true })).toBeVisible();
  await expect(card(page, stopped).locator("[data-streamed-reply]")).toHaveText("【受控模型】第一段。");
  await picture(page, "stopped-retry-390");
  const retryPath = `/api/tasks/${stopped.id}/retry`;
  const uiRetry = page.waitForResponse(response => response.url().endsWith(retryPath));
  const [duplicate] = await Promise.all([api<Id>(page.request, retryPath, {}), card(page, stopped).getByRole("button", { name: "重试同一请求" }).click()]);
  expect((await (await uiRetry).json()).id).toBe(duplicate.id);
  const afterRetry = await settled(page, thread.id, duplicate.id);
  expect(afterRetry.result.executions.filter(row => row.retryOf === stopped.id)).toHaveLength(1);
  expect(afterRetry.execution.messageId).toBe(afterRetry.result.executions.find(row => row.id === stopped.id)?.messageId);
  expect(afterRetry.reply?.body).toBe(first.reply?.body);
  expect(submissions).toHaveLength(0);
  expect(await api(page.request, `/api/tasks/${duplicate.id}/cancel`, {})).toEqual({ state: "succeeded" });
  console.info("ISSUE-012/013/006", { threadId: thread.id, live: live.id, stopped: stopped.id, retry: duplicate.id, cursorReplay: true });
  expect(fixture.id).not.toBe(codex.id);
});

test("ISSUE-014 real HTTPS MCP discovery, approval gate, denial, cancellation and failure retry", async ({ page, browser }) => {
  test.setTimeout(140_000);
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const prefix = suffix();
  const mcp = await api<Mcp>(page.request, "/api/mcp", { name: "AI R1 HTTPS MCP " + prefix, scope: "system", url: fixtureOrigin + "/mcp",
    enabled: true, allowRead: true, auth: { kind: "none" } });
  expect(mcp.tools).toEqual([{ name: "lookup_round1_record", readOnly: true }, { name: "fail_round1_once", readOnly: true },
    { name: "mark_round1_checked", readOnly: false }]);
  const name = "AI R1 MCP 测试 Bot " + prefix;
  const { bot, thread } = await privateThread(page.request, fixture.id, name, { kind: "system", published: true, mcpIds: [mcp.id] });
  const remoteRecord = async (id: string) => {
    const result = await api<{ preview: string }>(page.request, "/api/mcp", { action: "test", id: mcp.id,
      tool: { name: "lookup_round1_record", input: { recordId: id } } });
    return JSON.parse(result.preview) as { marker: string; marked: boolean; morning: number; afternoon: number[] };
  };
  const waiting = async (task: Turn) => {
    await expect(card(page, task).getByText(/mark_round1_checked.*需审批/)).toBeVisible();
    const items = await api<{ id: string; name: string }[]>(page.request, `/api/tasks/${task.id}/approvals`);
    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty("args");
    return items[0];
  };
  const resolve = async (approved: boolean) => {
    await page.getByRole("button", { name: "待审批", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "会话详情" });
    await dialog.getByRole("button", { name: approved ? "批准执行" : "拒绝", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "批准执行" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  };
  try {
    await page.goto("/?thread=" + thread.id);
    const read = await send(page, "/ai-fixture mcp-read " + prefix + "-read");
    await expect(card(page, read).getByText(/lookup_round1_record.*调用中/)).toBeVisible();
    const response = await settled(page, thread.id, read.id);
    expect(response.reply?.body).toContain("AI_R1_READ_OK_V1");
    expect(await remoteRecord(prefix + "-read")).toMatchObject({ marker: "AI_R1_READ_OK_V1", morning: 5, afternoon: [3, 2, 2], marked: false });
    expect(await events(page, read)).toContain('"state":"started"');

    const writeId = prefix + "-approve";
    const write = await send(page, "/ai-fixture mcp-write " + writeId);
    const approval = await waiting(write);
    expect((await remoteRecord(writeId)).marked).toBe(false);
    const guest = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL });
    try {
      await register(guest.request, "AI 测试无权限账号");
      const forbidden = await guest.request.post(`/api/tasks/${write.id}/approvals`, { data: { id: approval.id, approved: true } });
      expect(forbidden.status()).toBe(404);
    } finally { await guest.close(); }
    await page.reload();
    await waiting(write);
    await picture(page, "mcp-waiting-approval");
    await resolve(true);
    expect((await settled(page, thread.id, write.id)).reply?.body).toContain("AI_R1_WRITE_OK_V1");
    expect((await remoteRecord(writeId)).marked).toBe(true);

    const denyId = prefix + "-deny";
    const denied = await send(page, "/ai-fixture mcp-write " + denyId);
    await waiting(denied);
    await resolve(false);
    const afterDenial = await settled(page, thread.id, denied.id);
    expect(afterDenial.execution.progress.tools[0].state).toBe("denied");
    expect(afterDenial.reply?.body).toBe("远程操作未执行。");
    expect((await remoteRecord(denyId)).marked).toBe(false);

    const stopId = prefix + "-stop";
    const stopped = await send(page, "/ai-fixture mcp-write " + stopId);
    await waiting(stopped);
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, stopped.id, "cancelled");
    expect((await remoteRecord(stopId)).marked).toBe(false);

    const failure = await send(page, "/ai-fixture mcp-fail " + prefix + "-fail");
    await settled(page, thread.id, failure.id, "needs_attention");
    await page.reload();
    await card(page, failure).locator("summary").click();
    await expect(card(page, failure).getByText(/fail_round1_once.*失败/)).toBeVisible();
    const retry = await api<Id>(page.request, `/api/tasks/${failure.id}/retry`, {});
    expect((await settled(page, thread.id, retry.id)).reply?.body).toContain("AI_R1_READ_OK_V1");
    const interrupted = await send(page, "/ai-fixture mcp-slow " + prefix + "-abort-read");
    await expect(card(page, interrupted).getByText(/lookup_round1_record.*调用中/)).toBeVisible();
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, interrupted.id, "cancelled");
    await expect(card(page, interrupted).getByText(/lookup_round1_record.*已停止/)).toBeVisible();
    const dispatchedId = prefix + "-abort-write";
    const dispatched = await send(page, "/ai-fixture mcp-slow-write " + dispatchedId);
    await waiting(dispatched);
    await resolve(true);
    await expect(card(page, dispatched).getByText(/mark_round1_checked.*调用中/)).toBeVisible();
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, dispatched.id, "cancelled");
    expect((await remoteRecord(dispatchedId)).marked).toBe(false);
    expect((await page.request.post(`/api/tasks/${dispatched.id}/retry`, { data: {} })).status()).toBe(409);
    for (const task of [write, denied, stopped, failure, retry, interrupted, dispatched]) await events(page, task);
    console.info("ISSUE-014 MCP", { threadId: thread.id, version: mcp.version, recordPrefix: prefix, read: read.id, write: write.id,
      denied: denied.id, stopped: stopped.id, failure: failure.id, retry: retry.id, interrupted: interrupted.id, dispatched: dispatched.id });
  } finally {
    await api(page.request, "/api/bots", { id: bot.id, modelId: fixture.id, name, description: "仅用于 BotBot 合成数据验收。",
      kind: "system", published: false, mcpIds: [mcp.id] });
  }
});

test("ISSUE-015 pinned Skill versions and an unbound request", async ({ page }) => {
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const skillName = "AI-R1-shift-review-" + suffix();
  const publish = (version: number) => api<Id>(page.request, "/api/admin/skills", { name: skillName, description: "合成排班核验",
    instructions: "只在本场景返回核验标识 BOTBOT_AI_SKILL_V" + version });
  const v1 = await publish(1);
  const name = "Skill 合成排班 " + suffix();
  const { bot, thread } = await privateThread(page.request, fixture.id, name, { skills: [v1.id] });
  async function bind(skills: string[]) {
    return api(page.request, "/api/bots", { id: bot.id, name, modelId: fixture.id, description: "仅使用合成排班。", skills });
  }
  await page.goto("/?thread=" + thread.id);
  const one = await send(page, "/ai-fixture skill");
  expect((await settled(page, thread.id, one.id)).reply?.body).toBe("BOTBOT_AI_SKILL_V1");
  const v2 = await publish(2);
  await bind([v2.id]);
  const two = await send(page, "/ai-fixture skill");
  expect((await settled(page, thread.id, two.id)).reply?.body).toBe("BOTBOT_AI_SKILL_V2");
  await bind([]);
  const clean = await send(page, "/ai-fixture skill");
  expect((await settled(page, thread.id, clean.id)).reply?.body).toBe("BOTBOT_AI_SKILL_UNBOUND");
  await page.reload();
  for (const [task, version] of [[one, 1], [two, 2]] as const) {
    await card(page, task).locator("summary").click();
    await expect(card(page, task).getByText(`${skillName} · v${version}`)).toBeVisible();
    await expect(card(page, task).getByRole("list", { name: "工具调用" })).toHaveCount(0);
  }
  expect((await snapshot(page, thread.id)).executions.find(row => row.id === clean.id)?.progress.skills).toEqual([]);
  await picture(page, "skill-history");
  console.info("ISSUE-015", { threadId: thread.id, skillName, one: one.id, two: two.id, clean: clean.id });
});

test("ISSUE-004/005/008/009/010 real channel tabs, narrow layout, permissions and durable busy drafts", async ({ page, context, browser }) => {
  test.setTimeout(115_000);
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const tag = suffix();
  const prefix = `AI-${tag} 合成周末活动频道`;
  const titles = [prefix + "甲组长班", prefix + "乙组短班", prefix + "「跨语言 LongChannelTitleWithoutSpaces」全名检查"];
  const a = await api<Id & { threadId: string }>(page.request, "/api/channels", { name: titles[0], description: "合成说明用于验证窄屏定位。".repeat(14) });
  const b = await api<Id & { threadId: string }>(page.request, "/api/channels", { name: titles[1], description: "短说明" });
  const c = await api<Id & { threadId: string }>(page.request, "/api/channels", { name: titles[2] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=channels");
  const rows = page.getByRole("listitem").filter({ hasText: prefix });
  await expect(rows).toHaveCount(3);
  const positions = await rows.evaluateAll(elements => elements.map(row => {
    const bounds = row.querySelector("button")!.getBoundingClientRect();
    return [Math.round(bounds.left), Math.round(bounds.top - row.getBoundingClientRect().top)];
  }));
  expect(new Set(positions.map(row => row.join(","))).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await picture(page, "channel-list-390");

  for (const [room, title] of [[a, titles[0]], [b, titles[1]]] as const) {
    await page.goto("/?thread=" + room.threadId);
    const heading = page.getByRole("heading", { level: 1, name: title });
    await expect(heading).toBeVisible();
    expect(await heading.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    await picture(page, title === titles[0] ? "channel-title-a-390" : "channel-title-b-390");
  }
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto("/?thread=" + c.threadId);
  const full = page.getByRole("button", { name: "查看频道全名" });
  await full.press("Enter");
  await expect(page.getByRole("dialog").getByText(titles[2], { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await picture(page, "channel-full-name-320");
  await page.keyboard.press("Escape");
  await expect(full).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?thread=" + a.threadId);
  const guest = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL, viewport: { width: 390, height: 844 } });
  try {
    const invited = await register(guest.request, "AI 合成频道成员");
    await api(page.request, `/api/channels/${a.id}`, { action: "invite", email: invited.email });
    const invitations = (await api<{ invites: Id[] }>(guest.request, "/api/workspace")).invites;
    await api(guest.request, "/api/channels/invitations", { id: invitations[0].id, accept: true });
    const guestPage = await guest.newPage();
    await guestPage.goto("/?thread=" + a.threadId);
    await expect(guestPage.getByText("你可以给成员发消息。需要 Bot 时，请联系频道创建者。")).toBeVisible();
    await expect(guestPage.getByRole("button", { name: "添加 Bot" })).toHaveCount(0);
    await guestPage.getByRole("button", { name: "频道设置" }).click();
    await expect(guestPage.getByRole("dialog").getByRole("button", { name: "退出频道" })).toBeVisible();
    await expect(guestPage.getByRole("dialog").getByRole("button", { name: "加入 Bot" })).toHaveCount(0);

    await page.getByRole("button", { name: "频道设置" }).click();
    const settings = page.getByRole("dialog", { name: "频道设置" });
    await expect(settings.getByRole("button", { name: "发送邀请" })).toBeVisible();
    const name = "AI 跨标签新建 Bot " + tag;
    const secondTab = await context.newPage();
    await secondTab.goto("/?view=bots&new=1", { waitUntil: "domcontentloaded", timeout: 15_000 });
    const form = secondTab.locator("#bot-form");
    await expect(form.getByLabel("Bot 名称")).toBeVisible();
    await form.getByLabel("Bot 名称").fill(name);
    await form.locator("select[name='modelId']").selectOption(fixture.id, { timeout: 12_000 });
    await form.locator("textarea[name='description']").fill("合成频道测试，仅使用程序夹具。", { timeout: 12_000 });
    const saved = secondTab.waitForResponse(response => response.url().endsWith("/api/bots") && response.request().method() === "POST",
      { timeout: 12_000 });
    await form.getByRole("button", { name: "创建 Bot", exact: true }).click();
    const bot = await (await saved).json() as Id;
    await expect(settings.locator(`option[value='${bot.id}']`)).toHaveText(name);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "频道设置" }).click();
    await expect(settings.locator(`option[value='${bot.id}']`)).toHaveText(name);
    await page.keyboard.press("Escape");
    await secondTab.close();

    const add = page.getByRole("button", { name: "添加 Bot", exact: true });
    await add.click();
    await picture(page, "channel-empty-binding-390");
    await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
    await expect(add).toBeFocused();
    await add.click();
    await page.getByRole("dialog").getByRole("combobox").selectOption(bot.id);
    await page.getByRole("dialog").getByRole("button", { name: "加入 Bot" }).click();
    const mention = page.getByRole("button", { name: "@" + name });
    await expect(mention).toBeVisible();
    await expect(add).toHaveCount(0);

    const input = page.getByRole("textbox", { name: "消息" });
    const sendButton = page.getByRole("button", { name: "发送", exact: true });
    const submissions: string[] = [];
    page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/api/ag-ui")) submissions.push(request.url()); });
    async function draft(text: string) {
      await input.fill(text);
      await expect(sendButton).toBeDisabled();
      expect(await input.getAttribute("aria-describedby")).toBeTruthy();
      await expect(page.getByText("草稿会保留，任务结束后可手动发送。")).toBeVisible();
      const n = submissions.length;
      await input.press("Enter");
      expect(submissions).toHaveLength(n);
      await expect(input).toHaveValue(text);
    }
    async function preserved(text: string) {
      await expect(sendButton).toBeEnabled();
      await expect(input).toHaveValue(text);
    }
    await mention.click();
    const slow = await send(page, "/ai-fixture slow");
    await expect(card(page, slow).locator("[data-streamed-reply]")).toBeVisible();
    const queued = await api<{ tasks: Turn[] }>(page.request, `/api/threads/${a.threadId}/messages`, {
      text: "/ai-fixture no-summary", clientId: randomUUID(), botIds: [bot.id],
    });
    expect(queued.tasks[0].state).toBe("queued");
    await expect(card(page, queued.tasks[0]).getByText("排队中", { exact: true })).toBeVisible();
    await draft("排队与完成时保留这条草稿");
    await picture(page, "channel-draft-running-390");
    await settled(page, a.threadId, slow.id);
    const next = await settled(page, a.threadId, queued.tasks[0].id);
    expect(next.execution.progress.summaries).toEqual([]);
    await preserved("排队与完成时保留这条草稿");

    await mention.click();
    const stopped = await send(page, "/ai-fixture slow");
    await expect(card(page, stopped).locator("[data-streamed-reply]")).toBeVisible();
    await draft("停止后保留草稿");
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, a.threadId, stopped.id, "cancelled");
    await preserved("停止后保留草稿");

    await mention.click();
    const failed = await send(page, "/ai-fixture fail-stream");
    await expect(card(page, failed).locator("[data-streamed-reply]")).toBeVisible();
    await draft("失败后保留草稿");
    await settled(page, a.threadId, failed.id, "failed");
    await preserved("失败后保留草稿");
    await sendButton.click();
    await expect.poll(async () => (await snapshot(page, a.threadId)).history.filter(row => row.body === "失败后保留草稿").length).toBe(1);
    console.info("ISSUE-004/005/008/009/010", { threadId: a.threadId, positions, queued: queued.tasks[0].id, stopped: stopped.id, failed: failed.id });
  } finally { await guest.close(); }
});

test("ISSUE-001–003/007/011 and default Codex Local without a public summary", async ({ page }) => {
  test.setTimeout(270_000);
  await signIn(page.request);
  const { codex } = await models(page.request);
  const tag = suffix();
  const bot = await api<Id>(page.request, "/api/bots", { name: "AI 实际 Codex " + tag, modelId: codex.id, description: "仅使用合成活动资料。" });
  const room = await api<Id & { threadId: string }>(page.request, "/api/channels", { name: "AI 活动文档验收 " + tag });
  await api(page.request, `/api/channels/${room.id}`, { action: "bind", botId: bot.id });
  await page.goto("/?thread=" + room.threadId);
  const mention = page.getByRole("button", { name: "@AI 实际 Codex " + tag });
  const input = page.getByRole("textbox", { name: "消息" });
  await expect(mention).toBeVisible();
  await mention.click();
  const ordinary = await send(page, "合成排班问题。上午最多 5 人，下午 3、2、2 人。请直接给核对依据和结果，不生成文件。");
  const ordinaryReply = await settled(page, room.threadId, ordinary.id);
  expect(ordinaryReply.reply?.body).toContain("5");
  expect(ordinaryReply.execution.progress).toMatchObject({ model: true, summaries: [] });
  console.info("Codex Local observed", { task: ordinary.id, publicSummary: false, textDeltas: (await events(page, ordinary)).match(/TEXT_MESSAGE_CONTENT/g)?.length });

  await mention.click();
  const one = await send(page, "请用文档工具做可下载 Markdown，标题严格为“合成周末活动方案.md”。虚构预算 1200 元，请活动召集人审阅。请将预算和审阅人都写入文档，文件确实就绪后在聊天中明确说明 1200 元并请活动召集人审阅。");
  const first = await settled(page, room.threadId, one.id);
  const v1 = first.reply?.publication;
  expect(first.reply?.body).toMatch(/1200\s*元/);
  expect(first.reply?.body).toContain("活动召集人");
  expect(v1).toMatchObject({ title: "合成周末活动方案.md", version: 1 });
  expect(first.execution.progress.tools.some(tool => tool.name === "准备文档" && tool.state === "succeeded")).toBe(true);
  const originalCard = page.getByTestId("artifact-card").filter({ hasText: "第 1 版" });
  await originalCard.getByRole("button", { name: /引用此版本/ }).click();
  await mention.click();
  const stopped = await send(page, "修订已引用的 Markdown。标题继续是“合成周末活动方案.md”。将总预算改为 800 元，请活动召集人审阅。预算和审阅人都写入文件，文件就绪的聊天回复也请明确交代 800 元和请活动召集人审阅。");
  await page.getByRole("button", { name: "停止任务" }).click();
  await settled(page, room.threadId, stopped.id, "cancelled");
  const two = await api<Id>(page.request, `/api/tasks/${stopped.id}/retry`, {});
  const second = await settled(page, room.threadId, two.id);
  const v2 = second.reply?.publication;
  expect(second.reply?.body).toMatch(/800\s*元/);
  expect(second.reply?.body).toContain("活动召集人");
  expect(v2).toMatchObject({ title: v1!.title, id: v1!.id, version: 2 });
  const directory = process.env.BOTBOT_AI_EVIDENCE;
  for (const [publication, budget] of [[v1!, 1200], [v2!, 800], [v1!, 1200]] as const) {
    const start = page.waitForEvent("download");
    await page.getByRole("link", { name: `预览 ${publication.title} · 第 ${publication.version} 版` }).click();
    await page.getByRole("link", { name: /下载/ }).click();
    const download = await start;
    expect(download.suggestedFilename()).toBe(`合成周末活动方案 - 第 ${publication.version} 版.md`);
    const document = await readFile((await download.path())!, "utf8");
    expect(document).toContain(String(budget));
    expect(document).toContain("活动召集人");
    if (directory) { await mkdir(directory, { recursive: true }); await writeFile(join(directory, `plan-v${publication.version}.md`), document); }
    await page.getByRole("button", { name: /关闭预览/ }).click();
  }
  await originalCard.getByRole("button", { name: "请 Bot 审阅" }).click();
  const review = page.getByRole("form", { name: /审阅/ });
  await review.getByRole("combobox").selectOption(bot.id);
  await review.getByRole("textbox").fill("审阅所选版本。用 Markdown 粗体写 **审阅结论** 并指出这一版的预算。");
  const submitted = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST");
  await review.getByRole("button", { name: /发送/ }).click();
  const reviewTask = (await (await submitted).json()).tasks[0];
  const reviewResult = await settled(page, room.threadId, reviewTask.id);
  expect(reviewResult.reply?.body).toContain("1200");
  await expect(page.locator(`[data-message-id='${reviewResult.reply?.id}']`).locator("strong").filter({ hasText: "审阅结论" })).toBeVisible();
  await expect(input).toBeEditable();
  await picture(page, "codex-artifact-review");
  console.info("ISSUE-001/002/003/007/011", { threadId: room.threadId, ordinary: ordinary.id, v1, v2, review: reviewTask.id });
});
