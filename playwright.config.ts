import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: process.env.BOTBOT_TEST_URL ?? "http://localhost:5300",
    viewport: { width: 1366, height: 900 },
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
  },
  timeout: 30_000,
  expect: { timeout: 12_000 },
  workers: 1,
});
