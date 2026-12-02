import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg", "pg-boss", "better-auth", "playwright", "playwright-core", "undici"],
  poweredByHeader: false,
  agentRules: false,
};

export default config;
