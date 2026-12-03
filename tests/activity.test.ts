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
