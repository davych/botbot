import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";

export async function fillMention(page: Page, bot: string, text: string) {
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await input.fill("@" + bot);
  await page.getByRole("listbox", { name: "可提及的 Bot" }).getByRole("option").filter({ hasText: "@" + bot }).click();
  await input.fill("@" + bot + " " + text);
}

export const fixturePassword = () => randomUUID() + "!test";
export async function register(request: APIRequestContext, name: string, extra?: object) {
  const email = randomUUID() + "@example.test";
  const reply = await request.post("/api/auth/sign-up/email", { data: { name, email, password: fixturePassword(), ...extra } });
  expect(reply.status()).toBe(200);
  return { email, user: (await reply.json()).user };
}
export async function adminContext(browser: Browser) {
  const context = await browser.newContext({ baseURL: process.env.BOTBOT_TEST_URL ?? "http://localhost:5300" });
  const response = await context.request.post("/api/auth/sign-in/email", {
    data: { email: process.env.BOTBOT_ADMIN_EMAIL, password: process.env.BOTBOT_ADMIN_PASSWORD },
  });
  expect(response.status()).toBe(200);
  return context;
}
export async function configureStorage(request: APIRequestContext, name: string, prefix: string) {
  const response = await request.post("/api/admin/storage", { data: {
    name, kind: "minio", endpoint: process.env.MINIO_ENDPOINT, bucket: process.env.MINIO_BUCKET,
    region: process.env.MINIO_REGION ?? "us-east-1", prefix, defaultWrite: true,
    credentials: { accessKeyId: process.env.MINIO_ROOT_USER, secretAccessKey: process.env.MINIO_ROOT_PASSWORD },
  } });
  expect(response.status(), await response.text()).toBe(201);
  return await response.json() as { id: string; versionId: string };
}
