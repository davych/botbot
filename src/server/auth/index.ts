import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { isIPv4 } from "node:net";
import { db } from "../db";
import { account, session, user, verification } from "../db/schema";

const baseURL = process.env.BETTER_AUTH_URL;
const lanIP = process.env.BOTBOT_CODEX_LAN_IP;
export const lanOrigin = lanIP && isIPv4(lanIP) && baseURL?.startsWith("http://")
  ? new URL("http://" + lanIP + ":3000") : undefined;
const httpsPreview = process.env.BOTBOT_CODEX_HTTPS_ORIGIN;
const cookiePrefix = process.env.BOTBOT_AUTH_COOKIE_PREFIX;
if (cookiePrefix && !/^[a-z0-9-]{1,40}$/.test(cookiePrefix)) throw new Error("BOTBOT_AUTH_COOKIE_PREFIX has an invalid format.");
export const httpsOrigin = httpsPreview ? URL.parse(httpsPreview) : null;
if (httpsPreview && (httpsOrigin?.protocol !== "https:" || httpsOrigin.origin !== httpsPreview || /[*?]/.test(httpsOrigin.host))) {
  throw new Error("BOTBOT_CODEX_HTTPS_ORIGIN must be an exact HTTPS origin.");
}

const authStatusCodes = new Set(["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "TOO_MANY_REQUESTS", "INTERNAL_SERVER_ERROR"]);
const options = {
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  secret: process.env.BETTER_AUTH_SECRET,
  logger: {
    level: "warn",
    log(level, code) {
      // Database exceptions can include the bound session token.
      const description = authStatusCodes.has(code) ? code : "Authentication service";
      if (level === "error") console.error("Better Auth", description);
      else if (level === "warn") console.warn("Better Auth", description);
    },
  },
  advanced: cookiePrefix ? { cookiePrefix } : undefined,
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  user: { additionalFields: {
    role: { type: ["user", "admin"], defaultValue: "user", input: false },
    enabled: { type: "boolean", defaultValue: true, input: false },
  } },
} satisfies BetterAuthOptions;

export const auth = betterAuth({
  ...options,
  baseURL: baseURL && lanOrigin ? {
    allowedHosts: [new URL(baseURL).host, lanOrigin.host],
    protocol: "http",
    fallback: baseURL,
  } : baseURL,
});

// The temporary HTTPS host can use Secure cookies without changing HTTP sessions on the LAN.
const httpsAuth = httpsOrigin && betterAuth({
  ...options,
  baseURL: httpsOrigin.origin,
  emailAndPassword: { ...options.emailAndPassword, disableSignUp: true },
});

export function isPublicRequest(headers: Headers) {
  return httpsOrigin !== null && headers.get("host") === httpsOrigin.host;
}

export function authForRequest(headers: Headers) {
  return httpsAuth && isPublicRequest(headers) ? httpsAuth : auth;
}
