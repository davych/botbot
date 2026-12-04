import { expect, test } from "vitest";
import { summarize, tokens } from "@/server/agent/summary";

test("summary carries forward scoped constraints, pending actions and exact numbers", () => {
  const first = summarize([
    { id: "1", seq: 11, role: "user", body: "必须保留关键数字 35%。待办：确认调研时间。" },
    { id: "2", seq: 12, role: "assistant", body: "已完成主题筛选。" },
  ], undefined, ["fixture-artifact"]);
  const resumed = summarize([{ id: "3", seq: 13, role: "user", body: "下一步分配 3 个工作组。" }], first);
  expect(resumed.constraints).toContain("必须保留关键数字 35%");
  expect(resumed.pending.join()).toContain("确认调研时间");
  expect(resumed.completed).toContain("已完成主题筛选");
  expect(resumed.numbers).toEqual(["35%", "3"]);
  expect(resumed.artifacts).toEqual(["fixture-artifact"]);
  expect(tokens("测试").valueOf()).toBeGreaterThan(tokens("ab"));
});
