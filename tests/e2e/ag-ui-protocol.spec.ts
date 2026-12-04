import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { EventSchema, RunFinishedEventSchema, RunStartedEventSchema } from "@ag-ui/core/schemas";
import { adminContext, register } from "./fixtures";

const fixture = process.env.BOTBOT_AG_UI_FIXTURE_URL;
const modelKeyFile = process.env.BOTBOT_AI_MODEL_KEY_FILE;
const base = (threadId: string, runId: string) => ({ threadId, runId, context: [], tools: [], state: {}, messages: [] });
async function create<T>(request: APIRequestContext, url: string, data: object) {
  const response = await request.post(url, { data });
  expect(response.ok(), url).toBe(true);
  return await response.json() as T;
}
async function stream(request: APIRequestContext, input: object) {
  const response = await request.post("/api/ag-ui", { headers: { Accept: "text/event-stream" }, data: input });
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("text/event-stream");
  const events = (await response.text()).split("\n\n").flatMap(frame => {
    const line = frame.split("\n").find(line => line.startsWith("data: "));
    return line ? [EventSchema.parse(JSON.parse(line.slice(6)))] : [];
  });
  return { events, taskId: response.headers()["x-botbot-task-id"] };
}
const types = (events: BaseEvent[]) => events.map(event => event.type);

test("AG-UI interrupts, authorization, resume, cancellation and ordered replay", async ({ browser, baseURL }) => {
  test.skip(!fixture || !modelKeyFile, "Requires the controlled AG-UI and MCP fixture");
  test.setTimeout(120_000);
  const admin = await adminContext(browser);
  const member = await browser.newContext({ baseURL });
  const stranger = await browser.newContext({ baseURL });
  try {
    await register(member.request, "协议操作员");
    await register(stranger.request, "未授权操作员");
    const provider = await create<{ id: string }>(admin.request, "/api/admin/providers", {
      kind: "openai", name: "AG-UI 验收 " + randomUUID().slice(0, 8), endpoint: fixture + "/v1",
      apiKey: (await readFile(modelKeyFile!, "utf8")).trim(),
    });
    const model = await create<{ id: string }>(admin.request, "/api/admin/models", {
      name: "AG-UI 验收模型", providerId: provider.id, modelId: "botbot-round1-fixture-v1",
      capabilities: { tools: true, publicReasoningSummary: true },
    });
    const connection = await create<{ id: string; tools: { name: string }[] }>(member.request, "/api/mcp", {
      name: "排班核对", url: fixture + "/mcp", scope: "private", enabled: true, allowRead: true,
    });
    expect(connection.tools.map(tool => tool.name)).toContain("mark_round1_checked");
    expect((await stranger.request.post("/api/mcp", { data: { id: connection.id, action: "disconnect" } })).status()).toBe(404);
    const bot = await create<{ id: string }>(member.request, "/api/bots", {
      name: "审批助手", description: "验证合成排班", modelId: model.id, mcpIds: [connection.id],
    });
    const thread = await create<{ id: string }>(member.request, "/api/threads", { botId: bot.id });
    const page = await member.newPage();
    await page.goto("/?thread=" + thread.id);

    const seed = randomUUID().slice(0, 8);
    for (const approved of [true, false]) {
      const runId = randomUUID();
      const text = `/ai-fixture mcp-write ${approved ? "allow" : "deny"}-${seed}`;
      const input = { ...base(thread.id, runId), messages: [{ role: "user", id: runId, content: text }] };
      const first = await stream(member.request, input);
      expect(RunStartedEventSchema.parse(first.events[0])).toMatchObject({ threadId: thread.id, runId });
      expect(types(first.events)).toEqual(expect.arrayContaining([
        EventType.STATE_SNAPSHOT, EventType.TOOL_CALL_START, EventType.TOOL_CALL_ARGS, EventType.TOOL_CALL_END,
      ]));
      const outcome = RunFinishedEventSchema.parse(first.events.at(-1)).outcome;
      expect(outcome?.type).toBe("interrupt");
      if (outcome?.type !== "interrupt") throw new Error("Fixture did not interrupt");
      const interruptId = outcome.interrupts[0].id;
      const resume = { ...base(thread.id, randomUUID()), parentRunId: runId,
        resume: [{ interruptId, status: "resolved", payload: { approved } }] };
      expect((await stranger.request.post("/api/ag-ui", { data: resume })).status()).toBe(404);
      await page.reload();
      await expect(page.getByText("等待工具确认", { exact: true })).toBeVisible();
      const same = await stream(member.request, input);
      expect(same.taskId).toBe(first.taskId);
      const resumed = page.waitForRequest(request => request.url().endsWith("/api/ag-ui") && request.postDataJSON()?.resume?.length);
      await page.getByRole("button", { name: approved ? "批准执行" : "拒绝", exact: true }).click();
      expect((await resumed).postDataJSON().resume[0]).toMatchObject({ interruptId, payload: { approved } });
      if (approved) {
        await expect(page.getByText("AI_R1_WRITE_OK_V1。", { exact: false })).toBeVisible();
      }
      const continued = await stream(member.request, resume);
      expect(types(continued.events)).toContain(EventType.TOOL_CALL_RESULT);
      expect(RunStartedEventSchema.parse(continued.events[0])).toMatchObject({ threadId: thread.id, runId: resume.runId, parentRunId: runId });
      expect(types(continued.events).at(-1)).toBe(EventType.RUN_FINISHED);
      if (!approved) {
        await page.reload();
        await expect(page.getByText("远程操作未执行。", { exact: false })).toBeVisible();
      }
      const persisted = await (await member.request.get("/api/threads/" + thread.id)).json();
      expect(persisted.history.filter((row: { body: string }) => row.body === text)).toHaveLength(1);
      expect(persisted.history.filter((row: { replyTaskId: string }) => row.replyTaskId === first.taskId)).toHaveLength(1);
    }
    const prompt = "/ai-fixture slow";
    let intercepted = false;
    await page.route("**/api/ag-ui", async route => {
      if (!intercepted && route.request().postDataJSON()?.forwardedProps?.operation === "events") {
        intercepted = true;
        await route.abort();
      } else await route.continue();
    });
    await page.getByRole("textbox", { name: "消息", exact: true }).fill(prompt);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.getByText("公开推理摘要", { exact: true })).toBeVisible();
    const composer = page.getByRole("textbox", { name: "消息", exact: true });
    await composer.fill("/ai-fixture no-summary");
    await page.getByRole("button", { name: "停止生成" }).click();
    await expect(page.getByText("已停止生成", { exact: true })).toBeVisible();
    await expect(composer).toHaveValue("/ai-fixture no-summary");
    expect(intercepted).toBe(true);
    const snapshot = await (await member.request.get("/api/threads/" + thread.id)).json();
    const current = snapshot.recent.find((row: { state: string }) => row.state === "cancelled");
    expect(current).toBeTruthy();
    const replay = await stream(member.request, { ...base(thread.id, current.id),
      forwardedProps: { operation: "events", taskId: current.id, afterSeq: 0 } });
    expect(types(replay.events)).toEqual(expect.arrayContaining([EventType.REASONING_MESSAGE_CONTENT, EventType.RUN_FINISHED]));
    expect(RunFinishedEventSchema.parse(replay.events.at(-1)).outcome).toEqual({ type: "cancelled" });
    const sequences = replay.events.map(event => event.metadata?.botbotCursor?.seq);
    expect(sequences).toEqual([...new Set(sequences)].sort((a, b) => a - b));
    const submitted = page.waitForResponse(response => response.url().endsWith("/api/ag-ui")
      && response.request().postDataJSON()?.messages?.[0]?.content === "/ai-fixture no-summary");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const submittedResult = await (await submitted).json();
    await expect.poll(async () => {
      const result = await (await member.request.get("/api/threads/" + thread.id)).json();
      return result.recent.find((row: { id: string }) => row.id === submittedResult.tasks[0].id)?.state;
    }, { timeout: 25_000 }).toBe("succeeded");
  } finally { await Promise.all([admin.close(), member.close(), stranger.close()]); }
});
