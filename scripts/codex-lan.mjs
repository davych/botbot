import { createServer, request } from "node:http";
import { BlockList, isIPv4 } from "node:net";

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

const host = address + ":" + port;
const networkAddress = address.split(".").slice(0, 3).join(".") + ".0";
const clients = new BlockList();
clients.addSubnet(networkAddress, 24);
const hopByHop = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade",
];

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

createServer((incoming, response) => {
  const client = incoming.socket.remoteAddress;
  if (!client || !isIPv4(client) || !clients.check(client)) {
    return reply(response, 403, "LAN subnet required.");
  }
  if (incoming.headers.host !== host || !incoming.url?.startsWith("/") || incoming.url.startsWith("//")) {
    return reply(response, 400, "Invalid LAN request target.");
  }

  const headers = endToEnd(incoming.headers);
  for (const name of Object.keys(headers)) {
    if (name === "forwarded" || name.startsWith("x-forwarded-")) delete headers[name];
  }
  headers.host = host;
  headers["x-forwarded-host"] = host;
  headers["x-forwarded-for"] = client;
  headers["x-forwarded-proto"] = "http";
  headers["x-forwarded-port"] = String(port);
  const upstream = request({
    hostname: "127.0.0.1", port: webPort, method: incoming.method, path: incoming.url, headers,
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
    else reply(response, 502, "Local botbot Web is unavailable.");
  });
  incoming.pipe(upstream);
}).listen(port, address, () => {
  console.info("botbot LAN proxy listening on http://" + host + " for " + networkAddress + "/24");
});
