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
    await storage.getByLabel("名称", { exact: true }).fill(name);
    await storage.getByLabel("API 地址", { exact: true }).fill(process.env.MINIO_ENDPOINT!);
    await storage.getByLabel("Bucket").fill(process.env.MINIO_BUCKET!);
    await storage.getByLabel("Region").fill(process.env.MINIO_REGION ?? "us-east-1");
    await storage.getByLabel("Access Key").fill(process.env.MINIO_ROOT_USER!);
    await storage.getByLabel("Secret Key").fill(process.env.MINIO_ROOT_PASSWORD!);
    await storage.getByRole("button", { name: "保存存储" }).click();
    await expect(storage.getByText("存储配置已保存。")).toBeVisible();
    await storage.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "测试读写" }).click();
    await expect(storage.getByText("put 通过 · get 通过 · head 通过 · hash 通过 · delete 通过")).toBeVisible();
    await expect(storage.getByLabel("Secret Key")).toHaveValue("");
  } finally { await admin.close(); }
});
