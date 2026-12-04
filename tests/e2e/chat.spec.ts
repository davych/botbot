import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("official runtime renders a durable streamed message and service tool", async ({ page }) => {
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号" }).click();
  await page.getByLabel("姓名").fill("演示用户");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "注册", exact: true }).click();
  await expect(page.getByRole("heading", { name: "演示会话" })).toBeVisible();
  await page.getByRole("textbox", { name: "消息" }).fill("一起梳理社区活动");
  await page.getByRole("button", { name: "发送" }).click();
  await page.getByRole("button", { name: /已调用.*整理需求/ }).click();
  await expect(page.getByText("需求已读取", { exact: false })).toBeVisible();
  await expect(page.getByText("我们可以先整理目标与约束", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByText("我们可以先整理目标与约束", { exact: false })).toHaveCount(1);
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page.getByRole("heading", { name: "登录工作区" })).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByText("我们可以先整理目标与约束", { exact: false })).toHaveCount(1);
});
