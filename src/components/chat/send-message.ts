import type { TaskState } from "@/shared/contracts/activity";
import type { ModelRoute, ProviderSelection, SendMessage } from "@/shared/contracts/chat";
import type { ChannelPacket } from "@/shared/contracts/channel-rtc";
import { ApiError } from "../api";

export type ChatSubmission = {
  clientId: string; options?: SendMessage["options"]; providerSelection?: ProviderSelection;
  botIds: string[]; modelRoutes?: ModelRoute[]; mentions?: string[];
  editMessageId?: string;
  startBotId?: string; selectedMentions?: boolean;
};

export async function sendMessage(threadId: string, text: string, submission: ChatSubmission) {
  const { clientId, mentions, ...forwardedProps } = submission;
  const prefix = mentions?.join(" ");
  const body = JSON.stringify({ threadId, runId: clientId, state: {}, tools: [], context: [], forwardedProps,
    messages: [{ id: clientId, role: "user", content: prefix ? `${prefix} ${text}` : text }],
  });
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch("/api/ag-ui", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body, cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return await response.json() as {
        tasks: { id: string; state: TaskState }[]; packet?: ChannelPacket; replyThreadId?: string;
      };
      if (response.status < 500) {
        const result = await response.json().catch(() => null);
        throw new ApiError(response.status, result?.error ?? "消息发送失败。");
      }
    } catch (error) { if (error instanceof ApiError) throw error; }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 400));
  }
  throw new Error("连接中断，打开会话确认消息状态。");
}
