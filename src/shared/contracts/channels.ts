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
  newChannel.extend({ action: z.literal("settings") }),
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

export function findBotMentions<T extends { id: string; name: string }>(text: string, bots: readonly T[], preferred: readonly string[] = []) {
  const ordered = [...bots].sort((a, b) => b.name.length - a.name.length || a.id.localeCompare(b.id));
  const result = new Map<string, T>();
  for (let index = text.indexOf("@"); index >= 0; index = text.indexOf("@", index + 1)) {
    const before = text[index - 1];
    if (before && /[\w@.+-]/.test(before)) continue;
    const match = ordered.find(({ name }) => {
      const end = index + 1 + name.length;
      const after = text[end];
      return text.startsWith(name, index + 1)
        && (!after || /[\s.,，。:：！!？?、;；)）]/u.test(after))
        && !(after === "." && /[\w-]/.test(text[end + 1] ?? ""));
    });
    if (!match) continue;
    const named = ordered.filter(bot => bot.name === match.name && preferred.includes(bot.id));
    for (const bot of named.length ? named : [match]) result.set(bot.id, bot);
    index += match.name.length;
  }
  return [...result.values()];
}

export type ReplyThread = { id: string; replies: number };
