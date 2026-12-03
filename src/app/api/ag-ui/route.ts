import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import { actor, HttpError } from "@/server/dal";
import { submit, taskStream } from "@/server/services/chat";
import { handle, json, sameOrigin } from "@/server/web";
import { sendMessageInput } from "@/shared/contracts/chat";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const input = RunAgentInputSchema.parse(await request.json());
    const message = input.messages.at(-1);
    if (message?.role !== "user" || typeof message.content !== "string") throw new HttpError(400, "请输入消息。");
    const data = await submit(who, sendMessageInput.parse({
      threadId: input.threadId, clientId: message.id, text: message.content, options: input.forwardedProps?.options,
      botIds: input.forwardedProps?.botIds, providerSelection: input.forwardedProps?.providerSelection,
      modelRoutes: input.forwardedProps?.modelRoutes,
    }));
    const { tasks } = data;
    if (request.headers.get("accept") === "application/json" || tasks.length === 0) return json(data, 202);
    return taskStream(tasks[0], who.id, 0, true, request.signal);
  });
}
