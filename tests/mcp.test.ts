import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { afterAll, expect, test, vi } from "vitest";
import { db, pool } from "@/server/db";
import { channelInvitations, checkpoints, messages, tasks, threadContexts, threads, toolCalls, user, userBotMemories } from "@/server/db/schema";
import { saveConnection, remoteTools } from "@/server/mcp/config";
import { mcpUrl } from "@/server/mcp/network";
import { discoverTools } from "@/server/mcp/transport";
import { mcpInput } from "@/shared/contracts/mcp";
import { approvals, respond } from "@/server/agent/approvals";
import { runJob } from "@/server/agent/runner";
import { queueName, webQueue } from "@/server/queue";
import { saveBot } from "@/server/services/bots";
import { botInput } from "@/shared/contracts/config";
import { answerInvite, channelList, createChannel, manageChannel } from "@/server/services/channels";
import { buildContext } from "@/server/agent/context";
import { botContent } from "@/server/services/bot-content";
import { newThread } from "@/server/services/threads";
import { snapshot, submit } from "@/server/services/chat";

afterAll(async () => {
  await (await webQueue()).stop();
  await pool.end();
});

test("HTTPS allowlist and special-address policy reject unapproved destinations", () => {
  expect(() => mcpUrl("http://127.0.0.1:7000/mcp")).toThrow();
  expect(() => mcpUrl("https://169.254.169.254/")).toThrow();
  expect(() => mcpUrl("https://service.example/mcp")).toThrow();
});

test("channel writes require approval and use only channel credentials and context", { timeout: 45_000 }, async () => {
  const executed: { path: string | undefined; auth: string | undefined }[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") { response.writeHead(405).end(); return; }
    let body = "";
    for await (const chunk of request) body += chunk;
    const rpc = JSON.parse(body);
    if (rpc.id === undefined) { response.writeHead(202).end(); return; }
    let result;
    if (rpc.method === "initialize") result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "local-fixture", version: "1" } };
    else if (rpc.method === "tools/list") result = { tools: [{
      name: "record", description: "Save a synthetic fixture record.", inputSchema: { type: "object", additionalProperties: false },
    }] };
    else if (rpc.method === "tools/call") {
      executed.push({ path: request.url, auth: request.headers.authorization });
      result = { content: [{ type: "text", text: "Fixture record saved. " + request.headers.authorization }] };
    }
    response.writeHead(result ? 200 : 400, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server did not start");
  const origin = "http://127.0.0.1:" + address.port;
  vi.stubEnv("BOTBOT_DEMO", "true");
  vi.stubEnv("BOTBOT_TEST_MCP_ORIGIN", origin);
  const boss = await webQueue();
  try {
    expect((await discoverTools(origin + "/private", { kind: "none" }, false)).length).toBe(1);
    const owner = { id: randomUUID(), name: "Owner", role: "user" as const };
    const guest = { id: randomUUID(), name: "Guest", role: "user" as const };
    await db.insert(user).values([owner, guest].map(who => ({ ...who, email: who.id + "@example.test" })));
    const room = await createChannel(owner, { name: "Fixture channel", description: "" });
    await manageChannel(owner, room.id, { action: "invite", email: guest.id + "@example.test" });
    const invite = await db.query.channelInvitations.findFirst({ where: eq(channelInvitations.channelId, room.id) });
    await answerInvite(guest, invite!.id, true);
    const [legacy] = await db.insert(threads).values({
      name: "Legacy channel conversation", kind: "channel", channelId: room.id, createdBy: owner.id,
    }).returning();
    await db.insert(messages).values({
      threadId: legacy.id, role: "user", authorId: owner.id, authorName: owner.name, body: "Legacy channel history.",
    });
    expect((await channelList(guest)).map(channel => channel.threadId)).toEqual([room.threadId]);
    const history = await snapshot(guest.id, legacy.id);
    expect(history.thread.mainThreadId).toBe(room.threadId);
    expect(history.history[0].body).toBe("Legacy channel history.");
    const privateConnection = await saveConnection(owner, mcpInput.parse({
      name: "Private", scope: "private", url: origin + "/private", auth: { kind: "bearer", token: "private-fixture-secret" },
    }));
    const bot = await saveBot(owner, botInput.parse({ name: "Fixture Bot", description: "Use approved tools", mcpIds: [privateConnection.id] }));
    await manageChannel(owner, room.id, { action: "bind", botId: bot.id });
    await saveConnection(owner, mcpInput.parse({
      name: "Channel", scope: "channel", channelId: room.id, url: origin + "/channel", auth: { kind: "bearer", token: "channel-fixture-secret" },
    }));
    const privateChat = await newThread(owner, { botId: bot.id });
    const previousMemory = "Legacy private preference sentinel";
    const [oldMemory] = await db.insert(userBotMemories).values({
      userId: owner.id, botId: bot.id, sourceId: privateChat.id, text: previousMemory,
    }).returning();
    const privateMessage = await submit(owner, { clientId: randomUUID(), threadId: privateChat.id, text: "Private context" });
    const [privateTask] = privateMessage.tasks;
    await boss.cancel(queueName, privateTask.jobId ?? (await db.query.tasks.findFirst({ where: eq(tasks.id, privateTask.id) }))!.jobId!);
    const context = await buildContext({ ...privateTask, runId: randomUUID() }, 32000, 4096, 0);
    expect(context.system).toContain("私人会话");
    expect(context.system).toContain(previousMemory);
    expect((await db.query.userBotMemories.findFirst({ where: eq(userBotMemories.id, oldMemory.id) }))?.text).toBe(previousMemory);
    expect(await botContent(owner, room.threadId, bot.id, false, "SOUL.md")).toMatchObject({ role: "owner" });
    expect(await botContent(guest, room.threadId, bot.id, false, "SOUL.md")).toMatchObject({ role: "member", editable: undefined });
    await expect(botContent(guest, privateChat.id, bot.id, true, "MEMORY.md")).rejects.toMatchObject({ status: 404 });
    const prior = await db.insert(messages).values(Array.from({ length: 15 }, (_, index) => ({
      threadId: room.threadId, role: "user" as const, authorId: guest.id, authorName: guest.name,
      body: (index === 0 ? "必须保留 35%。待办：确认日期。" : "") + "\n" + "协作记录。".repeat(1200),
    }))).returning({ id: messages.id, seq: messages.seq });
    const submitted = await submit(guest, { clientId: randomUUID(), threadId: room.threadId, text: "@Fixture Bot /fixture-mcp record", botIds: [bot.id] });
    const taskId = submitted.tasks[0].id;
    const child = submitted.replyThreadId!;
    expect(child).toBeTruthy();
    const job = async () => {
      const row = await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) });
      expect((await remoteTools(row!)).map(tool => tool.connection)).toEqual(["Channel"]);
      await boss.cancel(queueName, row!.jobId!);
      await runJob(boss, { id: row!.jobId!, name: queueName, data: { taskId }, expireInSeconds: 600, heartbeatSeconds: 12, retryCount: 0, signal: new AbortController().signal });
    };
    await job();
    expect(executed).toHaveLength(0);
    expect((await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) }))?.state).toBe("waiting_approval");
    const summary = await db.query.threadContexts.findFirst({ where: eq(threadContexts.threadId, child) });
    expect(summary?.summary.constraints).toContain("必须保留 35%");
    expect(summary?.summary.pending).toContain("待办：确认日期");
    expect(summary?.sourceIds).toEqual(prior.filter(row => row.seq <= summary!.throughSeq).map(row => row.id));
    await expect(approvals(owner.id, taskId)).rejects.toMatchObject({ status: 404 });
    const [approval] = await approvals(guest.id, taskId);
    await respond(guest.id, taskId, approval.id, true);
    await job();
    expect((await db.query.tasks.findFirst({ where: eq(tasks.id, taskId) }))?.state).toBe("succeeded");
    expect(await db.select().from(checkpoints).where(eq(checkpoints.taskId, taskId))).toHaveLength(2);
    const tool = await db.query.toolCalls.findFirst({ where: eq(toolCalls.taskId, taskId) });
    expect(tool?.state).toBe("succeeded");
    expect(JSON.stringify(tool?.output)).toContain("[已隐藏]");
    expect(JSON.stringify(tool?.output)).not.toContain("channel-fixture-secret");
    expect(executed).toEqual([{ path: "/channel", auth: "Bearer channel-fixture-secret" }]);
    const second = await submit(guest, { clientId: randomUUID(), threadId: room.threadId, text: "@Fixture Bot /fixture-mcp record", botIds: [bot.id] });
    const after = await db.query.tasks.findFirst({ where: eq(tasks.id, second.tasks[0].id) });
    await boss.cancel(queueName, after!.jobId!);
    await runJob(boss, { id: after!.jobId!, name: queueName, data: { taskId: after!.id }, expireInSeconds: 600,
      heartbeatSeconds: 12, retryCount: 0, signal: new AbortController().signal });
    const [pending] = await approvals(guest.id, after!.id);
    await manageChannel(owner, room.id, { action: "remove-member", userId: guest.id });
    await expect(respond(guest.id, after!.id, pending.id, true)).rejects.toMatchObject({ status: 404 });
    await expect(snapshot(guest.id, legacy.id)).rejects.toMatchObject({ status: 404 });
    expect((await db.query.tasks.findFirst({ where: eq(tasks.id, after!.id) }))?.state).toBe("cancelled");
    expect(executed).toHaveLength(1);
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    server.close();
  }
});
