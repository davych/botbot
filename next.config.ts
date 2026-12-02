import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg", "pg-boss", "better-auth", "playwright", "playwright-core"],
  poweredByHeader: false,
  agentRules: false,
};

export default config;
