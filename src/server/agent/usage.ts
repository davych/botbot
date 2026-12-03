import { usageRecords } from "../db/schema";
import type { Task } from "./state";
import { tokens } from "./summary";

type Usage = { inputTokens?: number; outputTokens?: number };

function measure(value: number | undefined, fallback: unknown) {
  if (value !== undefined && Number.isFinite(value) && value >= 0) return { tokens: Math.round(value), source: "reported" as const };
  if (fallback !== undefined) return { tokens: tokens(fallback), source: "estimated" as const };
  return { tokens: 0, source: "missing" as const };
}

export function tokenReading(task: Task, step: number, usage: Usage, input?: unknown, output?: unknown): typeof usageRecords.$inferInsert {
  const measuredInput = measure(usage.inputTokens, input);
  const measuredOutput = measure(usage.outputTokens, output);
  return {
    taskId: task.id, step, modelVersionId: task.modelVersionId, providerVersionId: task.providerVersionId,
    inputTokens: measuredInput.tokens, outputTokens: measuredOutput.tokens, inputSource: measuredInput.source, outputSource: measuredOutput.source,
  };
}
