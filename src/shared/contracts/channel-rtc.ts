import { z } from "zod";
import { messageQuote } from "./chat";

const uuid = z.uuid();
const offer = z.object({ type: z.enum(["offer", "answer"]), sdp: z.string().min(1).max(24_000) });
const ice = z.object({
  type: z.literal("ice"), candidate: z.object({
    candidate: z.string().max(2048), sdpMid: z.string().max(64).nullable().optional(),
    sdpMLineIndex: z.number().int().nonnegative().nullable().optional(), usernameFragment: z.string().max(128).nullable().optional(),
  }),
});
export const rtcSignal = z.discriminatedUnion("type", [offer, ice]);
export const rtcAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("join"), peerId: uuid, threadId: uuid }),
  z.object({ action: z.literal("leave"), peerId: uuid }),
  z.object({ action: z.literal("signal"), peerId: uuid, to: uuid, negotiationId: uuid, signal: rtcSignal }),
]);
export type RtcSignal = z.infer<typeof rtcSignal>;
export type ChannelPresence = {
  peers: { id: string; actorId: string }[]; online: string[];
  signals: { seq: number; from: string; negotiationId: string; signal: RtcSignal }[]; cursor: number;
};

export const channelMessage = z.object({
  channelId: uuid, threadId: uuid, id: uuid, seq: z.number().int().positive(),
  role: z.literal("user"), authorName: z.string().max(256), authorId: z.string().min(1).max(256),
  body: z.string().min(1).max(16000), createdAt: z.iso.datetime(),
  parentId: uuid.nullable(),
  quote: messageQuote.optional(),
  reply: z.object({ id: uuid, replies: z.number().int().nonnegative() }).optional(),
  attachments: z.array(z.object({ id: uuid, name: z.string(), type: z.string(), width: z.number(), height: z.number() })).max(8),
});
export type ChannelMessage = z.infer<typeof channelMessage>;
export const channelPacket = z.object({
  data: z.string().max(48_000),
  signature: z.string().regex(/^[a-zA-Z0-9_-]{86}$/),
});
export type ChannelPacket = z.infer<typeof channelPacket>;
