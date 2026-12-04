export const botAvatarIcons = ["bot", "sparkles", "compass", "book", "leaf", "rocket"] as const;
export type BotAvatarIcon = typeof botAvatarIcons[number];
export const avatarUploadLimit = 1024 * 1024;

export function avatarIcon(value?: string | null) {
  return botAvatarIcons.find(icon => value === "bot-icon:" + icon);
}

export function avatarImage(value?: string | null) {
  return value && (/^https?:\/\//i.test(value) || /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(value)) ? value : undefined;
}
