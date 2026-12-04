import { lookup } from "node:dns";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as safeguardedFetch } from "undici";
import { HttpError } from "../dal";
import { mcpPresets } from "@/shared/contracts/mcp";

const outputLimit = 1_048_576;
const unwrap = (host: string) => host.replace(/^\[|\]$/g, "");
const publicIp = (ip: string) => ipaddr.process(ip).range() === "unicast";

function testOrigin(origin: string) {
  if (process.env.BOTBOT_DEMO !== "true" || origin !== process.env.BOTBOT_TEST_MCP_ORIGIN) return false;
  const host = unwrap(new URL(origin).hostname);
  return isIP(host) !== 0 && ipaddr.process(host).range() === "loopback";
}

export function mcpUrl(value: string) {
  const url = new URL(value);
  const test = testOrigin(url.origin);
  const origins = new Set((process.env.BOTBOT_MCP_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean));
  const preset = mcpPresets.some(preset => preset.url === url.href);
  if (url.username || url.password || url.hash || url.search || (!test && (url.protocol !== "https:" || (!preset && !origins.has(url.origin))))) {
    throw new HttpError(400, "该 MCP 地址未获准出站。");
  }
  const host = unwrap(url.hostname);
  if (!test && isIP(host) && !publicIp(host)) throw new HttpError(400, "MCP 需要可公开路由的地址。");
  return url;
}

export function scopedHttp(url: URL, abort?: AbortSignal) {
  const localTest = testOrigin(url.origin);
  const agent = new Agent({
    connect: {
      timeout: 5_000,
      lookup(hostname, options, callback) {
        lookup(hostname, { all: true, family: options.family || 0, order: "verbatim" }, (error, addresses) => {
          if (error) { callback(error, "", 0); return; }
          if (!addresses.length || (!localTest && addresses.some(({ address }) => !publicIp(address)))) {
            callback(Object.assign(new Error("MCP egress address denied"), { code: "EACCES" }), "", 0);
            return;
          }
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        });
      },
    },
    headersTimeout: 12_000,
    bodyTimeout: 30_000,
  });
  const execute: typeof fetch = async (input, init) => {
    const destination = mcpUrl(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    if (destination.origin !== url.origin || destination.pathname !== url.pathname) throw new Error("MCP endpoint changed");
    const signal = AbortSignal.any([abort, init?.signal, AbortSignal.timeout(30_000)].filter((value): value is AbortSignal => Boolean(value)));
    const requestBody = init?.body;
    if (requestBody != null && typeof requestBody !== "string") throw new Error("MCP expects a JSON request body");
    const response = await safeguardedFetch(destination, {
      method: init?.method, headers: Object.fromEntries(new Headers(init?.headers)), body: requestBody ?? undefined,
      signal, redirect: "error", dispatcher: agent,
    });
    const headers = Object.fromEntries(response.headers);
    if (!response.body) return new Response(null, { status: response.status, headers });
    const reader = response.body.getReader();
    let length = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const part = await reader.read();
        if (part.done) { controller.close(); return; }
        length += part.value.byteLength;
        if (length > outputLimit) { await reader.cancel(); throw new Error("MCP response is too large"); }
        controller.enqueue(new Uint8Array(part.value));
      },
      cancel: () => reader.cancel(),
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
  return { fetch: execute, close: () => agent.destroy() };
}
