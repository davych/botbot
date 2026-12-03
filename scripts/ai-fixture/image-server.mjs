import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import sharp from "sharp";

const model = "botbot-round2-image-pixels-v1";
const path = "/v1/chat/completions";
const modelKey = Buffer.from("Bearer " + readFileSync("/run/fixture/model-key", "utf8").trim());
const maxBytes = 5 * 1024 * 1024;

function json(response, code, message) {
  response.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify({ error: { message } }));
}

async function bodyOf(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 57_000_000) throw new Error("Request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function decodePixels(part) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image_url?.url ?? "");
  if (!match) throw new Error("Image must be supplied inline");
  const [, mime, base64] = match;
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length || buffer.length > maxBytes) throw new Error("Invalid image size");
  const input = sharp(buffer, { limitInputPixels: 16_000_000, failOn: "error" });
  const meta = await input.metadata();
  if (`image/${meta.format}` !== mime || (meta.pages ?? 1) !== 1) throw new Error("Invalid image type");
  const { data, info } = await input.toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const checksum = createHash("sha256").update(data).digest("hex");
  return { mime, width: info.width, height: info.height, channels: info.channels, checksum };
}

function stream(response, text) {
  const base = { id: "chatcmpl_" + randomUUID(), object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  send({ role: "assistant" }, null);
  send({ content: text }, null);
  send({}, "stop");
  response.end("data: [DONE]\n\n");
}

createServer({ key: readFileSync("/run/fixture/server-key.pem"), cert: readFileSync("/run/fixture/server.pem") }, async (request, response) => {
  if (request.method !== "POST" || request.url !== path) return json(response, 404, "Unknown fixture route");
  const auth = Buffer.from(request.headers.authorization ?? "");
  if (auth.length !== modelKey.length || !timingSafeEqual(auth, modelKey)) return json(response, 401, "Invalid fixture key");
  try {
    const body = await bodyOf(request);
    if (body.model !== model || body.stream !== true) return json(response, 400, "Fixture requires its streaming model ID");
    const content = body.messages?.findLast(entry => entry.role === "user")?.content;
    const parts = Array.isArray(content) ? content : [{ type: "text" }];
    if (parts.some(part => !["text", "image_url"].includes(part.type))) return json(response, 400, "Invalid fixture input part");
    const decoded = [];
    for (const part of parts) if (part.type === "image_url") decoded.push(await decodePixels(part));
    console.info(JSON.stringify({ model, path, stream: true, parts: parts.map(part => part.type), images: decoded }));
    return stream(response, decoded.length ? "BOTBOT_IMAGE_PIXELS_V1 " + decoded.map(item => item.checksum).join(" ") : "BOTBOT_IMAGE_TEXT_V1");
  } catch { return json(response, 422, "Fixture could not decode image pixels"); }
}).listen(8443, "::", () => console.info(JSON.stringify({ model, path, fixtureVersion: "1.0.0" })));
