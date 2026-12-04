import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { adminContext, register } from "./fixtures";

const modules = [["providers", "Provider 与模型"], ["storage", "对象存储"], ["accounts", "账号与能力"],
  ["skills", "平台 Skills"], ["connections", "系统 MCP"]] as const;

test("admin fragments select one module through direct links, refresh and browser history", async ({ browser }) => {
  const admin = await adminContext(browser);
  try {
    const page = await admin.newPage();
    const nav = page.getByRole("navigation", { name: "平台管理分区" });
    for (const [id, title] of modules) {
      await page.goto("/admin#" + id);
      await page.reload();
      await expect(page.locator("main > section")).toHaveCount(1);
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-current", "page");
    }
    await nav.getByRole("link", { name: "对象存储" }).click();
    await expect(page.getByRole("region", { name: "对象存储" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("region", { name: "系统 MCP", exact: true })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/#storage$/);
    await expect(page.getByRole("region", { name: "对象存储" })).toBeVisible();

    await page.route("**/api/admin/skills", route => route.fulfill({ status: 503, json: { error: "暂时无法读取 Skills。" } }));
    await nav.getByRole("link", { name: "平台 Skills" }).click();
    const skills = page.getByRole("region", { name: "平台 Skills" });
    await expect(skills.getByRole("alert")).toContainText("暂时无法读取 Skills。");
    await page.unroute("**/api/admin/skills");
    await skills.getByRole("button", { name: "重试加载" }).click();
    await expect(skills.getByRole("button", { name: "创建 Skill" })).toBeEnabled();
  } finally { await admin.close(); }
});

test("a touch viewport keeps module navigation collapsible and the Skill form usable by keyboard", async ({ browser, baseURL }) => {
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await mobile.newPage();
    expect((await page.goto("/admin"))?.status()).toBe(404);
    await page.goto("/");
    await page.getByLabel("邮箱").fill(process.env.BOTBOT_ADMIN_EMAIL!);
    await page.getByLabel("密码").fill(process.env.BOTBOT_ADMIN_PASSWORD!);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.getByRole("button", { name: "账号和设置" })).toBeVisible();
    expect((await page.goto("/admin#skills"))?.status()).toBe(200);
    const menu = page.getByRole("button", { name: "打开平台管理导航" });
    await expect(menu).toBeVisible();
    await expect(page.getByRole("navigation", { name: "平台管理分区" })).toBeHidden();
    for (const [id, title] of modules) {
      await menu.click();
      const nav = page.getByRole("dialog", { name: "平台管理" }).getByRole("navigation", { name: "平台管理分区" });
      await nav.getByRole("link", { name: title, exact: true }).click();
      await expect(nav).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    await page.goto("/admin#skills");
    const create = page.getByRole("button", { name: "创建 Skill" });
    await create.click();
    const editor = page.getByRole("dialog", { name: "创建 Skill" });
    await expect(editor.getByLabel("Skill 名称")).toBeFocused();
    expect(await editor.evaluate(element => element.clientWidth)).toBe(390);
    await page.setViewportSize({ width: 390, height: 490 });
    await editor.getByLabel("指令").fill("保留完整指令和取消按钮。".repeat(80));
    await expect(editor.getByRole("button", { name: "保存 Skill" })).toBeInViewport();
    expect(await editor.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
    await page.keyboard.press("Escape");
    await expect(create).toBeFocused();
  } finally { await mobile.close(); }
});

test("administrator configures the local private bucket and runs its full read/write probe from the page", async ({ browser }) => {
  const admin = await adminContext(browser);
  try {
    const page = await admin.newPage();
    await page.goto("/admin#storage");
    const storage = page.getByRole("region", { name: "对象存储" });
    const name = "MinIO 运维验收 " + randomUUID().slice(0, 6);
    await storage.getByRole("button", { name: "添加存储" }).click();
    const editor = page.getByRole("dialog", { name: "添加存储" });
    await expect(editor.getByLabel("名称", { exact: true })).toBeFocused();
    await editor.getByLabel("名称", { exact: true }).fill(name);
    await editor.getByLabel("API 地址", { exact: true }).fill(process.env.MINIO_ENDPOINT!);
    await editor.getByLabel("Bucket").fill(process.env.MINIO_BUCKET!);
    await editor.getByLabel("Region").fill(process.env.MINIO_REGION ?? "us-east-1");
    await editor.getByLabel("Access Key").fill(process.env.MINIO_ROOT_USER!);
    await editor.getByLabel("Secret Key").fill(process.env.MINIO_ROOT_PASSWORD!);
    await editor.getByRole("button", { name: "保存存储" }).click();
    await expect(editor).toHaveCount(0);
    await expect(storage.getByText("存储配置已保存。")).toBeVisible();
    const row = storage.getByRole("button", { name, exact: true });
    await row.click();
    const detail = page.getByRole("dialog", { name, exact: true });
    await detail.getByRole("button", { name: "测试读写" }).click();
    await expect(detail.getByText("读写测试全部通过。")).toBeVisible();
    const steps = detail.getByRole("list", { name: "读写测试结果" });
    for (const step of ["put", "get", "head", "hash", "delete"]) await expect(steps).toContainText(new RegExp(`${step}\\s*通过`));
    await detail.getByRole("button", { name: "编辑存储" }).click();
    const editing = page.getByRole("dialog", { name: "编辑存储" });
    await expect(editing.getByLabel("Secret Key")).toHaveValue("");
    await editing.getByLabel("API 地址", { exact: true }).fill(process.env.MINIO_ENDPOINT! + "/bucket");
    await editing.getByRole("button", { name: "保存存储" }).click();
    await expect(editing.getByRole("alert")).toHaveText("请输入受信任的 HTTPS 存储 API 地址。");
    await editing.getByLabel("API 地址", { exact: true }).fill(process.env.MINIO_ENDPOINT!);
    await editing.getByRole("button", { name: "保存存储" }).click();
    await expect(detail.getByText("存储配置已保存。")).toBeVisible();
    await detail.getByRole("button", { name: "暂停写入", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "暂停写入" }).click();
    await expect(detail.getByText("已暂停写入。")).toBeVisible();
    await detail.getByRole("button", { name: "启用写入" }).click();
    await expect(detail.getByText("已启用写入。")).toBeVisible();
  } finally { await admin.close(); }
});

test("account permissions follow role and disabling a member revokes their session", async ({ browser, baseURL }) => {
  const admin = await adminContext(browser);
  const member = await browser.newContext({ baseURL });
  try {
    const name = "合成普通账号 " + randomUUID().slice(0, 6);
    await register(member.request, name);
    expect((await member.request.get("/admin")).status()).toBe(404);
    expect((await member.request.get("/api/admin/overview")).status()).toBe(403);
    const page = await admin.newPage();
    await page.goto("/admin#accounts");
    await page.getByRole("list", { name: "账号" }).getByRole("button", { name, exact: true }).click();
    const account = page.getByRole("dialog", { name, exact: true });
    await expect(account.getByText("普通用户", { exact: true })).toBeVisible();
    await expect(account.getByText("无权限", { exact: true })).toHaveCount(1);
    await account.getByRole("button", { name: "停用账号" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "停用账号" }).click();
    await expect(account.getByText("账号已停用。")).toBeVisible();
    await expect(account.getByText("无权限", { exact: true })).toHaveCount(3);
    expect((await member.request.get("/api/workspace")).status()).toBe(401);
    await page.route("**/api/admin/overview", route => route.fulfill({ status: 503, json: { error: "暂时无法启用账号。" } }), { times: 1 });
    await account.getByRole("button", { name: "启用账号" }).click();
    await expect(account.getByRole("alert")).toHaveText("暂时无法启用账号。");
    await account.getByRole("button", { name: "启用账号" }).click();
    await expect(account.getByText("账号已启用。")).toBeVisible();
    await expect(account.getByText("无权限", { exact: true })).toHaveCount(1);
  } finally { await Promise.all([admin.close(), member.close()]); }
});

test("system MCP manages discovery, masked credentials and read-only checks against the fixture", async ({ browser }) => {
  const fixture = process.env.BOTBOT_TEST_MCP_ORIGIN;
  test.skip(!fixture, "Requires the controlled system MCP fixture");
  const admin = await adminContext(browser);
  try {
    const page = await admin.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin#connections");
    const name = "合成系统 MCP " + randomUUID().slice(0, 6);
    await page.getByRole("button", { name: "添加连接", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "添加系统 MCP" });
    await editor.getByLabel("连接来源").selectOption("github");
    await expect(editor.getByLabel("MCP API 地址")).toHaveValue("https://api.githubcopilot.com/mcp/");
    await expect(editor.getByLabel("认证")).toHaveValue("bearer");
    await editor.getByLabel("连接来源").selectOption("custom");
    await editor.getByLabel("连接名称").fill(name);
    await editor.getByLabel("MCP API 地址").fill(fixture + "/unavailable");
    await editor.getByLabel("认证").selectOption("bearer");
    await editor.getByLabel("Bearer Token", { exact: true }).fill("admin-mcp-fixture-token");
    await editor.getByRole("checkbox", { name: "信任远程只读声明" }).check();
    await editor.getByRole("button", { name: "保存并发现" }).click();
    await expect(editor.getByRole("alert")).toContainText("无法发现 MCP 工具");
    await expect(editor.getByLabel("连接名称")).toHaveValue(name);
    await editor.getByLabel("MCP API 地址").fill(fixture + "/mcp");
    await editor.getByRole("button", { name: "保存并发现" }).click();
    await expect(page.getByText("连接已保存，发现 3 个工具。")).toBeVisible();
    const row = page.getByRole("button", { name, exact: true });
    await row.click();
    const detail = page.getByRole("dialog", { name, exact: true });
    const tools = detail.getByRole("list", { name: "已发现的工具" });
    await expect(tools.getByRole("listitem").filter({ hasText: "mark_round1_checked" })).toContainText("需审批");
    await detail.getByLabel("只读工具").selectOption("lookup_round1_record");
    await detail.getByRole("button", { name: "测试只读调用" }).click();
    await expect(detail.getByRole("alert")).toContainText("MCP 测试失败");
    await detail.getByLabel("JSON 参数").fill('{"recordId":"admin-mcp-test"}');
    await detail.getByRole("button", { name: "测试只读调用" }).click();
    await expect(detail.getByLabel("工具返回结果")).toContainText("AI_R1_READ_OK_V1");
    await detail.getByRole("button", { name: "编辑连接" }).click();
    const editing = page.getByRole("dialog", { name: "编辑连接" });
    await expect(editing.getByLabel("Bearer Token", { exact: true })).toHaveValue("");
    await editing.getByRole("button", { name: "保存并发现" }).click();
    await expect(detail.getByText("连接已保存，发现 3 个工具。")).toBeVisible();
    await detail.getByRole("button", { name: "断开连接", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "断开连接" }).click();
    await expect(detail.getByText("连接已断开。")).toBeVisible();
    await expect(detail.getByRole("button", { name: "测试只读调用" })).toHaveCount(0);
    await detail.getByRole("button", { name: "启用并检测" }).click();
    await expect(detail.getByText("连接检测通过，发现 3 个工具。")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
  } finally { await admin.close(); }
});
