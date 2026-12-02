import { spawn } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

const model = "codex-local";
const runtimeDir = process.env.RUNTIME_DIRECTORY;
const key = process.env.BOTBOT_CODEX_BRIDGE_KEY;
const codex = process.env.BOTBOT_CODEX_BIN;
if (!runtimeDir || !isAbsolute(runtimeDir) || !key || key.length < 32 || !codex || !isAbsolute(codex)) {
  throw new Error("Set the bridge runtime directory, key, and absolute Codex CLI path.");
}
const socket = join(runtimeDir, "bridge.sock");

const developerInstructions = [
  "You are the text model for an OpenAI Chat Completions adapter.",
  "The JSON in the user input contains chronological chat messages. Honor their role hierarchy.",
  "Answer ordinary questions directly. Report any selected application function as a tool_calls entry, with arguments as a JSON object encoded in a string.",
  "The caller executes those functions and sends back tool results. Do not claim a function ran unless the history contains its result.",
  "Use only functions declared by the caller, obey tool_choice, and follow the requested response_format for content.",
].join(" ");
const schema = {
  type: "object", additionalProperties: false, required: ["content", "tool_calls"],
  properties: {
    content: { type: "string" },
    tool_calls: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["name", "arguments"],
        properties: { name: { type: "string" }, arguments: { type: "string" } },
      },
    },
  },
};
const codexArgs = [
  "--ask-for-approval", "never", "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
  "--strict-config", "--sandbox", "read-only", "--skip-git-repo-check",
  "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "plugins",
  "--disable", "view_image", "--disable", "image_generation", "--disable", "browser_use", "--disable", "computer_use",
  "--disable", "multi_agent_v2", "--disable", "tool_suggest", "--disable", "memories",
  "--disable", "hooks", "--disable", "goals", "--disable", "shell_snapshot",
  "--enable", "skip_host_skill_discovery",
  "-c", 'web_search="disabled"', "-c", 'tools.update_plan.enabled=false', "-c", "mcp_servers={}",
  "-c", 'project_doc_max_bytes=0', "-c", 'analytics.enabled=false', "-c", 'model_reasoning_effort="low"',
  "-c", 'history.persistence="none"', "-c", 'model_provider="openai"',
  "-c", 'forced_login_method="chatgpt"', "-c", "developer_instructions=" + JSON.stringify(developerInstructions),
];
const codexEnv = Object.fromEntries(
  ["HOME", "PATH", "CODEX_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "LANG", "LC_ALL", "SSL_CERT_FILE", "SSL_CERT_DIR"]
    .filter(name => process.env[name] !== undefined)
    .map(name => [name, process.env[name]]),
);

const maxBytes = 2 * 1024 * 1024;
const allowedRoles = new Set(["system", "developer", "user", "assistant", "tool"]);
const allowedItems = new Set(["agent_message", "reasoning", "error"]);
const hash = (value) => createHash("sha256").update(value).digest();
const bearer = hash("Bearer " + key);
const isObject = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readChat(request) {
  const chunks = [];
  let bytes = 0;
  // Leave the socket open long enough to return a 413 to the caller.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw Object.assign(new Error("Request body exceeds the bridge limit."), { status: 413 });
    }
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (body?.model !== model || !Array.isArray(body.messages) || !body.messages.length ||
      !body.messages.every(message => allowedRoles.has(message?.role) &&
        (typeof message.content === "string" || message.content == null ||
          (Array.isArray(message.content) && message.content.every(part => part?.type === "text" && typeof part.text === "string")))) ||
      (body.n != null && body.n !== 1)) {
    throw new Error("Expected a text chat request for codex-local with one choice.");
  }
  const tools = body.tools ?? [];
  if (!Array.isArray(tools) || tools.some(tool => tool?.type !== "function" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(tool.function?.name) || typeof tool.function?.name !== "string")) {
    throw new Error("Only named function tools are supported.");
  }
  const names = new Set(tools.map(tool => tool.function.name));
  const choice = body.tool_choice ?? (tools.length ? "auto" : "none");
  const forced = choice?.type === "function" ? choice.function?.name : undefined;
  if ((forced && !names.has(forced)) || (!forced && !["auto", "none", "required"].includes(choice)) ||
      (choice === "required" && !tools.length)) {
    throw new Error("Invalid tool choice.");
  }
  const format = body.response_format ?? { type: "text" };
  if (!["text", "json_object", "json_schema"].includes(format.type) ||
      (format.type === "json_schema" && !isObject(format.json_schema?.schema))) {
    throw new Error("Unsupported response format.");
  }
  return {
    body, names, forced, choice, format,
    prompt: JSON.stringify({
      messages: body.messages, tools, tool_choice: choice, response_format: format,
      parallel_tool_calls: body.parallel_tool_calls !== false,
      max_output_tokens: body.max_completion_tokens ?? body.max_tokens,
    }),
  };
}

async function execute(id, prompt, signal) {
  const cwd = await mkdtemp(join(tmpdir(), "botbot-codex-"));
  try {
    const schemaFile = join(cwd, "response.json");
    await writeFile(schemaFile, JSON.stringify(schema), { mode: 0o600 });
    signal.throwIfAborted();
    const child = spawn(codex, [
      ...codexArgs, "--cd", cwd, "--output-schema", schemaFile,
      "-c", "log_dir=" + JSON.stringify(cwd), "-",
    ], { cwd, env: codexEnv, detached: true, stdio: ["pipe", "pipe", "ignore"] });
    const exited = new Promise(resolve => {
      child.on("error", () => {});
      child.once("close", resolve);
    });
    const kill = () => {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
        if (error.code !== "ESRCH") console.warn("codex process group stop failed", { id });
      }
    };
    signal.addEventListener("abort", kill, { once: true });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
    console.info("codex exec started", { id, pid: child.pid });
    let bytes = 0;
    child.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) kill();
    });
    try {
      let answer;
      let usage;
      const events = createInterface({ input: child.stdout, crlfDelay: Infinity });
      for await (const line of events) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type.startsWith("item.") && !allowedItems.has(event.item?.type)) {
          throw new Error("Codex attempted an unavailable tool.");
        }
        if (event.type === "item.completed" && event.item.type === "agent_message") answer = event.item.text;
        if (event.type === "turn.completed") usage = event.usage;
        if (event.type === "turn.failed") throw new Error("Codex could not finish the turn.");
      }
      const code = await exited;
      signal.throwIfAborted();
      if (code !== 0 || !answer || !usage || bytes > maxBytes) throw new Error("Codex output was incomplete.");
      return { answer: JSON.parse(answer), usage };
    } finally {
      if (child.exitCode === null && child.signalCode === null) kill();
      await exited;
      signal.removeEventListener("abort", kill);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function completion(id, created, request, answer, usage) {
  if (typeof answer?.content !== "string" || !Array.isArray(answer.tool_calls) ||
      answer.tool_calls.length > (request.body.parallel_tool_calls === false ? 1 : 8) ||
      (request.choice === "none" && answer.tool_calls.length) ||
      ((request.forced || request.choice === "required") && !answer.tool_calls.length)) {
    throw new Error("Codex response did not follow the chat contract.");
  }
  const calls = answer.tool_calls.map(call => {
    if (!request.names.has(call.name) || (request.forced && request.forced !== call.name) ||
        typeof call.arguments !== "string" || !isObject(JSON.parse(call.arguments))) {
      throw new Error("Codex response had an invalid function call.");
    }
    return { id: "call_" + randomUUID(), type: "function", function: { name: call.name, arguments: call.arguments } };
  });
  if (!calls.length && (!answer.content.trim() ||
      (request.format.type !== "text" && !isObject(JSON.parse(answer.content))))) {
    throw new Error("Codex response had invalid content.");
  }
  return {
    id, created, model, object: "chat.completion",
    choices: [{
      index: 0, finish_reason: calls.length ? "tool_calls" : "stop",
      message: { role: "assistant", content: answer.content || null, ...(calls.length ? { tool_calls: calls } : {}) },
    }],
    usage: {
      prompt_tokens: usage.input_tokens, completion_tokens: usage.output_tokens,
      total_tokens: usage.input_tokens + usage.output_tokens,
      prompt_tokens_details: { cached_tokens: usage.cached_input_tokens },
      completion_tokens_details: { reasoning_tokens: usage.reasoning_output_tokens },
    },
  };
}

let active = 0;
const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
  if (request.method === "GET" && request.url === "/health") return json(response, 200, { status: "ok" });
  if (!timingSafeEqual(hash(request.headers.authorization ?? ""), bearer)) {
    return json(response, 401, { error: { message: "Invalid bridge credentials.", type: "authentication_error" } });
  }
  if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
    return json(response, 404, { error: { message: "Chat completions only.", type: "invalid_request_error" } });
  }
  if (active >= 2) return json(response, 429, { error: { message: "Codex bridge is busy.", type: "rate_limit_error" } });
  active++;
  const id = "chatcmpl-" + randomUUID();
  const created = Math.floor(Date.now() / 1000);
  const disconnect = new AbortController();
  response.once("close", () => disconnect.abort());
  const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(150_000)]);
  const data = value => response.write("data: " + JSON.stringify(value) + "\n\n");
  let heartbeat;
  try {
    let chat;
    try {
      chat = await readChat(request);
    } catch (error) {
      const message = error instanceof SyntaxError ? "Invalid JSON body." : error.message;
      if (!response.destroyed) json(response, error.status ?? 400, { error: { message, type: "invalid_request_error" } });
      return;
    }
    const sendChunk = (delta, finish_reason = null) => data({
      id, model, created, object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason }],
    });
    if (chat.body.stream) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" });
      sendChunk({ role: "assistant", content: "" });
      heartbeat = setInterval(() => response.write(": codex working\n\n"), 8_000);
    }
    const { answer, usage } = await execute(id, chat.prompt, signal);
    const result = completion(id, created, chat, answer, usage);
    console.info("codex exec completed", { id, finish: result.choices[0].finish_reason, outputTokens: usage.output_tokens });
    if (!chat.body.stream) return json(response, 200, result);

    const [{ message, finish_reason }] = result.choices;
    if (message.content) sendChunk({ content: message.content });
    if (message.tool_calls) sendChunk({ tool_calls: message.tool_calls.map((call, index) => ({ ...call, index })) });
    sendChunk({}, finish_reason);
    if (chat.body.stream_options?.include_usage) {
      data({ id, model, created: result.created, object: "chat.completion.chunk", choices: [], usage: result.usage });
    }
    response.end("data: [DONE]\n\n");
  } catch {
    const timeout = signal.reason?.name === "TimeoutError";
    console.warn("codex exec did not complete", { id, timeout, disconnected: disconnect.signal.aborted });
    if (response.destroyed) return;
    const error = { message: timeout ? "Codex turn timed out." : "Codex turn did not complete.", type: "server_error" };
    if (response.headersSent) {
      data({ error });
      response.end();
    } else {
      json(response, timeout ? 504 : 502, { error });
    }
  } finally {
    clearInterval(heartbeat);
    active--;
  }
});
await rm(socket, { force: true });
server.listen(socket, () => console.info("Codex bridge listening on its private Unix socket"));
