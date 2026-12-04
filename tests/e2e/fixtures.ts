import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";

export async function fillMention(page: Page, bot: string, text: string) {
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await input.fill("@" + bot);
  await page.getByRole("listbox", { name: "可提及的 Bot" }).getByRole("option").filter({ hasText: "@" + bot }).click();
  await input.fill("@" + bot + " " + text);
}

export async function measureTextContrast(text: Locator) {
  return text.evaluate(element => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const pixel = canvas.getContext("2d", { colorSpace: "srgb" })!;
    const style = getComputedStyle(element);
    function renderedColor(color: string) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.globalCompositeOperation = "source-over";
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      // Paint each ancestor behind its contents, then apply its group opacity.
      for (let layer: Element | null = element; layer; layer = layer.parentElement) {
        const { backgroundColor, opacity } = getComputedStyle(layer);
        pixel.globalCompositeOperation = "destination-over";
        pixel.fillStyle = backgroundColor;
        pixel.fillRect(0, 0, 1, 1);
        if (opacity === "1") continue;
        pixel.globalCompositeOperation = "destination-in";
        pixel.globalAlpha = Number(opacity);
        pixel.fillStyle = "white";
        pixel.fillRect(0, 0, 1, 1);
        pixel.globalAlpha = 1;
      }
      pixel.globalCompositeOperation = "destination-over";
      pixel.fillStyle = "white";
      pixel.fillRect(0, 0, 1, 1);
      return [...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    }
    const luminance = (rgb: number[]) => rgb.reduce((sum, byte, index) => {
      const value = byte / 255;
      const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
    const hex = (rgb: number[]) => "#" + rgb.map(byte => byte.toString(16).padStart(2, "0")).join("");
    const foreground = renderedColor(style.color);
    const background = renderedColor("transparent");
    const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return { foreground: hex(foreground), background: hex(background), fontSize: style.fontSize,
      cssColor: style.color, contrast: (light + 0.05) / (dark + 0.05) };
  });
}

export const fixturePassword = () => randomUUID() + "!test";
const testURL = process.env.BOTBOT_TEST_URL ?? "http://localhost:5300";
const authHeaders = { origin: new URL(testURL).origin };
export async function register(request: APIRequestContext, name: string, extra?: object) {
  const email = randomUUID() + "@example.test";
  const reply = await request.post("/api/auth/sign-up/email", { headers: authHeaders, data: { name, email, password: fixturePassword(), ...extra } });
  expect(reply.status()).toBe(200);
  return { email, user: (await reply.json()).user };
}
async function adminStorageState(browser: Browser) {
  const context = await browser.newContext({ baseURL: testURL });
  try {
    const response = await context.request.post("/api/auth/sign-in/email", {
      headers: authHeaders,
      data: { email: process.env.BOTBOT_ADMIN_EMAIL, password: process.env.BOTBOT_ADMIN_PASSWORD },
    });
    expect(response.status()).toBe(200);
    return await context.storageState();
  } finally { await context.close(); }
}

const adminSessions = new WeakMap<Browser, ReturnType<typeof adminStorageState>>();
export async function adminContext(browser: Browser) {
  let session = adminSessions.get(browser);
  if (!session) {
    // Keep the real session in memory while each test gets an isolated browser context.
    session = adminStorageState(browser).catch(error => { adminSessions.delete(browser); throw error; });
    adminSessions.set(browser, session);
  }
  return browser.newContext({ baseURL: testURL, storageState: await session });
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
