import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/server/db";
import { tasks, threads, user } from "@/server/db/schema";
import { providerList, putModel, putProvider } from "@/server/providers/config";
import { probeModel } from "@/server/providers/model";
import { botInput, modelInput, providerInput } from "@/shared/contracts/config";
import { runJob } from "@/server/agent/runner";
import { queueName, webQueue } from "@/server/queue";
import { saveBot } from "@/server/services/bots";
import { snapshot, submit } from "@/server/services/chat";
import { preview, publishSpec } from "@/server/services/artifacts";
import { saveStorage, storageInput } from "@/server/storage/config";
import { demoSpec } from "@/shared/contracts/slides";

afterAll(async () => { await (await webQueue()).stop(); await pool.end(); });

test("direct OpenAI and DeepSeek SDKs sign and parse their own HTTP stream and retain history across a Bot model change", { timeout: 30_000 }, async () => {
  const seen: { path: string | undefined; auth: string | undefined; model: string }[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    seen.push({ path: req.url, auth: req.headers.authorization, model: body.model });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    function send(delta: object, finish_reason: string | null) {
      res.write("data: " + JSON.stringify({
        id: "botbot-test", object: "chat.completion.chunk", created: 1, model: body.model,
        choices: [{ index: 0, delta, finish_reason }],
      }) + "\n\n");
    }
    send({ role: "assistant", content: "OK" }, null);
    send({}, "stop");
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test endpoint failed");
  const origin = "http://127.0.0.1:" + address.port;
  const previousDemo = process.env.BOTBOT_DEMO;
  const previousOrigin = process.env.BOTBOT_TEST_PROVIDER_ORIGIN;
  process.env.BOTBOT_DEMO = "true";
  process.env.BOTBOT_TEST_PROVIDER_ORIGIN = origin;
  const id = randomUUID();
  const admin = { id, name: "Fixture", role: "admin" as const };
  try {
    await db.insert(user).values({ id, name: admin.name, email: id + "@example.test", role: "admin" });
    const profiles = [];
    for (const kind of ["openai", "deepseek"] as const) {
      const connection = await putProvider(admin, providerInput.parse({ kind, name: kind, apiKey: "fixture-" + kind, endpoint: origin + "/" + kind }));
      const model = await putModel(admin, modelInput.parse({ name: kind, providerId: connection.id, modelId: kind + "-stream-fixture", capabilities: {} }));
      expect(await probeModel(admin, model.id)).toEqual({ textAndStream: true });
      profiles.push(model);
    }
    expect(seen).toEqual([
      { path: "/openai/chat/completions", auth: "Bearer fixture-openai", model: "openai-stream-fixture" },
      { path: "/deepseek/chat/completions", auth: "Bearer fixture-deepseek", model: "deepseek-stream-fixture" },
    ]);
    const publicList = JSON.stringify(await providerList(admin));
    expect(publicList).not.toContain("fixture-openai");
    expect(publicList).not.toContain("fixture-deepseek");
    const props = { name: "Switch Fixture", description: "Reply with OK" };
    const bot = await saveBot(admin, botInput.parse({ ...props, modelId: profiles[0].id }));
    const [thread] = await db.insert(threads).values({ ownerId: admin.id, botId: bot.id, name: "Provider switch" }).returning();
    const storage = await saveStorage(admin, storageInput.parse({
      name: "Provider switch fixture", kind: "minio", endpoint: process.env.MINIO_ENDPOINT,
      bucket: process.env.MINIO_BUCKET, region: "us-east-1", prefix: "provider-switch/" + id,
      credentials: { accessKeyId: process.env.MINIO_ROOT_USER, secretAccessKey: process.env.MINIO_ROOT_PASSWORD },
    }));
    const artifact = await publishSpec({ actorId: admin.id, threadId: thread.id, spec: demoSpec, storageId: storage.versionId });
    const boss = await webQueue();
    for (const [index, profile] of profiles.entries()) {
      if (index > 0) await saveBot(admin, botInput.parse({ ...props, id: bot.id, modelId: profile.id }));
      const sent = await submit(admin, { threadId: thread.id, text: "Provider fixture " + index, clientId: randomUUID() });
      const taskId = sent.tasks[0].id;
      const row = await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) });
      await boss.cancel(queueName, row!.jobId!);
      await runJob(boss, { id: row!.jobId!, name: queueName, data: { taskId }, retryCount: 0,
        expireInSeconds: 600, heartbeatSeconds: 12, signal: new AbortController().signal });
      expect((await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) }))?.state).toBe("succeeded");
    }
    expect((await snapshot(admin.id, thread.id)).history.map(row => row.body)).toEqual(["Provider fixture 0", "OK", "Provider fixture 1", "OK"]);
    expect((await preview(admin.id, artifact.id)).versionId).toBe(artifact.versionId);
    expect(seen.slice(2).map(row => row.auth)).toEqual(["Bearer fixture-openai", "Bearer fixture-deepseek"]);
  } finally {
    server.closeAllConnections();
    server.close();
    if (previousDemo === undefined) delete process.env.BOTBOT_DEMO;
    else process.env.BOTBOT_DEMO = previousDemo;
    if (previousOrigin === undefined) delete process.env.BOTBOT_TEST_PROVIDER_ORIGIN;
    else process.env.BOTBOT_TEST_PROVIDER_ORIGIN = previousOrigin;
  }
});
