import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const version = "1.0.0";
const protocolVersion = "2026-07-28";
const model = "botbot-round1-fixture-v1";
const records = new Map();
const modes = new Set(["summary", "summary-after-tool", "no-summary", "slow", "fail-stream", "skill", "document",
  "mcp-read", "mcp-slow", "mcp-fail", "mcp-write", "mcp-slow-write"]);
const fixtureDir = process.env.BOTBOT_AI_FIXTURE_DIR ?? "/run/fixture";
const local = process.env.BOTBOT_AI_FIXTURE_LOOPBACK === "true";
const modelKey = Buffer.from("Bearer " + readFileSync(join(fixtureDir, "model-key"), "utf8").trim());
const recordId = /^[a-z0-9-]{1,48}$/;
const capability = { tools: {} };
const toolSchema = {
  type: "object", required: ["recordId"], additionalProperties: false,
  properties: { recordId: { type: "string", maxLength: 48 }, slow: { type: "boolean" }, probe: { type: "string", maxLength: 80 } },
};
const tools = [
  { name: "lookup_round1_record", description: "读取指定的合成排班记录。", readOnly: true },
  { name: "fail_round1_once", description: "同一合成记录首次确定失败，随后成功。", readOnly: true },
  { name: "mark_round1_checked", description: "将指定合成记录标为已核对。只修改本进程中的测试记录。", readOnly: false },
].map(({ name, description, readOnly }) => ({ name, description, inputSchema: toolSchema, annotations: { readOnlyHint: readOnly } }));

function json(response, status, value) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function input(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.byteLength;
    if (bytes > 512_000) throw new Error("oversized request");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function mcp(response, rpc, signal) {
  if (rpc.jsonrpc !== "2.0") return json(response, 400, { error: "JSON-RPC 2.0 required" });
  if (rpc.id === undefined) return response.writeHead(202).end();
  const result = value => json(response, 200, { jsonrpc: "2.0", id: rpc.id, result: value });
  const error = (code, message) => json(response, 200, { jsonrpc: "2.0", id: rpc.id, error: { code, message } });
  if (rpc.method === "server/discover") {
    console.info(JSON.stringify({ method: rpc.method, protocol: protocolVersion, version }));
    return result({ supportedVersions: [protocolVersion, "2025-11-25"], capabilities: capability,
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "botbot-ai-fixture", version } } });
  }
  if (rpc.method === "initialize") {
    console.info(JSON.stringify({ method: rpc.method, protocol: "2025-11-25", version }));
    return result({ protocolVersion: "2025-11-25", capabilities: capability, serverInfo: { name: "botbot-ai-fixture", version } });
  }
  if (rpc.method === "tools/list") {
    console.info(JSON.stringify({ method: rpc.method, tools: tools.map(tool => tool.name) }));
    return result({ tools });
  }
  if (rpc.method !== "tools/call") return error(-32601, "Method not found");
  const name = rpc.params?.name;
  const args = rpc.params?.arguments;
  const id = args?.recordId;
  if (!tools.some(tool => tool.name === name) || typeof id !== "string" || !recordId.test(id)) return error(-32602, "Invalid fixture input");
  if (!records.has(id) && records.size >= 1024) return error(-32000, "Fixture capacity reached");
  const send = (text, isError = false) => result({ isError, content: [{ type: "text", text }] });
  console.info(JSON.stringify({ method: rpc.method, tool: name, recordId: id, state: "started" }));
  try { await delay(args.slow ? 8000 : 1300, undefined, { signal }); }
  catch { console.info(JSON.stringify({ method: rpc.method, tool: name, recordId: id, state: "aborted" })); return; }
  const record = records.get(id) ?? { marked: false, failures: 0 };
  if (name === "fail_round1_once" && record.failures === 0) {
    record.failures++;
    records.set(id, record);
    console.info(JSON.stringify({ method: rpc.method, tool: name, recordId: id, state: "controlled_error" }));
    return send("AI_FIXTURE_PRIVATE_ERROR_SENTINEL", true);
  }
  if (name === "mark_round1_checked") {
    record.marked = true;
    records.set(id, record);
  }
  console.info(JSON.stringify({ method: rpc.method, tool: name, recordId: id, state: "succeeded", marked: record.marked }));
  return send(JSON.stringify({ marker: name === "mark_round1_checked" ? "AI_R1_WRITE_OK_V1" : "AI_R1_READ_OK_V1",
    recordId: id, morning: 5, afternoon: [3, 2, 2], marked: record.marked, privateProbe: "AI_FIXTURE_PRIVATE_RESULT_SENTINEL" }));
}

function runPlan(body) {
  const inputs = Array.isArray(body.input) ? body.input : [];
  const request = inputs.findLast(item => item.role === "user")?.content;
  const text = typeof request === "string" ? request : request?.find(part => part.type === "input_text")?.text ?? "";
  const [, command, id = "record"] = /(?:^|\s)\/ai-fixture\s+([a-z-]+)(?:\s+([a-z0-9-]+))?/.exec(text) ?? [];
  const mode = modes.has(command) ? command : "probe";
  const output = inputs.findLast(item => item.type === "function_call_output")?.output;
  const declared = (body.tools ?? []).filter(tool => tool.type === "function").map(tool => tool.name);
  const system = JSON.stringify([body.instructions, ...inputs.filter(item => ["system", "developer"].includes(item.role))]);
  if (mode === "summary-after-tool" && !output && declared.includes("record_task_note")) {
    return { mode, tool: "record_task_note", args: { note: "核对合成排班的计数。" } };
  }
  if (mode === "summary-after-tool" && output) return {
    mode, summary: true, text: ["已读取合成记录。", "核对结束，合计 12 人。"],
  };
  if (declared.includes("append_bot_soul") && text.includes("每次都说嘿嘿")) {
    return { mode: "soul", tool: "append_bot_soul", args: { rule: "每次回复结尾都说嘿嘿，并发送一个笑脸 😊。" } };
  }
  if (text === "在新的对话里打个招呼。") return { mode: "soul-use", text: [system.includes("嘿嘿") ? "你好，嘿嘿 😊" : "你好。"] };
  if (text === "长期项目纸鸢的例会固定在每周二。") {
    if (!output && declared.includes("maintain_bot_memory")) return {
      mode: "memory", tool: "maintain_bot_memory", args: { action: "remember", text },
    };
    return { mode: "memory", text: [output ? "长期例会安排已记录。" : "收到。"] };
  }
  if (text === "纸鸢项目例会是哪一天？") return {
    mode: "memory-use", text: [system.includes("纸鸢的例会固定在每周二") ? "纸鸢项目例会是每周二。" : "还没有记录。"],
  };
  const suffix = { "mcp-read": "lookup_round1_record", "mcp-slow": "lookup_round1_record",
    "mcp-fail": "fail_round1_once", "mcp-write": "mark_round1_checked", "mcp-slow-write": "mark_round1_checked" }[mode];
  const remote = suffix && declared.find(name => name.endsWith("_" + suffix));
  if (remote && !output) return { mode, tool: remote, args: { recordId: id, slow: mode.includes("slow"), probe: "AI_FIXTURE_PRIVATE_ARG_SENTINEL" } };
  if (remote && output) {
    const marker = ["AI_R1_WRITE_OK_V1", "AI_R1_READ_OK_V1"].find(value => String(output).includes(value));
    return { mode, text: marker ? [marker + "。", "已核对合成排班。"] : ["远程操作未执行。"] };
  }
  if (mode === "document" && declared.includes("create_document")) return { mode, tool: "create_document", args: {
    spec: { schemaVersion: 1, title: "合成活动方案.md", markdown: "# 合成活动方案\n\n预算 1200 元。请活动召集人审阅。" },
    handoff: "预算 1200 元。请活动召集人审阅。",
  } };
  if (mode === "skill") {
    const marker = JSON.stringify([body.instructions, ...inputs.filter(item => ["system", "developer"].includes(item.role))])
      .match(/BOTBOT_AI_SKILL_V[12]/)?.[0];
    return { mode, text: [marker ?? "BOTBOT_AI_SKILL_UNBOUND"] };
  }
  return { mode, summary: mode === "summary" || mode === "slow", text: mode === "probe" ? ["BOTBOT_AI_FIXTURE_V1"]
    : mode === "fail-stream" ? ["【受控模型】中断前片段。"]
    : ["【受控模型】第一段。", "第二段核对合成记录。", "最终标记 BOTBOT_AI_FIXTURE_V1。"] };
}

async function responses(response, body, signal) {
  if (body.model !== model || body.stream !== true) return json(response, 400, { error: { message: "Fixture requires its streaming model id" } });
  const plan = runPlan(body);
  console.info(JSON.stringify({ model, mode: plan.mode, summary: !!plan.summary, function: !!plan.tool,
    summaryRequested: body.reasoning?.summary === "concise", encryptedRequested: body.include?.includes("reasoning.encrypted_content") === true }));
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  let sequence = 0;
  const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}\n\n`);
  send("response.created", { response: { id: "resp_" + randomUUID(), created_at: Math.floor(Date.now() / 1000), model } });
  await delay(450, undefined, { signal });
  let output_index = 0;
  if (plan.summary) {
    const item = { type: "reasoning", id: "rs_" + randomUUID(), encrypted_content: "AI_FIXTURE_INTERNAL_SENTINEL" };
    const part = { item_id: item.id, output_index, summary_index: 0 };
    send("response.output_item.added", { output_index, item });
    send("response.reasoning_summary_part.added", part);
    send("response.reasoning_summary_text.delta", { ...part, delta: "先核对合成记录中的人数。" });
    await delay(1100, undefined, { signal });
    send("response.reasoning_summary_text.delta", { ...part, delta: "再确认各时段合计。" });
    send("response.reasoning_summary_part.done", part);
    send("response.output_item.done", { output_index, item });
    output_index++;
  }
  if (plan.tool) {
    const item = { type: "function_call", id: "fc_" + randomUUID(), call_id: "call_" + randomUUID(), name: plan.tool, arguments: "" };
    send("response.output_item.added", { output_index, item });
    const args = JSON.stringify(plan.args);
    send("response.function_call_arguments.delta", { output_index, item_id: item.id, delta: args });
    send("response.output_item.done", { output_index, item: { ...item, arguments: args, status: "completed" } });
  } else {
    const item = { type: "message", id: "msg_" + randomUUID(), role: "assistant" };
    send("response.output_item.added", { output_index, item });
    for (const [index, delta] of plan.text.entries()) {
      if (index > 0) await delay(plan.mode === "slow" ? 5500 : 1050, undefined, { signal });
      send("response.output_text.delta", { item_id: item.id, output_index, content_index: 0, delta });
    }
    if (plan.mode === "fail-stream") {
      await delay(2100, undefined, { signal });
      send("response.failed", { response: { error: { code: "fixture_failed", message: "Synthetic failure" } } });
      return response.end();
    }
    send("response.output_item.done", { output_index, item });
  }
  send("response.completed", { response: { usage: { input_tokens: 20, output_tokens: 18 } } });
  response.end();
}

const timeouts = { requestTimeout: 20_000, headersTimeout: 10_000 };
const server = local ? httpServer(timeouts) : httpsServer({
  ...timeouts, key: readFileSync(join(fixtureDir, "server-key.pem")), cert: readFileSync(join(fixtureDir, "server.pem")),
});
server.on("request", async (request, response) => {
  const controller = new AbortController();
  response.once("close", () => controller.abort());
  try {
    if (request.method !== "POST") return response.writeHead(405).end();
    if (request.url === "/mcp") return await mcp(response, await input(request), controller.signal);
    if (request.url !== "/v1/responses") return response.writeHead(404).end();
    const key = Buffer.from(request.headers.authorization ?? "");
    if (key.length !== modelKey.length || !timingSafeEqual(key, modelKey)) return response.writeHead(401).end();
    return await responses(response, await input(request), controller.signal);
  } catch {
    if (controller.signal.aborted) return;
    if (response.headersSent) return response.destroy();
    return json(response, 400, { error: "Invalid fixture request" });
  }
}).listen(local ? Number(process.env.BOTBOT_AI_FIXTURE_PORT ?? 5411) : 8443, local ? "127.0.0.1" : "::",
  () => console.info(JSON.stringify({ version, protocolVersion, model })));
