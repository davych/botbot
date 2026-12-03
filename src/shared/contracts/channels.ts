import { z } from "zod";

const title = z.string().trim().min(1).max(80);
export const createThreadInput = z.union([
  z.object({ channelId: z.uuid(), name: title.optional() }).strict(),
  z.object({ botId: z.uuid(), name: title.optional() }).strict(),
]);
export const threadAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), name: title }),
  z.object({ action: z.enum(["archive", "restore", "delete"]) }),
]);

export const newChannel = z.object({
  name: title, description: z.string().trim().max(400).default(""),
});
export const channelAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), email: z.email().max(250) }),
  z.object({ action: z.literal("remove-member"), userId: z.string().min(1).max(100) }),
  z.object({ action: z.literal("leave") }),
  z.object({ action: z.literal("delete") }),
  z.object({ action: z.literal("bind"), botId: z.uuid() }),
  z.object({ action: z.literal("unbind"), botId: z.uuid() }),
]);
export const inviteAction = z.object({ id: z.uuid(), accept: z.boolean() });

export type ThreadListRow = {
  id: string; name: string; botId: string | null; botName: string | null; channelId: string | null;
  archived: boolean; canManage: boolean; latest: string | null; lastAt: string;
};
