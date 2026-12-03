import { lookup } from "node:dns";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent } from "undici";
import { HttpError } from "../dal";
import { providerEndpoints, type ProviderKind } from "@/shared/contracts/config";

const baseHref = (url: URL) => url.href.replace(/\/+$/, "");
const publicIp = (address: string) => ipaddr.process(address).range() === "unicast";

function permitsPrivate(kind: ProviderKind, url: URL) {
  const trusted = process.env.BOTBOT_OPENAI_COMPATIBLE_ENDPOINT?.replace(/\/+$/, "");
  return (kind === "openai" && baseHref(url) === trusted) ||
    (process.env.BOTBOT_DEMO === "true" && url.origin === process.env.BOTBOT_TEST_PROVIDER_ORIGIN);
}

export function validateEndpoint({ kind, endpoint }: { kind: ProviderKind; endpoint?: string }) {
  const url = URL.parse(endpoint ?? providerEndpoints[kind]);
  if (!url || url.username || url.password || /[?#]/.test(url.href) || !["http:", "https:"].includes(url.protocol)) {
    throw new HttpError(400, "请输入有效的 API Base URL，凭据请填写在 API Key 字段。");
  }
  if (permitsPrivate(kind, url)) return baseHref(url);
  if (kind === "deepseek") {
    if (url.origin !== providerEndpoints.deepseek || !["/", "/v1", "/v1/"].includes(url.pathname)) {
      throw new HttpError(400, "请选择 DeepSeek 官方 API Base URL。");
    }
    return baseHref(url);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const publicHost = isIP(host) ? publicIp(host) : host.includes(".") && !/\.(local|localhost)$/.test(host);
  if (url.protocol !== "https:" || !publicHost) {
    throw new HttpError(400, "自定义连接需要公网 HTTPS 地址，内网连接只使用部署授权的地址。");
  }
  return baseHref(url);
}

const publicDispatcher = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { all: true, family: options.family || 0, order: "verbatim" }, (error, addresses) => {
        if (error) { callback(error, "", 0); return; }
        if (!addresses.length || addresses.some(({ address }) => !publicIp(address))) {
          callback(Object.assign(new Error("Provider 地址未解析到公网。"), { code: "EACCES" }), "", 0);
          return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      });
    },
  },
});

export function providerFetch(kind: ProviderKind, baseURL: string): typeof fetch {
  const destination = baseURL + "/chat/completions";
  const dispatcher = permitsPrivate(kind, new URL(baseURL)) ? undefined : publicDispatcher;
  return (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.href !== destination) throw new Error("Provider 请求地址与配置不符。");
    const options = { ...init, redirect: "error" as const, cache: "no-store" as const, dispatcher };
    return fetch(input, options);
  };
}
