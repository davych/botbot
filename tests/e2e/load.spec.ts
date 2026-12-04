import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import { register } from "./fixtures";

test("20 live SSE streams and five simultaneous Worker jobs reach a durable terminal state", async ({ context }) => {
  test.skip(process.env.BOTBOT_TEST_LOAD !== "true", "Set BOTBOT_TEST_LOAD=true and start Worker with BOTBOT_TEST_MODEL_DELAY=900 or higher.");
  const source = process.env.BOTBOT_TEST_URL ?? "http://localhost:5300";
  await register(context.request, "并发验收");
  const { id: botId } = await (await context.request.post("/api/bots", { data: { name: "Load Fixture", description: "Fixture only" } })).json();
  const threadIds = await Promise.all(Array.from({ length: 5 }, async (_, index) => ({
    id: (await (await context.request.post("/api/threads", { data: { botId, name: "Load " + index } })).json()).id as string,
  })));
  const cookie = (await context.cookies()).map(item => item.name + "=" + item.value).join("; ");
  const taskIds = await Promise.all(threadIds.map(async ({ id }) => {
    const response = await context.request.post("/api/threads/" + id + "/messages", {
      data: { text: "并发 fixture " + id, clientId: randomUUID() },
    });
    expect(response.status()).toBe(202);
    return (await response.json()).tasks[0].id as string;
  }));
  let connected = 0;
  let finished = 0;
  const interval = AbortSignal.timeout(50_000);
  const subscribers = taskIds.flatMap(id => Array.from({ length: 4 }, async () => {
    const response = await fetch(source + "/api/tasks/" + id + "/events", { headers: { Cookie: cookie }, signal: interval });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    connected++;
    const stream = await response.text();
    expect(stream).toContain("RUN_FINISHED");
    const ids = [...stream.matchAll(/^id: (\d+)$/gm)].map(match => Number(match[1]));
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
    finished++;
  }));
  const outstanding = Promise.all(subscribers);
  try {
    await expect.poll(() => connected, { timeout: 6000, intervals: [100] }).toBe(20);
    expect(finished).toBe(0);
    let peak = 0;
    while (finished < 20 && !interval.aborted) {
      const states = await Promise.all(threadIds.map(async ({ id }) => {
        const response = await context.request.get("/api/threads/" + id);
        return (await response.json()).recent[0]?.state as string;
      }));
      peak = Math.max(peak, states.filter(state => state === "running").length);
      if (peak === 5) break;
      await delay(150);
    }
    expect(peak).toBe(5);
    await outstanding;
    expect(finished).toBe(20);
  } finally {
    await outstanding.catch(() => {});
  }
});
