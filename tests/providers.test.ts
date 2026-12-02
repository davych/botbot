import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "@/server/db";
import { user } from "@/server/db/schema";
import { providerList, putModel, putProvider } from "@/server/providers/config";
import { probeModel } from "@/server/providers/model";
import { modelInput, providerInput } from "@/shared/contracts/config";

afterAll(() => pool.end());

test("direct OpenAI and DeepSeek SDKs each sign and parse their own controlled HTTP stream", async () => {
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
    for (const kind of ["openai", "deepseek"] as const) {
      const connection = await putProvider(admin, providerInput.parse({ kind, name: kind, apiKey: "fixture-" + kind, endpoint: origin + "/" + kind }));
      const model = await putModel(admin, modelInput.parse({ name: kind, providerId: connection.id, modelId: kind + "-stream-fixture", capabilities: {} }));
      expect(await probeModel(admin, model.id)).toEqual({ textAndStream: true });
    }
    expect(seen).toEqual([
      { path: "/openai/chat/completions", auth: "Bearer fixture-openai", model: "openai-stream-fixture" },
      { path: "/deepseek/chat/completions", auth: "Bearer fixture-deepseek", model: "deepseek-stream-fixture" },
    ]);
    const publicList = JSON.stringify(await providerList(admin));
    expect(publicList).not.toContain("fixture-openai");
    expect(publicList).not.toContain("fixture-deepseek");
  } finally {
    server.closeAllConnections();
    server.close();
    if (previousDemo === undefined) delete process.env.BOTBOT_DEMO;
    else process.env.BOTBOT_DEMO = previousDemo;
    if (previousOrigin === undefined) delete process.env.BOTBOT_TEST_PROVIDER_ORIGIN;
    else process.env.BOTBOT_TEST_PROVIDER_ORIGIN = previousOrigin;
  }
});
