"use client";

import { Avatar } from "radix-ui";
import { avatarIcon, avatarImage } from "@/shared/contracts/bot-avatar";
import { botAvatarSymbols } from "../bot-cards";

export type ChatIdentity = { id: string; name: string; avatarUrl?: string | null };

export function MessageAvatar({ name, id, avatarUrl, bot, small }: {
  name: string; id?: string | null; avatarUrl?: string | null; bot?: boolean; small?: boolean;
}) {
  const label = name.trim();
  const words = label.split(/\s+/u);
  const initials = (words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]).join("")
    : Array.from(label).slice(0, 2).join("")).toUpperCase();
  let hash = 0;
  for (const character of id || label) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) >>> 0;
  const image = bot ? avatarImage(avatarUrl) : avatarUrl && /^https?:\/\//i.test(avatarUrl) ? avatarUrl : undefined;
  const Icon = botAvatarSymbols[avatarIcon(avatarUrl) ?? "bot"];
  return <Avatar.Root className="message-avatar" data-message-avatar={bot ? "bot" : "member"}
    data-tone={hash % 5} data-small={small || undefined} aria-hidden="true" title={name}>
    {image && <Avatar.Image src={image} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />}
    <Avatar.Fallback>{bot ? <Icon /> : initials || "?"}</Avatar.Fallback>
  </Avatar.Root>;
}
