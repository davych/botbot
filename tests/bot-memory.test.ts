import { expect, test } from "vitest";
import { memoryText } from "@/server/services/bot-content";

test.each([
  { role: "private", channelName: null },
  { role: "owner", channelName: "纸鸢频道" },
] as const)("MEMORY.md uses Shanghai midnight for $role records", scope => {
  const records = [
    { title: "UTC 零点", date: new Date("2026-12-04T00:00:00Z"), version: 1 },
    { title: "UTC 零点前一秒", date: new Date("2026-12-03T23:59:59Z"), version: 2 },
    { title: "北京时间零点", date: new Date("2026-12-03T16:00:00Z"), version: 1 },
    { title: "北京时间零点前一秒", date: new Date("2026-12-03T15:59:59Z"), version: 1 },
  ];
  const lines = memoryText(scope, records, "Asia/Shanghai").split("\n").slice(2);
  expect(lines).toEqual([
    "- 2026-12-04 · UTC 零点 · 第 1 版",
    "- 2026-12-04 · UTC 零点前一秒 · 第 2 版",
    "- 2026-12-04 · 北京时间零点 · 第 1 版",
    "- 2026-12-03 · 北京时间零点前一秒 · 第 1 版",
  ]);
});

test("MEMORY.md formats the same record for each viewer, with UTC for callers without a timezone", () => {
  const scope = { role: "member", channelName: "纸鸢频道" } as const;
  const date = new Date("2026-12-03T23:59:59Z");
  const records = [{ title: "活动通知", date, version: 1 }];
  expect(memoryText(scope, records, "Asia/Shanghai")).toContain("- 2026-12-04 · 活动通知");
  expect(memoryText(scope, records, "America/Los_Angeles")).toContain("- 2026-12-03 · 活动通知");
  expect(memoryText(scope, records)).toContain("- 2026-12-03 · 活动通知");
  expect(date.toISOString()).toBe("2026-12-03T23:59:59.000Z");
});
