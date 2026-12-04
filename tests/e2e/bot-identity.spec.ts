import { expect, test, type APIRequestContext } from "@playwright/test";
import { register } from "./fixtures";

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

async function create(request: APIRequestContext, path: string, data: object): Promise<{ id: string }> {
  const response = await request.post(path, { data });
  expect(response.status()).toBe(201);
  return response.json();
}

test("touch Bot rows display complete names and namesake descriptions before opening the correct Chat", async ({ page, context }) => {
  await register(context.request, "侧栏 Bot 身份验收");
  const prefix = "为跨部门筹备与沟通集中处理报名名单、场地安排、人力、物料采购和预算控制的活动协调机器人·";
  const entries = [
    { name: prefix + "共同名", description: "甲组身份", chat: "甲组最近 Chat" },
    { name: prefix + "共同名", description: "第三组同名身份", chat: "第三组最近 Chat" },
    { name: prefix + "末尾北馆", description: "", chat: "北馆最近 Chat" },
    { name: prefix + "末尾南馆", description: "", chat: "南馆最近 Chat" },
  ];
  const targets = await Promise.all(entries.map(async row => {
    const bot = await create(context.request, "/api/bots", { name: row.name, description: row.description });
    const thread = await create(context.request, "/api/threads", { botId: bot.id, name: row.chat });
    return { ...row, threadId: thread.id };
  }));
  await page.goto("/?view=bots");
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  const open = page.getByRole("button", { name: "切换会话侧栏" });
  const list = page.getByRole("list", { name: "Bots", exact: true });
  await open.tap();
  for (const target of targets) {
    const label = target.description ? target.name + " " + target.description : target.name;
    const link = list.getByRole("link", { name: label, exact: true });
    await expect(link).toBeVisible();
    await link.scrollIntoViewIfNeeded();
    const fullyShown = await link.evaluate((row, target) => {
      const outer = row.getBoundingClientRect();
      const labels = [...row.querySelectorAll("span")].filter(node => node.textContent === target.name
        || (target.description && node.textContent === target.description));
      return labels.length > 0 && labels.every(node => {
        const bounds = node.getBoundingClientRect();
        return bounds.top >= outer.top && bounds.bottom <= outer.bottom && bounds.right <= outer.right;
      });
    }, target);
    expect(fullyShown).toBe(true);
    await link.tap();
    await expect(page).toHaveURL(new RegExp("thread=" + target.threadId + "$"));
    await expect(page.getByRole("heading", { name: target.chat, exact: true })).toBeVisible();
    await open.tap();
  }
});
