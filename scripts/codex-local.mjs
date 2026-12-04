import { randomUUID } from "node:crypto";

const env = process.env;
const origin = env.BETTER_AUTH_URL;
const proxy = "http://127.0.0.1:" + env.BOTBOT_LITELLM_PORT;
const providerName = "LiteLLM (Codex CLI)";
const modelName = "codex-local";
const botName = "Codex Local";
const storageName = "MinIO Codex Local";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function session() {
  const response = await fetch(origin + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: env.BOTBOT_ADMIN_EMAIL, password: env.BOTBOT_ADMIN_PASSWORD }),
  });
  check(response.ok, "Bootstrapped administrator login returned HTTP " + response.status);
  const cookie = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  check(cookie, "Administrator login did not establish a session.");
  return async (path, data) => {
    const result = await fetch(origin + path, {
      method: data === undefined ? "GET" : "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(240_000),
    });
    check(result.ok, path + " returned HTTP " + result.status);
    return result;
  };
}

async function configure(api) {
  const providers = await (await api("/api/admin/providers")).json();
  const provider = providers.find(row => row.name === providerName) ?? await (await api("/api/admin/providers", {
    name: providerName, kind: "openai", endpoint: "http://litellm:4000/v1",
    apiKey: env.LITELLM_MASTER_KEY, timeoutMs: 175_000, concurrency: 2,
  })).json();

  const models = await (await api("/api/admin/models")).json();
  const model = models.find(row => row.providerId === provider.id && row.modelId === modelName) ??
    await (await api("/api/admin/models", {
      name: botName, providerId: provider.id, modelId: modelName,
      capabilities: { text: true, stream: true, tools: true, structured: true },
    })).json();

  const locations = await (await api("/api/admin/storage")).json();
  if (!locations.some(row => row.name === storageName)) {
    await api("/api/admin/storage", {
      name: storageName, kind: "minio", endpoint: "http://minio:9000", bucket: env.MINIO_BUCKET,
      region: env.MINIO_REGION, prefix: "botbot", forcePathStyle: true, defaultWrite: true,
      credentials: { accessKeyId: env.MINIO_APP_ACCESS_KEY, secretAccessKey: env.MINIO_APP_SECRET_KEY },
    });
  }

  const settings = await (await api("/api/bots")).json();
  if (!settings.bots.some(bot => bot.name === botName && bot.kind === "private")) {
    await api("/api/bots", { name: botName, description: "通过本机 Codex CLI 聊天并生成产物", modelId: model.id });
  }
  console.info("botbot ready at " + origin + " with the " + botName + " Bot.");
}

async function checkProxy() {
  const path = proxy + "/v1";
  const headers = { authorization: "Bearer " + env.LITELLM_MASTER_KEY, "content-type": "application/json" };
  const denied = await fetch(path + "/models");
  check(denied.status === 401, "LiteLLM did not require authentication.");
  const models = await fetch(path + "/models", { headers });
  check(models.ok && (await models.json()).data.some(entry => entry.id === modelName), "LiteLLM did not list codex-local.");
  for (const stream of [false, true]) {
    const marker = "CODEX_CHECK_" + randomUUID().slice(0, 8);
    const response = await fetch(path + "/chat/completions", {
      method: "POST", headers,
      body: JSON.stringify({ model: modelName, messages: [{ role: "user", content: "Reply with exactly " + marker }], stream }),
      signal: AbortSignal.timeout(170_000),
    });
    check(response.ok, "LiteLLM chat returned HTTP " + response.status);
    if (stream) {
      const events = await response.text();
      check(events.includes(marker) && events.includes('"finish_reason":"stop"') && events.includes("data: [DONE]"),
        "LiteLLM chat SSE did not complete the turn.");
    } else {
      const result = await response.json();
      check(result.choices[0].message.content.trim() === marker && result.usage.completion_tokens > 0,
        "LiteLLM did not return the expected Codex answer.");
      console.info("LiteLLM real completion " + result.id + " verified.");
    }
  }
  console.info("LiteLLM authentication, model listing and SSE verified.");
}

async function checkApp(api) {
  const workspace = await (await api("/api/workspace")).json();
  check(workspace.actor.role === "admin", "The bootstrap account did not have administrator access.");
  const storage = (await (await api("/api/admin/storage")).json()).find(row => row.name === storageName && row.defaultWrite);
  check(storage?.bucket === env.MINIO_BUCKET, "The expected MinIO bucket is not configured as default storage.");
  const probe = await (await api("/api/admin/storage", { action: "test", versionId: storage.versionId })).json();
  check(["put", "get", "head", "hash", "delete"].every(field => probe[field]), "MinIO storage probe failed.");
  console.info("Administrator session and MinIO put/get/head/hash/delete verified.");

  const bot = workspace.bots.find(row => row.name === botName && row.kind === "private");
  check(bot?.enabled, "The Codex Local Bot is unavailable.");
  const thread = await (await api("/api/threads", { botId: bot.id, name: "Codex 和 MinIO 验证" })).json();
  const threadPath = "/api/threads/" + thread.id;
  async function send(text) {
    const submitted = await (await api(threadPath + "/messages", { clientId: randomUUID(), text })).json();
    const { id } = submitted.tasks[0];
    const events = await (await api("/api/tasks/" + id + "/events")).text();
    const state = await (await api(threadPath)).json();
    check(state.recent.some(task => task.id === id && task.state === "succeeded"), "botbot task did not succeed: " + id);
    const reply = state.history.find(row => row.replyTaskId === id);
    check(reply && events.includes("RUN_FINISHED"), "botbot task did not publish a reply: " + id);
    return reply;
  }

  const marker = "BOTBOT_CHECK_" + randomUUID().slice(0, 8);
  const chat = await send("这是一条普通问答。请只回复 " + marker);
  check(chat.body.trim() === marker && !chat.publication, "botbot ordinary chat output was unexpected.");
  const notice = await send("使用文档工具创建一份可下载的 Markdown 活动通知，标题为「本机联调活动通知」，正文写周六 14:00 在社区教室集合。");
  check(notice.publication, "botbot did not publish the requested document.");
  const { id, versionId } = notice.publication;
  const path = "/api/artifacts/" + id;
  const query = "?version=" + versionId;
  const view = await (await api(path + query)).json();
  check(view.kind === "document" && view.versionId === versionId && view.spec.markdown.includes("14:00"),
    "botbot did not retrieve the expected document version from MinIO.");
  const download = await api(path + "/download" + query);
  check(download.headers.get("content-disposition")?.includes(".md") && (await download.text()) === view.spec.markdown + "\n",
    "botbot artifact download did not match the preview.");
  const anonymous = await fetch(origin + path + "/download" + query);
  check(anonymous.status === 401, "The artifact download did not require a botbot session.");
  console.info("botbot chat task " + chat.replyTaskId + " and document task " + notice.replyTaskId + " verified.");
  console.info("Preview and download verified at " + origin + "/artifacts/" + id + query);
}

try {
  const api = await session();
  try {
    if (process.argv[2] === "configure") await configure(api);
    else {
      await checkProxy();
      await checkApp(api);
    }
  } finally {
    await api("/api/auth/sign-out", {}).catch(() => {});
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
