import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { register } from "./fixtures";

test("idempotent send, reload resumes with GET, cancellation reaches a running job", async ({ page, context }) => {
  await register(context.request, "异步任务用户");
  const workspace = await (await context.request.get("/api/workspace")).json();
  const id = workspace.threads[0].id;
  const url = "/api/threads/" + id + "/messages";
  const input = { text: "把社区共创活动安排成任务", clientId: randomUUID() };
  const [a, b] = await Promise.all([context.request.post(url, { data: input }), context.request.post(url, { data: input })]);
  expect(a.status()).toBe(202);
  expect(b.status()).toBe(202);
  const [first, repeated] = await Promise.all([a.json(), b.json()]);
  expect([repeated.message.id, repeated.tasks[0].id]).toEqual([first.message.id, first.tasks[0].id]);
  const sends: string[] = [];
  page.on("request", request => { if (request.method() === "POST") sends.push(request.url()); });
  await page.goto("/?thread=" + id);
  await page.reload();
  await expect(page.getByText("我们可以先整理目标与约束", { exact: false })).toHaveCount(1);
  expect(sends.filter(url => url.endsWith("/api/ag-ui"))).toHaveLength(0);

  await page.getByRole("textbox", { name: "消息" }).fill("这个任务允许停止");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.getByText("Bot 正在运行", { exact: true })).toBeVisible();
  const [cancelled] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/cancel") && response.request().method() === "POST"),
    page.getByRole("button", { name: "停止任务" }).click(),
  ]);
  const cancelId = new URL(cancelled.url()).pathname.split("/")[3];
  expect(cancelled.ok()).toBe(true);
  await expect.poll(async () => {
    const snapshot = await (await context.request.get("/api/threads/" + id)).json();
    return snapshot.recent.find((row: { id: string }) => row.id === cancelId)?.state;
  }).toBe("cancelled");

  const broken = await context.request.post(url, { data: { text: "/fixture-interrupt 演示不完整的模型流", clientId: randomUUID() } });
  const brokenId = (await broken.json()).tasks[0].id;
  await expect.poll(async () => {
    const snapshot = await (await context.request.get("/api/threads/" + id)).json();
    return snapshot.recent.find((row: { id: string }) => row.id === brokenId)?.state;
  }, { timeout: 15000 }).toBe("failed");
  const stream = await context.request.get("/api/tasks/" + brokenId + "/events");
  expect(stream.status()).toBe(200);
  const source = await stream.text();
  expect(source).toContain("RUN_ERROR");
  expect(source).not.toContain("RUN_FINISHED");
});
