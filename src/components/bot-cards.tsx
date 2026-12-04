"use client";

import { useState, type ReactNode } from "react";
import { BookOpenIcon, BotIcon, CompassIcon, LeafIcon, RocketIcon, SparklesIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { avatarIcon, avatarImage } from "@/shared/contracts/bot-avatar";

export type BotCardData = { id: string; name: string; description?: string; avatarUrl?: string | null };
export const botAvatarSymbols = { bot: BotIcon, sparkles: SparklesIcon, compass: CompassIcon, book: BookOpenIcon, leaf: LeafIcon, rocket: RocketIcon };

export function BotAvatar({ name, url, preview, compact = false }: { name: string; url?: string | null; preview?: string; compact?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const src = preview ?? avatarImage(url);
  const Icon = botAvatarSymbols[avatarIcon(url) ?? "bot"];
  return <span className={`bot-avatar grid shrink-0 place-items-center overflow-hidden rounded-lg ${compact ? "size-8" : "size-11"}`} aria-hidden="true">
    {src && failedUrl !== src ? (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img src={src} alt="" referrerPolicy="no-referrer" title={name} className="size-full object-cover" loading="lazy" onError={() => setFailedUrl(src)} />
    ) : <Icon className={compact ? "size-4" : "size-6"} />}
  </span>;
}

export function BotGrid<T extends BotCardData>({ bots, action, menu, detail, label }: {
  bots: readonly T[]; action: (bot: T) => ReactNode; menu?: (bot: T) => ReactNode; detail?: (bot: T) => ReactNode; label: string;
}) {
  return <div aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3">
    {bots.map(bot => <Card key={bot.id} className="grid content-start gap-3 p-4 shadow-none" role="article" aria-label={bot.name}>
      <div className="flex min-w-0 items-start gap-3">
        <BotAvatar name={bot.name} url={bot.avatarUrl} />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-base font-semibold leading-snug wrap-anywhere" title={bot.name}>{bot.name}</h3>
          {detail?.(bot)}
        </div>
        {menu?.(bot)}
      </div>
      {bot.description && <p className="line-clamp-3 min-h-10 text-sm leading-relaxed text-muted-foreground wrap-anywhere" title={bot.description}>
        {bot.description}
      </p>}
      <div className="flex flex-wrap gap-2 self-end">{action(bot)}</div>
    </Card>)}
  </div>;
}
