import { createHash, createHmac, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { channelMessage, type ChannelMessage, type ChannelPresence, type rtcAction } from "@/shared/contracts/channel-rtc";
import { isPublicRequest } from "../auth";
import { HttpError, requireChannel, requireThread, type Actor } from "../dal";
import { db, type Transaction } from "../db";
import { channelMembers, channelPeers, channelSignals, session, threads, user } from "../db/schema";

const lease = 15_000;
const iceSchema = z.array(z.object({
  urls: z.union([z.string(), z.array(z.string()).min(1).max(8)]).refine(
    value => [value].flat().every(url => /^(stuns?|turns?):[^/\s]{1,512}$/.test(url))),
  username: z.string().optional(), credential: z.string().optional(),
})).max(8);

async function iceConfiguration(sessionId: string, headers: Headers) {
  const iceServers = iceSchema.parse(JSON.parse(process.env.BOTBOT_RTC_ICE_SERVERS ?? "[]"));
  if (isPublicRequest(headers)) return { iceServers };
  const lan = process.env.BOTBOT_CODEX_LAN_IP;
  const loopback = process.env.BOTBOT_RTC_TURN_LOOPBACK_URL;
  // The LAN proxy replaces all incoming forwarded headers with its socket
  // address. Use the co-hosted TCP listener only for requests from this host.
  const onLanHost = lan && headers.get("x-forwarded-for") === lan && headers.get("x-forwarded-host")?.split(":")[0] === lan;
  const url = onLanHost && loopback ? loopback : process.env.BOTBOT_RTC_TURN_URL;
  const secretFile = process.env.BOTBOT_RTC_TURN_SECRET_FILE;
  if (!url && !secretFile) return { iceServers };
  if (!url || !/^turns?:/.test(url) || !secretFile) {
    throw new Error("Invalid LAN TURN configuration.");
  }
  const secret = (await readFile(secretFile, "utf8")).trim();
  if (secret.length < 32) throw new Error("Invalid LAN TURN secret.");
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const identity = createHash("sha256").update(sessionId).digest("hex").slice(0, 24);
  const username = `${expiry}:${identity}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  const [relay] = iceSchema.parse([{ urls: url, username, credential }]);
  return { iceServers: [...iceServers, relay], iceExpiresAt: expiry * 1000 };
}

let keys: { privateKey: ReturnType<typeof createPrivateKey>; publicKey: string } | undefined;
function packetKeys() {
  if (keys) return keys;
  const secret = process.env.BOTBOT_ENCRYPTION_KEY;
  if (!secret) throw new Error("BOTBOT_ENCRYPTION_KEY is required for channel messages");
  const seed = createHash("sha256").update("botbot:channel-message:v1\0").update(secret).digest();
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8",
  });
  keys = { privateKey, publicKey: createPublicKey(privateKey).export({ type: "spki", format: "der" }).subarray(-32).toString("base64url") };
  return keys;
}

export function signChannelMessage(input: ChannelMessage) {
  const valid = channelMessage.safeParse(input);
  if (!valid.success) return undefined;
  const data = JSON.stringify(valid.data);
  if (Buffer.byteLength(data) > 48_000) return undefined;
  return { data, signature: sign(null, Buffer.from(data), packetKeys().privateKey).toString("base64url") };
}

export function presenceIds(channelId: string, database: typeof db | Transaction = db) {
  return database.selectDistinct({ actorId: channelPeers.actorId }).from(channelPeers)
    .innerJoin(session, and(eq(session.id, channelPeers.sessionId), gt(session.expiresAt, sql`now()`)))
    .innerJoin(channelMembers, and(eq(channelMembers.channelId, channelId), eq(channelMembers.userId, channelPeers.actorId)))
    .innerJoin(user, and(eq(user.id, channelPeers.actorId), eq(user.enabled, true)))
    .innerJoin(threads, and(eq(threads.id, channelPeers.threadId), isNull(threads.deletedAt)))
    .where(and(eq(channelPeers.channelId, channelId), gt(channelPeers.expiresAt, sql`now()`)));
}

async function livePeers(tx: Transaction, channelId: string, threadId: string) {
  return tx.select({ id: channelPeers.id, actorId: channelPeers.actorId }).from(channelPeers)
    .innerJoin(session, and(eq(session.id, channelPeers.sessionId), gt(session.expiresAt, sql`now()`)))
    .innerJoin(channelMembers, and(eq(channelMembers.channelId, channelId), eq(channelMembers.userId, channelPeers.actorId)))
    .innerJoin(user, and(eq(user.id, channelPeers.actorId), eq(user.enabled, true)))
    .where(and(eq(channelPeers.channelId, channelId), eq(channelPeers.threadId, threadId), gt(channelPeers.expiresAt, sql`now()`)))
    .orderBy(asc(channelPeers.id));
}

async function ownPeer(tx: Transaction, who: Actor, sessionId: string, channelId: string, id: string) {
  const peer = await tx.query.channelPeers.findFirst({ where: and(eq(channelPeers.id, id), eq(channelPeers.sessionId, sessionId),
    eq(channelPeers.actorId, who.id), eq(channelPeers.channelId, channelId), gt(channelPeers.expiresAt, sql`now()`)) });
  if (!peer) throw new HttpError(410, "实时连接已过期，请重新加入。");
  const thread = await requireThread(who.id, peer.threadId, tx);
  if (thread.channelId !== channelId) throw new HttpError(404, "找不到频道线程。");
  return peer;
}

export async function channelPresence(who: Actor, sessionId: string, channelId: string, peerId: string, after: number): Promise<ChannelPresence> {
  return db.transaction(async tx => {
    const peer = await ownPeer(tx, who, sessionId, channelId, peerId);
    await tx.update(channelPeers).set({ expiresAt: new Date(Date.now() + lease) }).where(eq(channelPeers.id, peerId));
    if (after) await tx.delete(channelSignals).where(and(eq(channelSignals.to, peerId), lte(channelSignals.seq, after)));
    const [peers, online] = await Promise.all([livePeers(tx, channelId, peer.threadId), presenceIds(channelId, tx)]);
    const ids = peers.filter(row => row.id !== peerId).map(row => row.id);
    const signals = ids.length ? await tx.select({
      seq: channelSignals.seq, from: channelSignals.from, negotiationId: channelSignals.negotiationId, signal: channelSignals.signal,
    }).from(channelSignals).where(and(eq(channelSignals.to, peerId), inArray(channelSignals.from, ids), gt(channelSignals.seq, after)))
      .orderBy(asc(channelSignals.seq)).limit(100) : [];
    return { peers: peers.filter(row => row.id !== peerId), online: online.map(row => row.actorId),
      signals, cursor: signals.at(-1)?.seq ?? after };
  });
}

export async function updateChannelPeer(who: Actor, sessionId: string, channelId: string, input: z.infer<typeof rtcAction>, headers: Headers) {
  const { peerId } = input;
  return db.transaction(async tx => {
    if (input.action === "leave") {
      await tx.delete(channelPeers).where(and(eq(channelPeers.id, peerId), eq(channelPeers.actorId, who.id),
        eq(channelPeers.sessionId, sessionId), eq(channelPeers.channelId, channelId)));
      return { ok: true };
    }
    await requireChannel(who.id, channelId, tx);
    if (input.action === "join") {
      const thread = await requireThread(who.id, input.threadId, tx);
      if (thread.channelId !== channelId) throw new HttpError(404, "找不到频道线程。");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"botbot-rtc:" + channelId}, 0))`);
      await tx.delete(channelPeers).where(and(eq(channelPeers.channelId, channelId), lte(channelPeers.expiresAt, sql`now()`)));
      const peers = await livePeers(tx, channelId, thread.id);
      if (peers.length >= 32 && !peers.some(row => row.id === peerId)) throw new HttpError(429, "此线程的实时连接已满。");
      const expiresAt = new Date(Date.now() + lease);
      const [created] = await tx.insert(channelPeers).values({ id: peerId, actorId: who.id, sessionId, channelId, threadId: thread.id, expiresAt })
        .onConflictDoUpdate({ target: channelPeers.id, set: { expiresAt }, setWhere: and(eq(channelPeers.actorId, who.id),
          eq(channelPeers.sessionId, sessionId), eq(channelPeers.channelId, channelId), eq(channelPeers.threadId, thread.id)) }).returning();
      if (!created) throw new HttpError(409, "实时连接标识已被使用。");
      return { ...await iceConfiguration(sessionId, headers), verificationKey: packetKeys().publicKey };
    }
    const peer = await ownPeer(tx, who, sessionId, channelId, peerId);
    const target = (await livePeers(tx, channelId, peer.threadId)).find(row => row.id === input.to && row.id !== peerId);
    if (!target) throw new HttpError(410, "对方的实时连接已关闭。");
    // A recipient advances a cursor over these IDs. Serialize inserts to that
    // recipient so a later sequence cannot commit ahead of an earlier one.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"botbot-rtc-signal:" + target.id}, 0))`);
    const [capacity] = await tx.select({ seq: channelSignals.seq }).from(channelSignals)
      .where(eq(channelSignals.from, peerId)).limit(1).offset(511);
    if (capacity) throw new HttpError(429, "信令请求过多，请稍后重试。");
    await tx.insert(channelSignals).values({ from: peerId, to: target.id, negotiationId: input.negotiationId, signal: input.signal });
    return { ok: true };
  });
}
