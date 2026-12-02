import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

export const fixtureSections = (request: string) => [
  "收到。我已记录你的需求。", "「" + request.slice(0, 150) + "」", "我们可以先整理目标与约束，再一起确认下一步。",
];

export function demoModel(sections: string[], options?: {
  delay?: number; interrupt?: boolean; call?: { name: string; input: object };
}) {
  const id = "demo-text";
  return new MockLanguageModelV4({
    modelId: "botbot-demo",
    doStream: async () => ({
      stream: simulateReadableStream<Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never>({
        chunkDelayInMs: options?.delay ?? 250,
        chunks: [
          { type: "text-start", id },
          ...sections.map((text, index) => ({ type: "text-delta" as const, id, delta: text + (index === sections.length - 1 ? "" : "\n") })),
          ...(options?.call ? [{ type: "tool-call" as const, toolCallId: "demo-call", toolName: options.call.name, input: JSON.stringify(options.call.input) }] : []),
          ...(options?.interrupt ? [] : [
            { type: "text-end" as const, id },
            { type: "finish" as const, finishReason: { unified: options?.call ? "tool-calls" as const : "stop" as const, raw: "stop" }, usage: {
              inputTokens: { total: 8, noCache: 8, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 24, text: 24, reasoning: 0 },
            } },
          ]),
        ],
      }),
    }),
  });
}
