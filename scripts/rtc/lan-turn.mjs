import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { join } from "node:path";

const [host, directory] = process.argv.slice(2);
if (!host || !isIPv4(host) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || !directory) {
  throw new Error("Usage: node scripts/rtc/lan-turn.mjs <private IPv4 address> <private config directory>");
}
const subnet = host.slice(0, host.lastIndexOf("."));
await mkdir(directory, { recursive: true, mode: 0o700 });
const secretFile = join(directory, "secret");
try {
  await writeFile(secretFile, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const secret = (await readFile(secretFile, "utf8")).trim();
if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("The TURN secret file is invalid.");
await writeFile(join(directory, "turnserver.conf"), [
  "listening-port=3478",
  "min-port=49170",
  "max-port=49191",
  "realm=botbot-lan",
  "fingerprint",
  "use-auth-secret",
  `static-auth-secret=${secret}`,
  "no-udp",
  "no-tls",
  "no-dtls",
  "no-cli",
  "no-multicast-peers",
  "denied-peer-ip=0.0.0.0-255.255.255.255",
  "denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
  `allowed-peer-ip=${subnet}.0-${subnet}.255`,
  "total-quota=20",
  "user-quota=8",
  "log-file=stdout",
].join("\n") + "\n", { mode: 0o600 });
