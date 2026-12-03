import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { isIPv4 } from "node:net";
import { db } from "../db";
import { account, session, user, verification } from "../db/schema";

const baseURL = process.env.BETTER_AUTH_URL;
const lanIP = process.env.BOTBOT_CODEX_LAN_IP;
export const lanOrigin = lanIP && isIPv4(lanIP) && baseURL?.startsWith("http://")
  ? new URL("http://" + lanIP + ":3000") : undefined;

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  baseURL: baseURL && lanOrigin ? {
    allowedHosts: [new URL(baseURL).host, lanOrigin.host],
    protocol: "http",
    fallback: baseURL,
  } : baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  user: { additionalFields: {
    role: { type: ["user", "admin"], defaultValue: "user", input: false },
    enabled: { type: "boolean", defaultValue: true, input: false },
  } },
});
