import { z } from "zod";

export const newChannel = z.object({
  name: z.string().trim().min(1).max(80), description: z.string().trim().max(400).default(""),
});
export const channelAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), email: z.email().max(250) }),
  z.object({ action: z.literal("remove-member"), userId: z.string().min(1).max(100) }),
  z.object({ action: z.literal("leave") }),
  z.object({ action: z.literal("bind"), botId: z.uuid() }),
  z.object({ action: z.literal("unbind"), botId: z.uuid() }),
]);
export const inviteAction = z.object({ id: z.uuid(), accept: z.boolean() });
