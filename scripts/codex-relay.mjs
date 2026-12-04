import { connect, createServer } from "node:net";

// The private Unix socket can be mounted without granting containers access to the host network.
createServer(client => {
  const bridge = connect("/run/botbot-codex/bridge.sock");
  client.on("error", () => bridge.destroy());
  bridge.on("error", () => client.destroy());
  client.on("close", () => bridge.destroy());
  bridge.on("close", () => client.destroy());
  client.pipe(bridge).pipe(client);
}).listen(4401, "0.0.0.0");
