import { actor } from "@/server/dal";
import { handle, json } from "@/server/web";
import { botSettings, systemBots } from "@/server/services/bots";
import { channelList, invitations } from "@/server/services/channels";
import { threadList } from "@/server/services/threads";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    if (new URL(request.url).searchParams.get("navigation") === "1") {
      const [threads, channels, invites] = await Promise.all([threadList(who, undefined, undefined, false), channelList(who), invitations(who)]);
      return json({ threads, channels, invites });
    }
    const [own, settings, system, channels, invites] = await Promise.all([
      threadList(who), botSettings(who), systemBots(), channelList(who), invitations(who),
    ]);
    return json({ actor: who, threads: own, ...settings, system, channels, invites });
  });
}
