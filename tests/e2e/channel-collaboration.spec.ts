import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { CollaborationSnapshot } from "@/shared/contracts/collaboration";
import { measureTextContrast, register } from "./fixtures";

async function api<T>(request: APIRequestContext, path: string, data?: object) {
  const response = data ? await request.post(path, { data }) : await request.get(path);
  expect(response.ok(), path).toBe(true);
  return await response.json() as T;
}
type Id = { id: string };

test("channel search, long history and delivery recovery retain the reading position and message identity", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 901 });
  await register(context.request, "频道历史验收");
  const channel = await api<Id & { threadId: string }>(context.request, "/api/channels", { name: "历史与回执" });
  const endpoint = "/api/threads/" + channel.threadId;
  for (let index = 1; index <= 115; index++) {
    await api(context.request, endpoint + "/messages", { text: `登记条目 ${index} 号${index === 8 ? " · 旧名单锚点" : ""}`, clientId: randomUUID() });
  }
  await page.goto("/?thread=" + channel.threadId);
  const view = page.getByRole("region", { name: "会话消息", exact: true });
  await expect(view.getByText("登记条目 115 号", { exact: true })).toBeVisible();
  await expect(view.getByText("旧名单锚点", { exact: false })).toHaveCount(0);
  const anchor = view.locator("[data-message-id]").filter({ hasText: "登记条目 67 号" });
  await anchor.evaluate(node => node.scrollIntoView({ block: "start" }));
  const relativeTop = () => anchor.evaluate(node => Math.round(node.getBoundingClientRect().top - node.closest('[role="region"]')!.getBoundingClientRect().top));
  const before = await relativeTop();
  await view.getByRole("button", { name: "加载更早的消息", exact: true }).evaluate(node => (node as HTMLButtonElement).click());
  await expect(view.getByText("登记条目 16 号", { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs(await relativeTop() - before)).toBeLessThan(8);
  await api(context.request, endpoint + "/messages", { text: "读历史时收到的新消息", clientId: randomUUID() });
  const latest = page.getByRole("button", { name: /回到最新/ });
  await expect(latest).toContainText("1 条新消息");
  await expect.poll(async () => Math.abs(await relativeTop() - before)).toBeLessThan(8);
  await view.getByRole("button", { name: "加载更早的消息", exact: true }).evaluate(node => (node as HTMLButtonElement).click());
  await expect(view.getByText("旧名单锚点", { exact: false })).toHaveCount(1);
  const ids = await view.locator("[data-message-id]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-message-id")));
  expect(new Set(ids).size).toBe(ids.length);
  await latest.click();
  await expect(view.getByText("读历史时收到的新消息", { exact: true })).toBeInViewport();
  const openSearch = page.getByRole("button", { name: "搜索历史" });
  await openSearch.click();
  const search = page.getByRole("searchbox", { name: "消息或会话标题" });
  await expect(search).toBeFocused();
  await search.fill("旧名单锚点");
  await page.getByRole("button", { name: /登记条目 8 号 · 旧名单锚点/ }).click();
  await expect(page).toHaveURL(/message=/);
  await expect(view.locator("[data-search-hit]").getByText("登记条目 8 号 · 旧名单锚点", { exact: true })).toBeInViewport();
  await page.reload();
  await expect(view.getByText("登记条目 8 号 · 旧名单锚点", { exact: true })).toBeInViewport();
  await openSearch.click();
  await expect(search).toHaveValue("旧名单锚点");
  await search.press("Escape");
  await expect(openSearch).toBeFocused();
  await latest.click();
  await expect(page).not.toHaveURL(/message=/);
  const textbox = page.getByRole("textbox", { name: "消息", exact: true });
  const clientIds: string[] = [];
  const deferRejection = Promise.withResolvers<void>();
  await page.route("**/api/ag-ui", async route => {
    clientIds.push(route.request().postDataJSON().messages[0].id);
    await deferRejection.promise;
    await route.fulfill({ status: 409, json: { error: "验证时拒收这条消息" } });
  }, { times: 1 });
  await textbox.fill("同一发送标识恢复后再试");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const sending = view.locator('[data-delivery="sending"]').getByRole("status");
  try {
    await expect(sending).toHaveText("正在发送");
    expect((await measureTextContrast(sending)).contrast).toBeGreaterThanOrEqual(4.5);
  } finally { deferRejection.resolve(); }
  const failure = view.locator('[data-delivery="failed"]').getByRole("status");
  await expect(failure).toHaveText("发送失败 · 验证时拒收这条消息");
  expect((await measureTextContrast(failure)).contrast).toBeGreaterThanOrEqual(4.5);
  await page.reload();
  await expect(view.locator('[data-delivery="failed"]')).toBeVisible();
  await page.route("**/api/ag-ui", async route => {
    clientIds.push(route.request().postDataJSON().messages[0].id);
    await route.continue();
  }, { times: 1 });
  await view.getByRole("button", { name: "恢复到输入框" }).click();
  await expect(textbox).toBeFocused();
  await textbox.press("Enter");
  const receipt = view.locator("[data-message-id]").filter({ hasText: "同一发送标识恢复后再试" }).getByText("已发送", { exact: true });
  await expect(receipt).toBeVisible();
  expect((await measureTextContrast(receipt)).contrast).toBeGreaterThanOrEqual(4.5);
  expect(clientIds).toHaveLength(2);
  expect(clientIds[0]).toBe(clientIds[1]);
});

test("collaboration assigns roles, forwards one receipt per step and keeps version decisions distinct", async ({ page, context, browser, baseURL }) => {
  test.setTimeout(150_000);
  await register(context.request, "协作负责人");
  const channel = await api<Id & { threadId: string }>(context.request, "/api/channels", { name: "活动筹备协作" });
  const team = {
    lead: { id: "", name: "最终交付" }, proposal: { id: "", name: "活动方案" }, budget: { id: "", name: "预算专员" },
    review: { id: "", name: "独立审阅" }, reserve: { id: "", name: "候补预算" },
  };
  for (const bot of Object.values(team)) {
    bot.id = (await api<Id>(context.request, "/api/bots", { name: bot.name })).id;
    await api(context.request, "/api/channels/" + channel.id, { action: "bind", botId: bot.id });
  }
  await page.goto("/?thread=" + channel.threadId);
  await page.getByRole("button", { name: "分配任务", exact: true }).click();
  const form = page.getByRole("dialog", { name: "分配协作任务" });
  await form.getByLabel("任务要求").fill("筹备 20 人活动，总预算 1200 元，核对方案和物料。");
  await form.getByRole("combobox", { name: "交付负责人", exact: true }).selectOption(team.lead.id);
  await form.getByRole("combobox", { name: "方案", exact: true }).selectOption(team.proposal.id);
  await form.getByRole("combobox", { name: "预算", exact: true }).selectOption(team.budget.id);
  await form.getByRole("combobox", { name: "审阅", exact: true }).selectOption(team.review.id);
  await form.getByRole("button", { name: "发送协作任务" }).click();
  await expect(page).toHaveURL(/reply=/);
  const replyId = new URL(page.url()).searchParams.get("reply");
  const endpoint = "/api/threads/" + replyId + "/collaboration";
  const snapshot = () => api<CollaborationSnapshot>(context.request, endpoint);
  const first = await snapshot();
  expect(first.revisions[0].steps.map(row => row.role)).toEqual(["proposal", "budget", "review", "lead"]);
  await expect.poll(async () => (await snapshot()).revisions[0].steps.map(row => row.state), { timeout: 55_000 })
    .toEqual(["succeeded", "succeeded", "succeeded", "succeeded"]);
  const completed = (await snapshot()).revisions[0];
  expect(completed.steps.filter(row => row.role !== "lead").map(row => Boolean(row.receiptSummary))).toEqual([true, true, true]);
  const lead = completed.steps.find(row => row.role === "lead")!;
  const events = await context.request.post("/api/ag-ui", { headers: { Accept: "text/event-stream" }, data: {
    threadId: replyId, runId: lead.id, state: {}, tools: [], context: [], messages: [], forwardedProps: { operation: "events", taskId: lead.id },
  } });
  expect(events.ok()).toBe(true);
  const handoff = (await events.text()).split("\n").filter(line => line.startsWith("data: "))
    .map(line => JSON.parse(line.slice(6))).find(event => event.value?.kind === "collaboration");
  expect(handoff?.value).toMatchObject({ role: "lead", version: 1, receipts: completed.steps.slice(0, 3).map(row => row.id) });
  await page.getByRole("button", { name: /^待处理/ }).click();
  const work = page.getByRole("dialog", { name: "待处理任务" });
  await expect(work.getByRole("button", { name: /活动筹备协作.*待业务确认/ })).toBeVisible();
  await work.getByRole("button", { name: /活动筹备协作.*待业务确认/ }).click();
  await expect(work).toHaveCount(0);
  await expect(page).toHaveURL(/message=/);
  const reply = page.getByRole("region", { name: "回复线程", exact: true });
  await page.goto("/?thread=" + channel.threadId + "&reply=" + replyId);
  const firstReceipt = reply.locator('[data-collaboration-receipt="proposal"]');
  await expect(firstReceipt.locator("[data-receipt-summary]")).toBeVisible();
  await expect(firstReceipt.locator("details")).toHaveJSProperty("open", false);
  await firstReceipt.locator("summary").click();
  await expect(firstReceipt.getByText(/总预算 1200 元/)).toBeVisible();
  await firstReceipt.locator("summary").click();
  await reply.getByRole("button", { name: "协作任务", exact: true }).click();
  const plan = page.getByRole("dialog", { name: "协作任务" });
  await expect(plan.getByRole("list", { name: "任务分工" }).getByText("预算 · 预算专员")).toBeVisible();
  await plan.getByRole("button", { name: "记录业务决定" }).click();
  await plan.getByRole("button", { name: "确认", exact: true }).click();
  await expect(plan.getByText("已确认交付", { exact: true })).toBeVisible();
  const duplicate = await api(context.request, endpoint, { action: "decide", decision: "accepted", version: 1 });
  expect(duplicate).toMatchObject({ decision: "accepted", version: 1 });
  expect((await context.request.post(endpoint, { data: { action: "decide", decision: "needs_changes", version: 1 } })).status()).toBe(409);
  await plan.getByRole("button", { name: "更新当前任务" }).click();
  await plan.getByLabel("更新后的任务要求").fill("更新为 30 人，总预算从 1200 元降为 800 元，方案、预算和审阅均更新。");
  await plan.getByRole("button", { name: "发送新版要求" }).click();
  await expect(plan.getByText("第 2 版 · 当前", { exact: true })).toBeAttached();
  await expect.poll(async () => (await snapshot()).revisions[0].steps.map(row => row.state), { timeout: 55_000 })
    .toEqual(["succeeded", "succeeded", "succeeded", "succeeded"]);
  expect((await snapshot()).revisions[0].steps.filter(row => row.role !== "lead" && row.receiptSummary)).toHaveLength(3);
  expect((await snapshot()).revisions.map(row => [row.version, row.decision])).toEqual([[2, null], [1, "accepted"]]);
  await plan.getByRole("combobox", { name: "执行版本" }).selectOption("1");
  await expect(plan.getByText("筹备 20 人活动，总预算 1200 元，核对方案和物料。", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(reply.getByRole("button", { name: "协作任务", exact: true })).toBeVisible();
  const outsider = await browser.newContext({ baseURL });
  try {
    await register(outsider.request, "无权限访客");
    expect((await outsider.request.get(endpoint)).status()).toBe(404);
    expect((await outsider.request.post(endpoint, { data: { action: "decide", decision: "accepted", version: 2 } })).status()).toBe(404);
  } finally { await outsider.close(); }
});

test("stopping and reassigning one step preserves the other channel and each earlier receipt", async ({ context }) => {
  test.setTimeout(90_000);
  await register(context.request, "指派变更验收");
  const primary = await api<Id & { threadId: string }>(context.request, "/api/channels", { name: "指派与回交" });
  const secondary = await api<Id & { threadId: string }>(context.request, "/api/channels", { name: "无关任务" });
  const names = ["主案专员", "旧预算员", "新预算员", "负责人"];
  const bots = await Promise.all(names.map(name => api<Id>(context.request, "/api/bots", { name })));
  for (const bot of bots) await api(context.request, "/api/channels/" + primary.id, { action: "bind", botId: bot.id });
  await api(context.request, "/api/channels/" + secondary.id, { action: "bind", botId: bots[3].id });
  async function send(threadId: string, indexes: number[], roles: string[]) {
    const brief = "登记 20 人并分别回交，预算上限 1200 元。";
    return await api<{ replyThreadId: string }>(context.request, "/api/threads/" + threadId + "/messages", {
      clientId: randomUUID(), text: indexes.map(index => "@" + names[index]).join(" ") + " " + brief,
      botIds: indexes.map(index => bots[index].id), selectedMentions: true,
      options: { collaboration: { brief, assignments: indexes.map((index, step) => ({ botId: bots[index].id, role: roles[step] })) } },
    });
  }
  const [affected, independent] = await Promise.all([
    send(primary.threadId, [0, 1, 3], ["proposal", "budget", "lead"]),
    send(secondary.threadId, [3], ["lead"]),
  ]);
  const firstUrl = "/api/threads/" + affected.replyThreadId + "/collaboration";
  const otherUrl = "/api/threads/" + independent.replyThreadId + "/collaboration";
  const original = (await api<CollaborationSnapshot>(context.request, firstUrl)).revisions[0].steps.find(step => step.role === "budget")!;
  await api(context.request, "/api/ag-ui", { threadId: affected.replyThreadId, runId: original.id, state: {}, tools: [], messages: [], context: [],
    forwardedProps: { operation: "cancel", taskId: original.id } });
  const replacement = { action: "reassign", version: 1, taskId: original.id, botId: bots[2].id };
  const [once, again] = await Promise.all([api<Id>(context.request, firstUrl, replacement), api<Id>(context.request, firstUrl, replacement)]);
  expect(once.id).toBe(again.id);
  await expect.poll(async () => {
    const state = (await api<CollaborationSnapshot>(context.request, firstUrl)).revisions[0];
    return state.steps.find(step => step.id === once.id)?.state;
  }, { timeout: 55_000 }).toBe("succeeded");
  await expect.poll(async () => (await api<CollaborationSnapshot>(context.request, otherUrl)).revisions[0].steps[0].state,
    { timeout: 30_000 }).toBe("succeeded");
  await expect.poll(async () => (await api<CollaborationSnapshot>(context.request, firstUrl)).revisions[0].steps.find(step => step.role === "lead")?.state,
    { timeout: 45_000 }).toBe("succeeded");
  const done = (await api<CollaborationSnapshot>(context.request, firstUrl)).revisions[0].steps;
  expect(done.find(step => step.id === original.id)).toMatchObject({ state: "cancelled", messageId: null });
  expect(done.find(step => step.id === once.id)).toMatchObject({ replacementOf: original.id, state: "succeeded", botName: "新预算员" });
  expect(done.filter(step => step.role === "proposal")).toHaveLength(1);
});
