import { z } from "zod";

export const uuid = z.uuid();
export const sendMessageInput = z.object({
  threadId: uuid, clientId: z.string().min(1).max(100), text: z.string().trim().min(1).max(16000),
});
export type SendMessage = z.infer<typeof sendMessageInput>;
