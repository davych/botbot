import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, expect, test, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/server/db";
import { tasks, threads, user } from "@/server/db/schema";
import { modelCatalog, providerList, putModel, putProvider } from "@/server/providers/config";
import { validateEndpoint } from "@/server/providers/network";
import { probeModel } from "@/server/providers/model";
import { botInput, modelInput, providerInput } from "@/shared/contracts/config";
import { runJob } from "@/server/agent/runner";
import { queueName, webQueue } from "@/server/queue";
import { saveBot } from "@/server/services/bots";
import { snapshot, submit } from "@/server/services/chat";
import { preview, publishSpec } from "@/server/services/artifacts";
import { saveStorage, storageInput } from "@/server/storage/config";
import { demoSpec } from "@/shared/contracts/slides";
import type { ProviderSelection } from "@/shared/contracts/chat";

afterAll(async () => { await (await webQueue()).stop(); await pool.end(); });

test("custom HTTPS, the exact trusted deployment base and the official DeepSeek base have separate access rules", () => {
  const endpoint = "http://litellm:4000/v1";
  vi.stubEnv("BOTBOT_DEMO", "false");
  vi.stubEnv("BOTBOT_OPENAI_COMPATIBLE_ENDPOINT", endpoint);
  try {
    expect(validateEndpoint({ kind: "openai", endpoint: endpoint + "/" })).toBe(endpoint);
    expect(validateEndpoint({ kind: "openai" })).toBe("https://api.openai.com/v1");
    expect(validateEndpoint({ kind: "openai", endpoint: "https://gateway.example.test/team/v1/" })).toBe("https://gateway.example.test/team/v1");
    expect(validateEndpoint({ kind: "deepseek" })).toBe("https://api.deepseek.com");
    expect(validateEndpoint({ kind: "deepseek", endpoint: "https://api.deepseek.com/v1" })).toBe("https://api.deepseek.com/v1");
    expect(() => validateEndpoint({ kind: "deepseek", endpoint })).toThrow();
    expect(() => validateEndpoint({ kind: "deepseek", endpoint: "https://gateway.example.test/v1" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: endpoint + "/other" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: endpoint + "?query=1" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: "http://other:4000/v1" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: "https://127.0.0.1/v1" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: "https://[::1]/v1" })).toThrow();
    expect(() => validateEndpoint({ kind: "openai", endpoint: "https://user:pass@gateway.example.test/v1" })).toThrow();
    vi.stubEnv("BOTBOT_OPENAI_COMPATIBLE_ENDPOINT", "");
    expect(() => validateEndpoint({ kind: "openai", endpoint })).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("direct OpenAI and DeepSeek SDKs sign and parse their own HTTP stream and retain history across a Bot model change", { timeout: 30_000 }, async () => {
  const seen: { path: string | undefined; auth: string | undefined; model: string }[] = [];
  const thinking: unknown[] = [];
  const declaredTools: string[][] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    seen.push({ path: req.url, auth: req.headers.authorization, model: body.model });
    thinking.push(body.thinking);
    declaredTools.push((body.tools ?? []).map((entry: { function: { name: string } }) => entry.function.name));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    function send(delta: object, finish_reason: string | null) {
      res.write("data: " + JSON.stringify({
        id: "botbot-test", object: "chat.completion.chunk", created: 1, model: body.model,
        choices: [{ index: 0, delta, finish_reason }],
      }) + "\n\n");
    }
    if (body.messages.at(-1)?.content?.includes("请写一份 Provider 活动通知")) {
      const args = JSON.stringify({ spec: { schemaVersion: 1, title: "Provider 活动通知", markdown: "## 活动安排\n\n周六 14:00 在社区教室集合。" } });
      send({ role: "assistant", tool_calls: [{ index: 0, id: "artifact-call", type: "function", function: { name: "create_document", arguments: args.slice(0, 45) } }] }, null);
      send({ tool_calls: [{ index: 0, function: { arguments: args.slice(45) } }] }, null);
      send({}, "tool_calls");
    } else {
      send({ role: "assistant", content: "OK" }, null);
      send({}, "stop");
    }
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
    const profiles: { id: string; versionId: string; connection: { id: string; versionId: string } }[] = [];
    for (const kind of ["openai", "deepseek"] as const) {
      const connection = await putProvider(admin, providerInput.parse({ kind, name: kind, apiKey: "fixture-" + kind, endpoint: origin + "/" + kind }));
      const model = await putModel(admin, modelInput.parse({ name: kind, providerId: connection.id, modelId: kind + "-stream-fixture", capabilities: { tools: true } }));
      expect(await probeModel(admin, model.id)).toEqual({ textAndStream: true });
      profiles.push({ ...model, connection });
    }
    expect(seen).toEqual([
      { path: "/openai/chat/completions", auth: "Bearer fixture-openai", model: "openai-stream-fixture" },
      { path: "/deepseek/chat/completions", auth: "Bearer fixture-deepseek", model: "deepseek-stream-fixture" },
    ]);
    const publicList = JSON.stringify(await providerList(admin));
    expect(publicList).not.toContain("fixture-openai");
    expect(publicList).not.toContain("fixture-deepseek");
    expect((await modelCatalog()).models.find(choice => choice.id === profiles[1].id)).toMatchObject({
      id: profiles[1].id, name: "deepseek", providerId: profiles[1].connection.id, provider: "deepseek",
      image: false, modelVersionId: profiles[1].versionId, providerVersionId: profiles[1].connection.versionId,
    });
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
    async function run(text: string, providerSelection?: ProviderSelection, afterSubmit?: () => Promise<void>) {
      const input = { threadId: thread.id, text, clientId: randomUUID(), providerSelection };
      const sent = await submit(admin, input);
      const taskId = sent.tasks[0].id;
      if (afterSubmit) {
        await afterSubmit();
        const repeated = await submit(admin, { ...input, providerSelection: undefined });
        expect(repeated.tasks[0].providerVersionId).toBe(sent.tasks[0].providerVersionId);
        expect(repeated.tasks[0].modelVersionId).toBe(sent.tasks[0].modelVersionId);
      }
      await db.update(tasks).set({ storageVersionId: storage.versionId }).where(eq(tasks.id, taskId));
      const row = await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) });
      await boss.cancel(queueName, row!.jobId!);
      await runJob(boss, { id: row!.jobId!, name: queueName, data: { taskId }, retryCount: 0,
        expireInSeconds: 600, heartbeatSeconds: 12, signal: new AbortController().signal });
      expect((await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) }))?.state).toBe("succeeded");
    }
    await run("Provider fixture 0");
    await saveBot(admin, botInput.parse({ ...props, id: bot.id, modelId: profiles[1].id }));
    await run("Provider fixture 1");
    expect((await snapshot(admin.id, thread.id)).history.map(row => row.body)).toEqual(["Provider fixture 0", "OK", "Provider fixture 1", "OK"]);
    expect((await preview(admin.id, artifact.id)).versionId).toBe(artifact.versionId);
    expect(seen.slice(2).map(row => row.auth)).toEqual(["Bearer fixture-openai", "Bearer fixture-deepseek"]);
    await saveBot(admin, botInput.parse({ ...props, id: bot.id, modelId: profiles[0].id }));
    const deepseek = { providerId: profiles[1].connection.id, modelProfileId: profiles[1].id };
    const newEndpoint = { id: deepseek.providerId, name: "deepseek", kind: "deepseek", endpoint: origin + "/deepseek-new" };
    const modelConfig = { id: deepseek.modelProfileId, providerId: deepseek.providerId, name: "deepseek", capabilities: { tools: true } };
    await expect(putProvider(admin, providerInput.parse(newEndpoint))).rejects.toMatchObject({ status: 409 });
    await putModel(admin, modelInput.parse({ ...modelConfig, modelId: "deepseek-flash" }));
    await run("排队后保留旧连接", deepseek, async () => {
      await putProvider(admin, providerInput.parse({ ...newEndpoint, apiKey: "fixture-deepseek-new" }));
      await putModel(admin, modelInput.parse({ ...modelConfig, modelId: "deepseek-v4-pro" }));
    });
    expect(seen.at(-1)).toEqual({ path: "/deepseek/chat/completions", auth: "Bearer fixture-deepseek", model: "deepseek-flash" });
    expect(thinking.at(-1)).toEqual({ type: "disabled" });
    await run("下一条使用新版本", deepseek);
    expect(seen.at(-1)).toEqual({ path: "/deepseek-new/chat/completions", auth: "Bearer fixture-deepseek-new", model: "deepseek-v4-pro" });
    expect(thinking.at(-1)).toEqual({ type: "disabled" });
    await run("默认仍然使用 Bot 模型");
    expect(seen.at(-1)?.path).toBe("/openai/chat/completions");
    for (const profile of profiles) {
      await saveBot(admin, botInput.parse({ ...props, id: bot.id, modelId: profile.id }));
      await run("请写一份 Provider 活动通知");
      expect(declaredTools.at(-1)).toContain("create_document");
      const history = (await snapshot(admin.id, thread.id)).history;
      const published = history.at(-1)?.publication;
      expect(published).toMatchObject({ title: "Provider 活动通知", version: 1 });
      expect(await preview(admin.id, published!.id, published!.versionId)).toMatchObject({
        kind: "document", spec: { markdown: expect.stringContaining("周六 14:00") },
      });
    }
  } finally {
    server.closeAllConnections();
    server.close();
    if (previousDemo === undefined) delete process.env.BOTBOT_DEMO;
    else process.env.BOTBOT_DEMO = previousDemo;
    if (previousOrigin === undefined) delete process.env.BOTBOT_TEST_PROVIDER_ORIGIN;
    else process.env.BOTBOT_TEST_PROVIDER_ORIGIN = previousOrigin;
  }
});
