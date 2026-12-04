import { EventType } from "@ag-ui/core";
import { expect, test } from "vitest";
import { activityEvent, applyTaskEvent, initialProgress, publicToolEvent } from "@/shared/contracts/activity";

test("activity replay preserves verified fragments, previous tool state and a monotonic cursor", () => {
  let progress = initialProgress("running");
  progress = applyTaskEvent(progress, 2, activityEvent({ kind: "model", step: 0 }));
  const summary = activityEvent({ kind: "summary", id: "public", delta: "核对人数。" });
  progress = applyTaskEvent(progress, 3, summary);
  expect(applyTaskEvent(progress, 3, summary)).toBe(progress);
  expect(applyTaskEvent(progress, 1, { type: EventType.RUN_ERROR, message: "old" })).toBe(progress);
  progress = applyTaskEvent(progress, 4, { type: EventType.TEXT_MESSAGE_START, messageId: "msg", role: "assistant" });
  progress = applyTaskEvent(progress, 6, { type: EventType.TEXT_MESSAGE_CONTENT, messageId: "msg", delta: "部分正文。" });
  progress = applyTaskEvent(progress, 8, { type: EventType.TOOL_CALL_START, toolCallId: "tool", toolCallName: "登记" });
  progress = applyTaskEvent(progress, 9, activityEvent({ kind: "tool", id: "tool", state: "denied" }));
  progress = applyTaskEvent(progress, 10, { type: EventType.TOOL_CALL_RESULT, messageId: "result", toolCallId: "tool", content: "private" });
  expect(progress).toMatchObject({ text: { body: "部分正文。" }, summaries: [{ text: "核对人数。" }], tools: [{ state: "denied" }] });
  progress = applyTaskEvent(progress, 11, { type: EventType.RUN_STARTED, threadId: "thread", runId: "again" });
  progress = applyTaskEvent(progress, 12, activityEvent({ kind: "model", step: 0 }));
  expect(progress).toMatchObject({ text: undefined, summaries: [], tools: [{ state: "denied" }] });
});

test("legacy tool payloads and unrecognized reasoning fields never enter the chat projection", () => {
  const args = { type: EventType.TOOL_CALL_ARGS, toolCallId: "tool", delta: "credential" };
  const result = { type: EventType.TOOL_CALL_RESULT, messageId: "result", toolCallId: "tool", content: "private" };
  expect(publicToolEvent(args)).toMatchObject({ delta: "{}" });
  expect(publicToolEvent(result)).toMatchObject({ content: "调用已处理" });
  const projected = applyTaskEvent(initialProgress("running"), 1,
    { type: EventType.CUSTOM, name: "provider.private-reasoning", value: { text: "hidden" } });
  expect(projected.summaries).toEqual([]);
});

test("a continued model step replaces its partial summary and keeps completed earlier summaries", () => {
  let progress = initialProgress("running");
  progress = applyTaskEvent(progress, 1, activityEvent({ kind: "model", step: 0 }));
  progress = applyTaskEvent(progress, 2, { type: EventType.REASONING_MESSAGE_CONTENT, messageId: "step0", delta: "第一步。" });
  progress = applyTaskEvent(progress, 3, activityEvent({ kind: "model", step: 1 }));
  progress = applyTaskEvent(progress, 4, { type: EventType.REASONING_MESSAGE_CONTENT, messageId: "partial", delta: "未完成。" });
  progress = applyTaskEvent(progress, 5, activityEvent({ kind: "model", step: 1 }));
  progress = applyTaskEvent(progress, 6, { type: EventType.REASONING_MESSAGE_CONTENT, messageId: "step1", delta: "第二步。" });
  expect(progress.summaries.map(row => row.text)).toEqual(["第一步。", "第二步。"]);
});

test("approval preview and result frames expose only the bound public fields", () => {
  const id = "b45e70d2-7592-4d04-b252-f3d23a364e3c";
  const start = { type: EventType.TOOL_CALL_START, toolCallId: id, toolCallName: "mark_round1_checked" };
  const preview = { kind: "round1_mark_checked", operation: "mark_round1_checked",
    connection: { name: "Fixture", version: 1, authorization: "private" },
    target: { recordId: "case-a", nested: { key: "private" } }, changes: { marked: true, privateNote: "private" } };
  const wire = { type: EventType.CUSTOM, name: "botbot.task.activity.v1",
    value: { kind: "approval_preview", id, preview, args: { secret: "private" } } };
  const result = { type: EventType.CUSTOM, name: wire.name, value: {
    kind: "public_tool_result", id, result: { recordId: "case-a", marked: true, morning: 5, afternoon: [3, 2, 2], privateProbe: "private" },
  } };
  const progress = applyTaskEvent(applyTaskEvent(applyTaskEvent(initialProgress("running"), 1, start), 2, wire), 3, result);
  expect(progress.tools[0].preview).toEqual({ kind: "round1_mark_checked", operation: "mark_round1_checked",
    connection: { name: "Fixture", version: 1 }, target: { recordId: "case-a" }, changes: { marked: true } });
  expect(progress.tools[0].result).toEqual({ recordId: "case-a", marked: true, morning: 5, afternoon: [3, 2, 2] });
  expect(JSON.stringify([publicToolEvent(wire), publicToolEvent(result), progress])).not.toContain("private");
});
