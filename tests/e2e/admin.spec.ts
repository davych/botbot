import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { adminContext } from "./fixtures";

test("administrator configures the local private bucket and runs its full read/write probe from the page", async ({ browser }) => {
  const admin = await adminContext(browser);
  try {
    const page = await admin.newPage();
    await page.goto("/admin");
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
    await storage.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "测试读写" }).click();
    await expect(storage.getByText("put 通过 · get 通过 · head 通过 · hash 通过 · delete 通过")).toBeVisible();
    await storage.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "编辑" }).click();
    await expect(page.getByRole("dialog", { name: "编辑存储" }).getByLabel("Secret Key")).toHaveValue("");
  } finally { await admin.close(); }
});
