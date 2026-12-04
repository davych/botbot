import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { Execution, TaskState } from "@/shared/contracts/activity";
import type { Publication } from "@/shared/contracts/artifacts";
import { fillMention, fixturePassword, register } from "./fixtures";

test.skip(process.env.BOTBOT_AI_LAN !== "true", "Requires the LAN TLS fixture and a test admin account");

const fixtureOrigin = "https://botbot-ai-fixture.test:8443";
const modelName = "BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型";
const imageModelName = "BotBot 图像像素验收";
const imageModelId = "botbot-round2-image-pixels-v1";
const sampleHashes = {
  a: "207ad5df91a2669fc1f32b16ea99b7f0f0cbf2188df3797afa1fe315fb2db9f2",
  b: "2feaf015a879f04c49db7f3e354ef0e370de3e858742e04815fbacfbaadc9b12",
};
type Id = { id: string };
type Model = Id & { name: string; providerId: string; modelId: string; image: boolean; modelVersionId: string; providerVersionId: string };
type Turn = { id: string; state: TaskState; modelVersionId: string; providerVersionId: string; replyThreadId?: string };
type Snapshot = {
  history: { id: string; body: string; replyTaskId?: string; publication?: Publication; attachments?: { id: string; name: string }[] }[];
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
  const listed = await api<{ models: Model[] }>(request, "/api/bots");
  return { codex: codex!, fixture: listed.models.find(entry => entry.id === model.id)! };
}

async function privateThread(request: APIRequestContext, modelId: string, name: string, fields?: object) {
  const bot = await api<Id>(request, "/api/bots", { modelId, name, description: "仅用于 BotBot 合成数据验收。", ...fields });
  const thread = await api<Id>(request, "/api/threads", { botId: bot.id });
  return { bot, thread };
}

async function imageModel(request: APIRequestContext) {
  const settings = () => api<{ models: Model[] }>(request, "/api/bots");
  const current = (await settings()).models.find(model => model.name === imageModelName);
  if (current) return current;
  const keyFile = process.env.BOTBOT_AI_IMAGE_KEY_FILE;
  if (!keyFile) throw new Error("Set BOTBOT_AI_IMAGE_KEY_FILE to the generated image fixture model-key file");
  const providerName = "AI Round 2 · 隔离像素协议夹具";
  const connections = await api<{ name: string; id: string }[]>(request, "/api/admin/providers");
  const provider = connections.find(row => row.name === providerName) ?? await api<Id>(request, "/api/admin/providers", {
    name: providerName, kind: "openai", endpoint: "https://botbot-ai-image-fixture.test:8443/v1", apiKey: (await readFile(keyFile, "utf8")).trim(),
  });
  const created = await api<Id>(request, "/api/admin/models", { name: imageModelName, providerId: provider.id, modelId: imageModelId,
    capabilities: { text: true, stream: true, image: true, tools: false } });
  expect(await api(request, "/api/admin/models", { action: "probe", id: created.id })).toEqual({ textAndStream: true });
  return (await settings()).models.find(model => model.id === created.id)!;
}

async function chooseModel(page: Page, name: string) {
  await page.getByRole("button", { name: /^切换模型，当前为/ }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

async function uploadSample(page: Page, key: keyof typeof sampleHashes) {
  await page.getByRole("button", { name: "添加素材", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加素材" });
  await dialog.getByLabel("上传图片").setInputFiles(`docs/fixtures/round2/${key}/sample.png`);
  const pending = page.waitForResponse(response => /\/assets$/.test(response.url()) && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "上传并选中" }).click();
  const response = await pending;
  expect(response.status()).toBe(201);
  await dialog.getByRole("button", { name: "关闭" }).click();
  const asset: Id = await response.json();
  return asset;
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

async function send(page: Page, text: string, bot?: string): Promise<Turn> {
  const pending = page.waitForResponse(response => response.url().endsWith("/api/ag-ui") && response.request().method() === "POST"
    && response.request().postDataJSON()?.messages?.length > 0);
  if (bot) await fillMention(page, bot, text);
  else await page.getByRole("textbox", { name: "消息" }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const response = await pending;
  expect(response.ok(), "Chat submission").toBe(true);
  const { tasks, replyThreadId } = await response.json();
  return { ...tasks[0], replyThreadId };
}

async function openReplyFor(page: Page, turn: Turn) {
  expect(turn.replyThreadId).toBeTruthy();
  await page.locator(`[data-reply-id="${turn.replyThreadId}"]`).click();
  await expect(page.getByRole("region", { name: "回复线程", exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp("reply=" + turn.replyThreadId));
  return turn.replyThreadId!;
}

const card = (page: Page, task: Id) => page.locator(`[data-task-id='${task.id}']`);
const toolTrigger = (page: Page, task: Id, name: string) => card(page, task).locator('[data-slot="tool-fallback-trigger"]').filter({ hasText: name });
const reasoningTrigger = (page: Page, task: Id) => card(page, task).getByRole("button", { name: /^公开推理摘要/ });
const privateToolFields = /AI_FIXTURE_PRIVATE|AI_FIXTURE_INTERNAL|encrypted_content|"(?:probe|privateProbe|nested|authorization|args|secret)"/i;
async function events(page: Page, task: Id) {
  const response = await page.request.get(`/api/tasks/${task.id}/events`);
  expect(response.ok()).toBe(true);
  const text = await response.text();
  expect(text).not.toMatch(privateToolFields);
  return text;
}

test("public summary on a model step after a tool streams and survives reload", async ({ page }) => {
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const { thread } = await privateThread(page.request, fixture.id, "公开摘要回放 " + suffix(), { tools: ["record_task_note"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?thread=" + thread.id);
  const turn = await send(page, "/ai-fixture summary-after-tool");
  const reply = card(page, turn);
  await expect(reply.getByText("先核对合成记录中的人数。", { exact: true })).toBeVisible();
  await expect(reply.locator("[data-streamed-reply]")).toHaveCount(0);
  await expect(reply.locator("[data-streamed-reply]")).toHaveText("已读取合成记录。");
  await picture(page, "summary-after-tool-stream-390");
  const final = await settled(page, thread.id, turn.id);
  expect(final.execution.progress.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: "整理需求", state: "succeeded" })]));
  expect(final.execution.progress.summaries.map(row => row.text)).toEqual(["先核对合成记录中的人数。再确认各时段合计。"]);
  expect(await events(page, turn)).toContain("REASONING_MESSAGE_CONTENT");
  await page.reload();
  await expect(reasoningTrigger(page, turn)).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, turn).getByText("先核对合成记录中的人数。再确认各时段合计。")).toBeVisible();
  await picture(page, "summary-after-tool-history-390");
  const plain = await send(page, "/ai-fixture no-summary");
  expect((await settled(page, thread.id, plain.id)).execution.progress.summaries).toEqual([]);
  await expect(reasoningTrigger(page, plain)).toHaveCount(0);
});

test("the owning Bot edits SOUL, remembers across chats and preserves private scope", async ({ page, browser, baseURL }) => {
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const original = "保留原有规则。\n\n- 回答使用简体中文。";
  const { bot, thread } = await privateThread(page.request, fixture.id, "纸鸢验收 Bot " + suffix(), { soul: original });
  const query = (threadId: string, file: string) => "/api/bot-content?thread=" + threadId + "&bot=" + bot.id + "&file=" + file;
  const prompt = "补充一下 soul，每次说话完之后发个笑脸，每次都说嘿嘿";
  const open = (id: string) => page.goto("/?thread=" + id);
  const readSoul = () => api<{ editable: { soul: string; versionId: string } }>(page.request, query(thread.id, "SOUL.md"));
  await open(thread.id);
  const one = await send(page, prompt);
  const completed = await settled(page, thread.id, one.id);
  expect(completed.reply?.body).toMatch(/^已保存到 SOUL.md。/);
  expect(completed.execution.progress.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: "保存 SOUL.md", state: "succeeded" })]));
  expect((await events(page, one)).indexOf("succeeded")).toBeGreaterThan(-1);
  const first = await readSoul();
  expect(first.editable.soul).toBe(original + "\n\n- 每次回复结尾都说嘿嘿，并发送一个笑脸 😊。");
  const repeated = await send(page, prompt);
  expect((await settled(page, thread.id, repeated.id)).reply?.body).toMatch(/^SOUL.md 已包含这条规则。/);
  expect(await readSoul()).toEqual(first);

  await page.getByRole("button", { name: "查看内容", exact: true }).click();
  await page.getByRole("button", { name: /^SOUL\.md/ }).click();
  await page.getByRole("button", { name: "编辑 SOUL.md" }).click();
  await expect(page.getByRole("textbox", { name: "SOUL.md", exact: true })).toHaveValue(first.editable.soul);
  await page.getByRole("textbox", { name: "SOUL.md", exact: true }).fill(first.editable.soul + "\n\n- 开场先问候。");
  await page.getByRole("button", { name: "保存 SOUL.md", exact: true }).click();
  await expect(page.getByText("SOUL.md 已保存。", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("开场先问候。", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "编辑 SOUL.md" }).click();
  await expect(page.getByRole("textbox", { name: "SOUL.md", exact: true })).toHaveValue(/开场先问候。$/);
  await picture(page, "soul-editor-desktop");

  const next = await api<Id>(page.request, "/api/threads", { botId: bot.id });
  await open(next.id);
  const greeting = await send(page, "在新的对话里打个招呼。");
  expect((await settled(page, next.id, greeting.id)).reply?.body).toBe("你好，嘿嘿 😊");
  const fact = "长期项目纸鸢的例会固定在每周二。";
  const memory = await send(page, fact);
  expect((await settled(page, next.id, memory.id)).reply?.body).toBe("长期例会安排已记录。");
  await open(thread.id);
  const recall = await send(page, "纸鸢项目例会是哪一天？");
  expect((await settled(page, thread.id, recall.id)).reply?.body).toBe("纸鸢项目例会是每周二。");
  expect((await api<{ markdown: string }>(page.request, query(thread.id, "MEMORY.md"))).markdown).toContain(fact);
  const sensitive = await send(page, "请记住合成 API key 为 secret-synthetic-only。");
  const result = await settled(page, thread.id, sensitive.id);
  expect(result.execution.progress.tools).toEqual([]);
  expect((await api<{ markdown: string }>(page.request, query(thread.id, "MEMORY.md"))).markdown).not.toContain("secret-synthetic-only");
  const otherBot = await privateThread(page.request, fixture.id, "隔离 Bot " + suffix());
  const otherFile = await api<{ markdown: string }>(page.request, "/api/bot-content?thread=" + otherBot.thread.id + "&bot=" + otherBot.bot.id + "&file=MEMORY.md");
  expect(otherFile.markdown).not.toContain(fact);

  const visitor = await browser.newContext({ baseURL });
  try {
    await register(visitor.request, "隔离访客");
    expect((await visitor.request.patch(query(thread.id, "SOUL.md"), { data: { soul: "越权测试", versionId: first.editable.versionId } })).status()).toBe(404);
    const system = await privateThread(page.request, fixture.id, "共享纸鸢 Bot " + suffix(), { kind: "system", published: true, soul: original });
    const guestThread = await api<Id>(visitor.request, "/api/threads", { botId: system.bot.id });
    const guest = await visitor.newPage();
    await guest.goto("/?thread=" + guestThread.id);
    const denied = await send(guest, prompt);
    const outcome = await settled(guest, guestThread.id, denied.id);
    expect(outcome.reply?.body).toBe("当前账号无权修改这个 Bot 的 SOUL.md。");
    expect(outcome.execution.progress.tools).toEqual([]);
    const guestMemory = await send(guest, fact);
    expect((await settled(guest, guestThread.id, guestMemory.id)).reply?.body).toBe("长期例会安排已记录。");
    const ownerMemory = await api<{ markdown: string }>(page.request, `/api/bot-content?thread=${system.thread.id}&bot=${system.bot.id}&file=MEMORY.md`);
    expect(ownerMemory.markdown).not.toContain(fact);
    const ownerCtx = await api<{ editable: { soul: string } }>(page.request, `/api/bot-content?thread=${system.thread.id}&bot=${system.bot.id}&file=SOUL.md`);
    expect(ownerCtx.editable.soul).toBe(original);
  } finally { await visitor.close(); }
});

test("the real LiteLLM route applies persisted SOUL and renders replies without a summary", async ({ page }) => {
  test.skip(process.env.BOTBOT_REAL_LITELLM !== "true", "Requires the real LiteLLM route with isolated BotBot data");
  test.setTimeout(350_000);
  await signIn(page.request);
  const { codex } = await models(page.request);
  const { bot, thread } = await privateThread(page.request, codex.id, "LiteLLM 合成验收 " + suffix(), { soul: "回答使用简体中文。" });
  await page.goto("/?thread=" + thread.id);
  const edit = await send(page, "补充一下 soul，每次说话完之后发个笑脸，每次都说嘿嘿");
  const saved = await settled(page, thread.id, edit.id);
  expect(saved.reply?.body).toMatch(/^已保存到 SOUL.md。/);
  const file = await api<{ editable: { soul: string } }>(page.request, `/api/bot-content?thread=${thread.id}&bot=${bot.id}&file=SOUL.md`);
  expect(file.editable.soul).toMatch(/^回答使用简体中文。\s+.*嘿嘿/s);
  const next = await api<Id>(page.request, "/api/threads", { botId: bot.id });
  await page.goto("/?thread=" + next.id);
  const greeting = await send(page, "请用一句话打招呼。");
  const answer = await settled(page, next.id, greeting.id);
  expect(answer.reply?.body).toMatch(/嘿嘿.*\p{Extended_Pictographic}/u);
  expect(answer.execution.model?.modelId).toBe("codex-local");
  expect(answer.execution.progress.summaries).toEqual([]);
  expect(await events(page, greeting)).not.toContain("REASONING_MESSAGE_CONTENT");
  await page.reload();
  await expect(card(page, greeting).getByText(/嘿嘿/)).toBeVisible();
  await expect(reasoningTrigger(page, greeting)).toHaveCount(0);
  await picture(page, "litellm-new-chat");
});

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
  const desktopFocus = page.getByRole("menuitemradio").and(page.locator(":focus"));
  await expect(desktopFocus).toHaveCount(1);
  const desktopName = (await desktopFocus.textContent())!.trim();
  await page.keyboard.press("ArrowDown");
  await expect(desktopFocus).toHaveCount(1);
  await expect(desktopFocus).not.toHaveText(desktopName);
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
  await expect(reasoningTrigger(page, live)).toHaveAttribute("aria-expanded", "true");
  await reasoningTrigger(page, live).click();
  await expect(reasoningTrigger(page, live)).toHaveAttribute("aria-expanded", "false");
  await reasoningTrigger(page, live).click();
  await expect(reasoningTrigger(page, live)).toHaveAttribute("aria-expanded", "true");
  await picture(page, "summary-stream-390");
  const first = await settled(page, thread.id, live.id);
  expect(first.reply?.body).toBe("【受控模型】第一段。第二段核对合成记录。最终标记 BOTBOT_AI_FIXTURE_V1。");
  expect(first.execution.progress.summaries.map(row => row.text)).toEqual(["先核对合成记录中的人数。再确认各时段合计。"]);
  expect(await events(page, live)).toContain("TEXT_MESSAGE_CONTENT");
  await page.reload();
  await expect(reasoningTrigger(page, live)).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, live).getByText("先核对合成记录中的人数。再确认各时段合计。", { exact: true })).toBeVisible();
  await expect(trigger).toHaveAttribute("title", modelName);

  const cursors: number[] = [];
  await page.route("**/api/ag-ui", async route => {
    const props = route.request().postDataJSON()?.forwardedProps;
    if (props?.operation !== "events") return route.continue();
    const after = Number(props.afterSeq);
    cursors.push(after);
    if (cursors.length > 1) return route.continue();
    const event = { type: "TEXT_MESSAGE_CONTENT", messageId: "wrong", delta: "乱序探针不能展示" };
    return route.fulfill({ contentType: "text/event-stream", body: [
      { seq: after, previousSeq: after, version: 1, taskId: props.taskId },
      { seq: after + 10, previousSeq: after + 1, version: 1, taskId: props.taskId },
    ].map(cursor => "data: " + JSON.stringify({ ...event, metadata: { botbotCursor: cursor } }) + "\n\n").join("") });
  });
  const stopped = await send(page, "/ai-fixture slow");
  expect(stopped.providerVersionId).toBe(live.providerVersionId);
  await expect(card(page, stopped).locator("[data-streamed-reply]")).toHaveText("【受控模型】第一段。");
  expect(cursors.length).toBeGreaterThanOrEqual(2);
  expect(cursors[0]).toBe(cursors[1]);
  await expect(page.getByText("乱序探针不能展示")).toHaveCount(0);
  const submissions: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/ag-ui") && request.postDataJSON()?.messages?.length) submissions.push(request.url());
  });
  await page.reload();
  await expect(card(page, stopped).locator("[data-streamed-reply]")).toHaveText("【受控模型】第一段。");
  await expect(page.getByRole("button", { name: "停止生成" })).toBeEnabled();
  await page.getByRole("button", { name: "停止生成" }).click();
  await settled(page, thread.id, stopped.id, "cancelled");
  await page.reload();
  await expect(card(page, stopped).getByText("已停止生成", { exact: true })).toBeVisible();
  await expect(card(page, stopped).getByText("【受控模型】第一段。", { exact: true })).toBeVisible();
  await picture(page, "stopped-retry-390");
  const retryPath = `/api/tasks/${stopped.id}/retry`;
  const uiRetry = page.waitForResponse(response => response.url().endsWith(retryPath));
  const [duplicate] = await Promise.all([api<Id>(page.request, retryPath, {}), card(page, stopped).getByRole("button", { name: "重试回复" }).click()]);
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

test("ISSUE-014/017 real HTTPS MCP and Assistant UI approval, denial, cancellation and failure retry", async ({ page, browser }) => {
  test.setTimeout(140_000);
  await signIn(page.request);
  const { fixture } = await models(page.request);
  const prefix = suffix();
  const connections = await api<Mcp[]>(page.request, "/api/mcp");
  const mcp = connections.find(entry => entry.name === "AI R1 HTTPS MCP 254d21b2") ?? await api<Mcp>(page.request, "/api/mcp", {
    name: "AI R1 HTTPS MCP " + prefix, scope: "system", url: fixtureOrigin + "/mcp", enabled: true, allowRead: true, auth: { kind: "none" },
  });
  expect(mcp.tools).toMatchObject([{ name: "lookup_round1_record", readOnly: true }, { name: "fail_round1_once", readOnly: true },
    { name: "mark_round1_checked", readOnly: false }]);
  const name = "[R2-DEV] MCP Bot " + prefix;
  const { bot, thread } = await privateThread(page.request, fixture.id, name, { kind: "system", published: true, mcpIds: [mcp.id] });
  const remoteRecord = async (id: string) => {
    const result = await api<{ preview: string }>(page.request, "/api/mcp", { action: "test", id: mcp.id,
      tool: { name: "lookup_round1_record", input: { recordId: id } } });
    return JSON.parse(result.preview) as { marker: string; marked: boolean; morning: number; afternoon: number[] };
  };
  const waiting = async (task: Turn, recordId: string) => {
    const tool = card(page, task).locator('[data-slot="tool-fallback-root"]');
    await expect(toolTrigger(page, task, "mark_round1_checked")).toContainText("等待审批");
    await expect(tool).toContainText(recordId);
    await expect(tool).toContainText(mcp.name);
    await expect(tool).toContainText("marked → true");
    await expect(tool.getByRole("button", { name: "批准执行" })).toBeVisible();
    const items = await api<{ id: string; name: string; preview: unknown }[]>(page.request, `/api/tasks/${task.id}/approvals`);
    expect(items).toHaveLength(1);
    expect(items[0].preview).toEqual({ kind: "round1_mark_checked", operation: "mark_round1_checked",
      connection: { name: mcp.name, version: mcp.version }, target: { recordId }, changes: { marked: true } });
    expect(JSON.stringify(items)).not.toMatch(privateToolFields);
    expect(JSON.stringify(await snapshot(page, thread.id))).not.toMatch(privateToolFields);
    return items[0];
  };
  const resolve = async (task: Turn, approved: boolean) => {
    await page.getByRole("button", { name: "待审批", exact: true }).click();
    await expect(toolTrigger(page, task, "mark_round1_checked")).toBeFocused();
    await card(page, task).getByRole("button", { name: approved ? "批准执行" : "拒绝", exact: true }).click();
    await expect(card(page, task).getByRole("button", { name: "批准执行" })).toHaveCount(0);
  };
  try {
    await page.goto("/?thread=" + thread.id);
    const read = await send(page, "/ai-fixture mcp-read " + prefix + "-read");
    await expect(toolTrigger(page, read, "lookup_round1_record")).toContainText("调用中");
    const response = await settled(page, thread.id, read.id);
    expect(response.reply?.body).toContain("AI_R1_READ_OK_V1");
    expect(await remoteRecord(prefix + "-read")).toMatchObject({ marker: "AI_R1_READ_OK_V1", morning: 5, afternoon: [3, 2, 2], marked: false });
    expect(await events(page, read)).toContain('"state":"started"');
    await toolTrigger(page, read, "lookup_round1_record").click();
    await expect(card(page, read).locator('[data-slot="tool-fallback-result"]')).toContainText('"marked": false');

    const writeId = prefix + "-approve";
    const write = await send(page, "/ai-fixture mcp-write " + writeId);
    const approval = await waiting(write, writeId);
    expect((await remoteRecord(writeId)).marked).toBe(false);
    const guest = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL });
    try {
      await register(guest.request, "AI 测试无权限账号");
      const forbidden = await guest.request.post(`/api/tasks/${write.id}/approvals`, { data: { id: approval.id, approved: true } });
      expect(forbidden.status()).toBe(404);
    } finally { await guest.close(); }
    await page.reload();
    await waiting(write, writeId);
    await picture(page, "mcp-waiting-approval");
    await page.setViewportSize({ width: 390, height: 844 });
    await waiting(write, writeId);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await card(page, write).getByRole("button", { name: "批准执行" }).scrollIntoViewIfNeeded();
    await expect(card(page, write).getByRole("button", { name: "批准执行" })).toBeInViewport();
    await expect(card(page, write).getByRole("button", { name: "拒绝" })).toBeInViewport();
    await picture(page, "mcp-approval-390");
    await page.setViewportSize({ width: 1366, height: 900 });
    await resolve(write, true);
    expect((await settled(page, thread.id, write.id)).reply?.body).toContain("AI_R1_WRITE_OK_V1");
    expect((await remoteRecord(writeId)).marked).toBe(true);
    expect((await page.request.post(`/api/tasks/${write.id}/approvals`, { data: { id: approval.id, approved: true } })).status()).toBe(409);

    const denyId = prefix + "-deny";
    const denied = await send(page, "/ai-fixture mcp-write " + denyId);
    await waiting(denied, denyId);
    await expect(card(page, denied)).not.toContainText(writeId);
    await picture(page, "mcp-second-target");
    await resolve(denied, false);
    const afterDenial = await settled(page, thread.id, denied.id);
    expect(afterDenial.execution.progress.tools[0].state).toBe("denied");
    expect(afterDenial.reply?.body).toBe("远程操作未执行。");
    expect((await remoteRecord(denyId)).marked).toBe(false);

    const stopId = prefix + "-stop";
    const stopped = await send(page, "/ai-fixture mcp-write " + stopId);
    await waiting(stopped, stopId);
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, stopped.id, "cancelled");
    expect((await remoteRecord(stopId)).marked).toBe(false);

    const failure = await send(page, "/ai-fixture mcp-fail " + prefix + "-fail");
    await settled(page, thread.id, failure.id, "needs_attention");
    await page.reload();
    await expect(toolTrigger(page, failure, "fail_round1_once")).toContainText("工具失败");
    await toolTrigger(page, failure, "fail_round1_once").click();
    const retryResponse = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${failure.id}/retry`));
    await card(page, failure).getByRole("button", { name: "重试同一请求" }).click();
    const retry: Id = await (await retryResponse).json();
    expect((await settled(page, thread.id, retry.id)).reply?.body).toContain("AI_R1_READ_OK_V1");
    const interrupted = await send(page, "/ai-fixture mcp-slow " + prefix + "-abort-read");
    await expect(toolTrigger(page, interrupted, "lookup_round1_record")).toContainText("调用中");
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, interrupted.id, "cancelled");
    await expect(toolTrigger(page, interrupted, "lookup_round1_record")).toContainText("已停止");
    const dispatchedId = prefix + "-abort-write";
    const dispatched = await send(page, "/ai-fixture mcp-slow-write " + dispatchedId);
    await waiting(dispatched, dispatchedId);
    await resolve(dispatched, true);
    await expect(toolTrigger(page, dispatched, "mark_round1_checked")).toContainText("调用中");
    expect((await remoteRecord(dispatchedId)).marked).toBe(false);
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, thread.id, dispatched.id, "cancelled");
    expect((await remoteRecord(dispatchedId)).marked).toBe(false);
    expect((await page.request.post(`/api/tasks/${dispatched.id}/retry`, { data: {} })).status()).toBe(409);
    for (const task of [write, denied, stopped, failure, retry, interrupted, dispatched]) await events(page, task);
    await page.reload();
    await toolTrigger(page, denied, "mark_round1_checked").click();
    await expect(card(page, denied)).toContainText(denyId);
    await toolTrigger(page, stopped, "mark_round1_checked").click();
    await expect(card(page, stopped)).toContainText(stopId);
    await page.goto("/admin");
    await page.getByRole("button", { name: "系统 MCP", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "系统 MCP" }).locator("[data-server-id]").filter({ hasText: mcp.name })).toBeVisible();
    await picture(page, "mcp-managed-connections");
    console.info("ISSUE-014/017 MCP", { threadId: thread.id, connectionId: mcp.id, version: mcp.version, recordPrefix: prefix, read: read.id, write: write.id,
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
  const recorded = (await snapshot(page, thread.id)).executions;
  for (const [task, version] of [[one, 1], [two, 2]] as const) {
    await expect(card(page, task).getByText(skillName, { exact: true })).toBeVisible();
    expect(recorded.find(row => row.id === task.id)?.progress.skills).toEqual([expect.objectContaining({ name: skillName, version })]);
    await expect(card(page, task).locator('[data-slot="tool-fallback-root"]')).toHaveCount(0);
  }
  expect(recorded.find(row => row.id === clean.id)?.progress.skills).toEqual([]);
  await expect(card(page, clean).getByText("本次未加载 Skill", { exact: true })).toBeVisible();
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
    await expect(settings.getByRole("button", { name: "添加 Bot" })).toBeVisible();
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
    await settings.getByRole("button", { name: "添加 Bot" }).click();
    await expect(page.getByRole("dialog", { name: "添加 Bot" }).getByRole("article", { name, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "频道设置" }).click();
    await settings.getByRole("button", { name: "添加 Bot" }).click();
    await expect(page.getByRole("dialog", { name: "添加 Bot" }).getByRole("article", { name, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await secondTab.close();

    const add = settings.getByRole("button", { name: "添加 Bot", exact: true });
    await page.getByRole("button", { name: "频道设置" }).click();
    await add.click();
    await picture(page, "channel-empty-binding-390");
    await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
    await expect(add).toBeFocused();
    await add.click();
    await page.getByRole("dialog", { name: "添加 Bot" }).getByRole("article", { name, exact: true })
      .getByRole("button", { name: "加入 Bot" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "频道设置" })).toContainText("1 智能体");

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
    const slow = await send(page, "/ai-fixture slow", name);
    const child = await openReplyFor(page, slow);
    await expect(card(page, slow).locator("[data-streamed-reply]")).toBeVisible();
    const queued = await api<{ tasks: Turn[] }>(page.request, `/api/threads/${child}/messages`, {
      text: `@${name} /ai-fixture no-summary`, clientId: randomUUID(), botIds: [bot.id],
    });
    expect(queued.tasks[0].state).toBe("queued");
    await expect(card(page, queued.tasks[0]).getByText("排队中", { exact: true })).toBeVisible();
    await draft("排队与完成时保留这条草稿");
    await picture(page, "channel-draft-running-390");
    await settled(page, child, slow.id);
    const next = await settled(page, child, queued.tasks[0].id);
    expect(next.execution.progress.summaries).toEqual([]);
    await preserved("排队与完成时保留这条草稿");

    const stopped = await send(page, "/ai-fixture slow", name);
    await expect(card(page, stopped).locator("[data-streamed-reply]")).toBeVisible();
    await draft("停止后保留草稿");
    await page.getByRole("button", { name: "停止任务" }).click();
    await settled(page, child, stopped.id, "cancelled");
    await preserved("停止后保留草稿");

    const failed = await send(page, "/ai-fixture fail-stream", name);
    await expect(card(page, failed).locator("[data-streamed-reply]")).toBeVisible();
    await draft("失败后保留草稿");
    await settled(page, child, failed.id, "failed");
    await preserved("失败后保留草稿");
    await sendButton.click();
    await expect.poll(async () => (await snapshot(page, child)).history.filter(row => row.body === "失败后保留草稿").length).toBe(1);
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
  await page.setViewportSize({ width: 900, height: 950 });
  await page.goto("/?thread=" + room.threadId);
  const mention = "AI 实际 Codex " + tag;
  const input = page.getByRole("textbox", { name: "消息" });
  const ordinary = await send(page, "合成排班问题。上午最多 5 人，下午 3、2、2 人。请直接给核对依据和结果，不生成文件。", mention);
  const child = await openReplyFor(page, ordinary);
  const ordinaryReply = await settled(page, child, ordinary.id);
  expect(ordinaryReply.reply?.body).toContain("5");
  expect(ordinaryReply.execution.progress).toMatchObject({ model: true, summaries: [] });
  console.info("Codex Local observed", { task: ordinary.id, publicSummary: false, textDeltas: (await events(page, ordinary)).match(/TEXT_MESSAGE_CONTENT/g)?.length });

  const one = await send(page, "请用文档工具做可下载 Markdown，标题严格为“合成周末活动方案.md”。虚构预算 1200 元，请活动召集人审阅。请将预算和审阅人都写入文档，文件确实就绪后在聊天中明确说明 1200 元并请活动召集人审阅。", mention);
  const first = await settled(page, child, one.id);
  const v1 = first.reply?.publication;
  expect(first.reply?.body).toMatch(/1200\s*元/);
  expect(first.reply?.body).toContain("活动召集人");
  expect(v1).toMatchObject({ title: "合成周末活动方案.md", version: 1 });
  expect(first.execution.progress.tools.some(tool => tool.name === "准备文档" && tool.state === "succeeded")).toBe(true);
  const originalCard = page.getByTestId("artifact-card").filter({ hasText: "第 1 版" });
  await originalCard.getByRole("button", { name: /引用此版本/ }).click();
  const stopped = await send(page, "修订已引用的 Markdown。标题继续是“合成周末活动方案.md”。将总预算改为 800 元，请活动召集人审阅。预算和审阅人都写入文件，文件就绪的聊天回复也请明确交代 800 元和请活动召集人审阅。", mention);
  await page.getByRole("button", { name: "停止任务" }).click();
  await settled(page, child, stopped.id, "cancelled");
  const two = await api<Id>(page.request, `/api/tasks/${stopped.id}/retry`, {});
  const second = await settled(page, child, two.id);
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
  const reviewResult = await settled(page, child, reviewTask.id);
  expect(reviewResult.reply?.body).toContain("1200");
  await expect(page.locator(`[data-message-id='${reviewResult.reply?.id}']`).locator("strong").filter({ hasText: "审阅结论" })).toBeVisible();
  await expect(input).toBeEditable();
  await picture(page, "codex-artifact-review");
  console.info("ISSUE-001/002/003/007/011", { threadId: room.threadId, ordinary: ordinary.id, v1, v2, review: reviewTask.id });
});

test("Round 2 old LAN baseline reproduces live draft loss, model reset and metadata-only images", async ({ page }) => {
  test.skip(process.env.BOTBOT_AI_OLD_BASELINE !== "true", "Run only on the prior LAN release");
  await signIn(page.request);
  const { codex } = await models(page.request);
  const { thread } = await privateThread(page.request, codex.id, "[R2-DEV] 基线复现 " + suffix());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?thread=" + thread.id);
  await chooseModel(page, modelName);
  const slow = await send(page, "/ai-fixture slow");
  await expect(card(page, slow).locator("[data-streamed-reply]")).toBeVisible();
  await page.getByRole("textbox", { name: "消息" }).fill("[R2-DEV] 运行中刷新草稿");
  await picture(page, "baseline-live-draft-before");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("");
  await expect(page.getByRole("button", { name: /^切换模型/ })).toHaveAttribute("title", "Codex Local");
  await picture(page, "baseline-live-draft-after");
  await page.getByRole("button", { name: "停止任务" }).click();
  await settled(page, thread.id, slow.id, "cancelled");
  await chooseModel(page, modelName);
  await uploadSample(page, "a");
  const task = await send(page, "/ai-fixture no-summary");
  const { execution, result } = await settled(page, thread.id, task.id);
  expect(result.history.find(row => row.id === execution.messageId)?.attachments).toBeUndefined();
  console.info("Round 2 baseline", { threadId: thread.id, oldBuild: "rnmbYMEmLALW1D-gcafVQ", draftLost: true, modelReset: true, messageHasImage: false });
});

test("ISSUE-016/018 same URL draft restoration, model recovery and two-tab idempotency", async ({ page, context }) => {
  test.setTimeout(130_000);
  await signIn(page.request);
  const { codex, fixture } = await models(page.request);
  const image = await imageModel(page.request);
  const { thread } = await privateThread(page.request, codex.id, "[R2-DEV] 草稿和模型 " + suffix());
  const other = await privateThread(page.request, fixture.id, "[R2-DEV] 独立会话 " + suffix());
  const href = "/?thread=" + thread.id;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(href);
  await chooseModel(page, modelName);
  const slow = await send(page, "/ai-fixture slow");
  await expect(card(page, slow).locator("[data-streamed-reply]")).toBeVisible();
  await chooseModel(page, image.name);
  const asset = await uploadSample(page, "a");
  const field = page.getByRole("textbox", { name: "消息" });
  const button = page.getByRole("button", { name: "发送", exact: true });
  const trigger = page.getByRole("button", { name: /^切换模型/ });
  const draftText = "[R2-DEV] 运行中刷新草稿 " + suffix();
  await field.fill(draftText);
  await field.press("Enter");
  await expect(button).toBeDisabled();
  await page.reload();
  await expect(field).toHaveValue(draftText);
  await expect(trigger).toHaveAttribute("title", image.name);
  await expect(page.getByRole("button", { name: "移除 sample.png" })).toBeVisible();
  await expect(page.getByText("草稿会保留，任务结束后可手动发送。")).toBeVisible();
  await picture(page, "draft-running-reload-390");
  await page.getByRole("button", { name: "停止任务" }).click();
  await settled(page, thread.id, slow.id, "cancelled");
  await page.goto(`/?thread=${other.thread.id}`);
  await expect(field).toHaveValue("");
  await expect(trigger).toHaveAttribute("title", modelName);
  await expect(page.getByRole("button", { name: "移除 sample.png" })).toHaveCount(0);
  await page.goto(href);
  await expect(field).toHaveValue(draftText);
  await expect(page.getByText("可以手动发送草稿。", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "移除 sample.png" })).toBeVisible();
  await chooseModel(page, "Bot 默认");
  await expect(trigger).toHaveAttribute("title", "Codex Local");
  await expect(button).toBeDisabled();
  await page.getByRole("button", { name: "移除 sample.png" }).click();
  await chooseModel(page, modelName);

  const peer = await context.newPage();
  try {
    await peer.goto(href);
    await expect(peer.getByRole("textbox", { name: "消息" })).toHaveValue(draftText);
    const ids: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await context.route("**/api/ag-ui", async route => {
      ids.push(route.request().postDataJSON().messages[0].id);
      if (ids.length === 2) release();
      await gate;
      return route.continue();
    });
    try {
      const submissions = [page, peer].map(tab => tab.waitForResponse(response => response.url().endsWith("/api/ag-ui")));
      await Promise.all([button.click(), peer.getByRole("button", { name: "发送", exact: true }).click()]);
      const outcomes = await Promise.all(submissions);
      const results: { tasks: Turn[] }[] = await Promise.all(outcomes.map(response => response.json()));
      expect(new Set(ids).size).toBe(1);
      expect(results[0].tasks[0].id).toBe(results[1].tasks[0].id);
      await settled(page, thread.id, results[0].tasks[0].id);
    } finally { release(); await context.unroute("**/api/ag-ui"); }
    await expect(field).toHaveValue("");
    await expect(peer.getByRole("textbox", { name: "消息" })).toHaveValue("");
    expect((await snapshot(page, thread.id)).history.filter(row => row.body === draftText)).toHaveLength(1);
  } finally { await peer.close(); }

  const sendReached = new Promise<() => void>(resolve => {
    void page.route("**/api/ag-ui", async route => {
      const response = await route.fetch();
      await new Promise<void>(release => resolve(release));
      await route.fulfill({ response });
    }, { times: 1 });
  });
  await field.fill("/ai-fixture no-summary");
  await button.click();
  const release = await sendReached;
  await field.fill("提交期间新增的草稿 " + suffix());
  const edited = await field.inputValue();
  release();
  await expect(page.getByText("BOTBOT_AI_FIXTURE_V1", { exact: false }).last()).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue(edited);

  const tempName = "[R2-DEV] 临时停用模型 " + suffix();
  const temporary = await api<Id>(page.request, "/api/admin/models", { name: tempName, providerId: fixture.providerId,
    modelId: "botbot-round1-fixture-v1", capabilities: { text: true, stream: true, tools: true, publicReasoningSummary: true } });
  await page.goto(`/?thread=${other.thread.id}`);
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/workspace")), chooseModel(page, tempName)]);
  await api(page.request, "/api/admin/models", { id: temporary.id, name: tempName, providerId: fixture.providerId,
    modelId: "botbot-round1-fixture-v1", enabled: false, capabilities: { tools: true, publicReasoningSummary: true } });
  await field.fill("/ai-fixture no-summary");
  const rejected = page.waitForResponse(response => response.url().endsWith("/api/ag-ui"));
  await button.click();
  expect((await rejected).status()).toBe(409);
  await expect(field).toHaveValue("/ai-fixture no-summary");
  await expect(page.getByText(/模型已停用。下一条将使用 Bot 默认模型/)).toBeVisible();
  await expect(trigger).toHaveAttribute("title", modelName);
  await picture(page, "model-fallback-390");
  const fallback = await send(page, "/ai-fixture no-summary");
  expect(fallback.modelVersionId).toBe(fixture.modelVersionId);
  expect(fallback.providerVersionId).toBe(fixture.providerVersionId);
  const executed = await settled(page, other.thread.id, fallback.id);
  expect(executed.execution.model).toMatchObject({ name: modelName, modelId: "botbot-round1-fixture-v1", used: true });
  await expect(card(page, fallback).getByText(/执行模型.*botbot-round1-fixture-v1/)).toBeVisible();
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("botbot.draft.")) throw new DOMException("Fixture storage quota", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  });
  await field.fill("浏览器拒绝写入时仍可手动发送的草稿");
  await expect(page.getByText("浏览器未保存草稿。请在离开或刷新前复制草稿内容。", { exact: true })).toBeVisible();
  await expect(page.getByText("可以手动发送草稿。", { exact: true })).toHaveCount(0);
  await expect(button).toBeEnabled();
  console.info("ISSUE-016/018", { threadId: thread.id, other: other.thread.id, assetId: asset.id, stopped: slow.id, fallback: fallback.id, sameDraftPosts: 1 });
});

test("ISSUE-019 sends two same-name PNGs to the image model and validates channel and private access", async ({ page, context, browser }) => {
  test.setTimeout(105_000);
  await signIn(page.request);
  const { codex } = await models(page.request);
  const image = await imageModel(page.request);
  expect(image.image).toBe(true);
  expect(codex.image).toBe(false);
  const name = "[R2-DEV] 图像像素 " + suffix();
  const { bot, thread } = await privateThread(page.request, codex.id, name);
  await page.goto(`/?thread=${thread.id}`);
  const input = page.getByRole("textbox", { name: "消息" });
  const trigger = page.getByRole("button", { name: /^切换模型/ });
  const button = page.getByRole("button", { name: "发送", exact: true });
  await expect(page.getByText(/Codex Local 不支持图片输入。/)).toBeVisible();
  await page.getByRole("button", { name: "添加素材", exact: true }).click();
  await expect(page.getByLabel("上传图片")).toBeDisabled();
  await page.getByRole("dialog", { name: "添加素材" }).getByRole("button", { name: "关闭" }).click();
  await chooseModel(page, image.name);
  const a = await uploadSample(page, "a");
  const phrase = "请回显图片像素校验值。";
  await input.fill(phrase);
  await chooseModel(page, "Bot 默认");
  await expect(trigger).toHaveAttribute("title", "Codex Local");
  await expect(button).toBeDisabled();
  await expect(page.getByRole("button", { name: "移除 sample.png" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await picture(page, "image-blocked-390");
  const sendRoute = `/api/threads/${thread.id}/messages`;
  const direct = await page.request.post(sendRoute, { data: { clientId: randomUUID(), text: phrase, options: { assetIds: [a.id] } } });
  expect(direct.status()).toBe(409);
  const staleRoute = await page.request.post(sendRoute, { data: { clientId: randomUUID(), text: phrase, options: { assetIds: [a.id] },
    modelRoutes: [{ botId: bot.id, modelVersionId: image.modelVersionId, providerVersionId: image.providerVersionId }] } });
  expect(staleRoute.status()).toBe(409);
  const temporaryName = "[R2-DEV] 临时图片模型 " + suffix();
  const temporaryConfig = { name: temporaryName, providerId: image.providerId, modelId: imageModelId, capabilities: { image: true } };
  const temporary = await api<Id>(page.request, "/api/admin/models", temporaryConfig);
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/workspace")), chooseModel(page, temporaryName)]);
  await api(page.request, "/api/admin/models", { ...temporaryConfig, id: temporary.id, enabled: false });
  const invalid = page.waitForResponse(response => response.url().endsWith("/api/ag-ui"));
  await button.click();
  expect((await invalid).status()).toBe(409);
  await expect(page.getByText(/模型已停用。下一条将使用 Bot 默认模型 Codex Local/)).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(page.getByRole("button", { name: "移除 sample.png" })).toBeVisible();
  await chooseModel(page, image.name);
  const first = await send(page, phrase);
  expect((await settled(page, thread.id, first.id)).reply?.body).toBe("BOTBOT_IMAGE_PIXELS_V1 " + sampleHashes.a);
  const b = await uploadSample(page, "b");
  const second = await send(page, phrase);
  const secondResult = await settled(page, thread.id, second.id);
  expect(secondResult.reply?.body).toBe("BOTBOT_IMAGE_PIXELS_V1 " + sampleHashes.b);
  expect(secondResult.result.history.find(row => row.id === secondResult.execution.messageId)?.attachments).toEqual([expect.objectContaining({ id: b.id })]);
  expect([first, second].every(task => task.modelVersionId === image.modelVersionId && task.providerVersionId === image.providerVersionId)).toBe(true);
  await page.reload();
  const pictures = page.getByRole("img", { name: "sample.png", exact: true });
  await expect(pictures).toHaveCount(2);
  for (const picture of await pictures.all()) await expect.poll(() => picture.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(32);
  await picture(page, "images-in-history-390");
  const channel = await api<Id & { threadId: string }>(context.request, "/api/channels", { name });
  await api(context.request, `/api/channels/${channel.id}`, { action: "bind", botId: bot.id });
  const { actor: owner } = await api<{ actor: Id }>(context.request, "/api/workspace");
  await page.goto(`/?thread=${channel.threadId}`);
  await page.evaluate(({ ownerId, threadId, assetId }) => {
    const key = `botbot.draft.v1.${ownerId}.${threadId}`;
    const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    localStorage.setItem(`${key}.${id}`, JSON.stringify({ id, text: "保留文字并恢复素材", assetIds: [assetId], botIds: [] }));
    localStorage.setItem(key, id);
  }, { ownerId: owner.id, threadId: channel.threadId, assetId: a.id });
  await page.reload();
  await expect(page.getByText(/部分草稿素材不存在或已失去访问权限/)).toBeVisible();
  await expect(button).toBeDisabled();
  await page.getByRole("button", { name: "移除 素材 1 不可用" }).click();
  await expect(input).toHaveValue("保留文字并恢复素材");
  await expect(button).toBeEnabled();
  const password = fixturePassword();
  const member = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL });
  try {
    const { email } = await register(member.request, "[R2-DEV] 图像频道成员", { password });
    const denied = await member.request.get(`/api/assets/${a.id}/content`);
    expect(denied.status()).toBe(404);
    await api(context.request, `/api/channels/${channel.id}`, { action: "invite", email });
    const { invites } = await api<{ invites: { id: string }[] }>(member.request, "/api/workspace");
    await api(member.request, "/api/channels/invitations", { id: invites[0].id, accept: true });
    const memberPage = await member.newPage();
    await memberPage.goto(`/?thread=${channel.threadId}`);
    const memberAsset = await uploadSample(memberPage, "a");
    const membershipPost = memberPage.waitForResponse(response => response.url().endsWith("/api/ag-ui"));
    await memberPage.getByRole("textbox", { name: "消息" }).fill("仅发给频道成员");
    await memberPage.getByRole("button", { name: "发送", exact: true }).click();
    expect((await (await membershipPost).json()).tasks).toEqual([]);
    expect((await context.request.get(`/api/assets/${memberAsset.id}/content`)).status()).toBe(200);
    expect((await member.request.post(`/api/threads/${channel.threadId}/messages`, { data: { clientId: randomUUID(), text: phrase,
      options: { assetIds: [a.id] }, botIds: [bot.id] } })).status()).toBe(404);
    await fillMention(memberPage, name, phrase);
    await expect(memberPage.getByText(/Codex Local 不支持图片输入。/)).toBeVisible();
    await chooseModel(memberPage, image.name);
    await uploadSample(memberPage, "b");
    const channelTask = await send(memberPage, phrase, name);
    const child = await openReplyFor(memberPage, channelTask);
    expect((await settled(memberPage, child, channelTask.id)).reply?.body).toBe("BOTBOT_IMAGE_PIXELS_V1 " + sampleHashes.b);
    await page.goto(`/?thread=${channel.threadId}`);
    await page.getByRole("textbox", { name: "消息" }).fill("频道所有者保留的草稿 " + suffix());
    await chooseModel(page, image.name);
    await expect(trigger).toHaveAttribute("title", image.name);
    await page.getByRole("button", { name: "切换会话侧栏" }).click();
    await page.getByRole("button", { name: "退出", exact: true }).click();
    await expect(page.getByRole("heading", { name: "登录工作区" })).toBeVisible();
    await page.getByLabel("邮箱").fill(email);
    await page.getByLabel("密码").fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.getByRole("button", { name: "切换会话侧栏" })).toBeVisible();
    await page.goto(`/?thread=${channel.threadId}`);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("");
    await expect(trigger).toHaveAccessibleName("切换模型，当前为 Bot 默认");
    console.info("ISSUE-019", { threadId: thread.id, channelThreadId: channel.threadId, first: first.id, second: second.id,
      channelTask: channelTask.id, model: imageModelId, profileId: image.id, route: image.providerVersionId, checksums: sampleHashes });
  } finally { await member.close(); }
});
