import { createServer, request } from "node:http";
import { BlockList, isIPv4 } from "node:net";
import { isAbsolute } from "node:path";

const origin = process.env.BOTBOT_CODEX_HTTPS_ORIGIN;
const httpsOrigin = origin ? URL.parse(origin) : null;
const httpsSocket = process.env.BOTBOT_CODEX_HTTPS_SOCKET;
if (origin && (httpsOrigin?.protocol !== "https:" || httpsOrigin.origin !== origin || /[*?]/.test(httpsOrigin.host))) {
  throw new Error("BOTBOT_CODEX_HTTPS_ORIGIN must be an exact HTTPS origin.");
}
if (Boolean(origin) !== Boolean(httpsSocket) || (httpsSocket && !isAbsolute(httpsSocket))) {
  throw new Error("Set an exact HTTPS origin and an absolute path to its private ingress socket together.");
}

const hopByHop = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade",
];
const forwardingAliases = new Set([
  "forwarded", "x-real-ip", "cf-connecting-ip", "cf-connecting-ipv6", "cf-visitor", "true-client-ip",
  "x-original-host", "x-original-url", "x-rewrite-url", "x-original-proto", "x-url-scheme", "x-client-ip",
]);

function endToEnd(headers) {
  const copy = { ...headers };
  const connectionNames = (headers.connection ?? "").toLowerCase().split(",").map(name => name.trim());
  for (const name of [...hopByHop, ...connectionNames]) delete copy[name];
  return copy;
}

function reply(response, status, message) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(message + "\n");
}

function validTarget(incoming, host) {
  return incoming.headersDistinct.host?.length === 1 && incoming.headers.host === host &&
    incoming.url?.startsWith("/") && !incoming.url.startsWith("//");
}

function forward(incoming, response, target, host, forwarded = {}) {
  const headers = endToEnd(incoming.headers);
  for (const name of Object.keys(headers)) {
    if (name.startsWith("x-forwarded-") || forwardingAliases.has(name)) delete headers[name];
  }
  headers.host = host;
  Object.assign(headers, forwarded);
  const upstream = request({
    ...target, method: incoming.method, path: incoming.url, headers,
  }, result => {
    response.writeHead(result.statusCode ?? 502, endToEnd(result.headers));
    result.on("error", () => response.destroy());
    result.pipe(response);
  });
  incoming.on("error", () => upstream.destroy());
  response.on("close", () => { if (!response.writableEnded) upstream.destroy(); });
  upstream.on("error", () => {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else reply(response, 502, "BotBot acceptance site is unavailable.");
  });
  incoming.pipe(upstream);
}

function publicIngress(target, forwarded) {
  return createServer((incoming, response) => {
    if (!validTarget(incoming, httpsOrigin.host)) return reply(response, 400, "Invalid public request target.");
    if (incoming.headers.origin !== undefined && incoming.headers.origin !== httpsOrigin.origin) {
      return reply(response, 403, "Invalid public request origin.");
    }
    forward(incoming, response, target, httpsOrigin.host, forwarded);
  });
}

if (process.argv[2] === "--public") {
  if (!httpsSocket) throw new Error("Configure the private HTTPS ingress before starting the loopback relay.");
  publicIngress({ socketPath: httpsSocket }).listen(5387, "127.0.0.1", () => {
    console.info("BotBot public relay listening on 127.0.0.1:5387 via " + httpsSocket);
  });
} else {
  const address = process.env.BOTBOT_CODEX_LAN_IP;
  const port = Number(process.env.BOTBOT_LAN_PORT ?? 3000);
  const webPort = Number(process.env.BOTBOT_WEB_PORT ?? 5387);
  const privateAddresses = new BlockList();
  privateAddresses.addSubnet("10.0.0.0", 8);
  privateAddresses.addSubnet("172.16.0.0", 12);
  privateAddresses.addSubnet("192.168.0.0", 16);
  if (!address || !isIPv4(address) || !privateAddresses.check(address)) {
    throw new Error("Set BOTBOT_CODEX_LAN_IP to the host's private IPv4 address.");
  }
  if ([port, webPort].some(value => !Number.isInteger(value) || value < 1 || value > 65535)) {
    throw new Error("Set BOTBOT_LAN_PORT and BOTBOT_WEB_PORT to valid ports.");
  }
  if (httpsOrigin && webPort === 5387) throw new Error("The acceptance Web upstream must be separate from the public relay port.");

  const host = address + ":" + port;
  const networkAddress = address.split(".").slice(0, 3).join(".") + ".0";
  const clients = new BlockList();
  clients.addSubnet(networkAddress, 24);
  const web = { hostname: "127.0.0.1", port: webPort };
  createServer((incoming, response) => {
    const client = incoming.socket.remoteAddress;
    if (!client || !isIPv4(client) || !clients.check(client)) return reply(response, 403, "LAN subnet required.");
    if (!validTarget(incoming, host)) return reply(response, 400, "Invalid LAN request target.");
    forward(incoming, response, web, host, {
      "x-forwarded-host": host, "x-forwarded-for": client,
      "x-forwarded-proto": "http", "x-forwarded-port": String(port),
    });
  }).listen(port, address, () => {
    console.info("BotBot LAN proxy listening on http://" + host + " for " + networkAddress + "/24 via 127.0.0.1:" + webPort);
  });

  if (httpsOrigin) {
    // Only this private socket can mark requests as received over public HTTPS.
    publicIngress(web, {
      "x-forwarded-host": httpsOrigin.host, "x-forwarded-proto": "https", "x-forwarded-port": httpsOrigin.port || "443",
    }).listen(httpsSocket, () => console.info("BotBot HTTPS ingress listening on " + httpsSocket + " via 127.0.0.1:" + webPort));
  }
}
