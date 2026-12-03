"use client";

import { ed25519 } from "@noble/curves/ed25519.js";
import { useEffect, useRef, useState } from "react";
import { channelMessage, channelPacket, type ChannelMessage, type ChannelPacket, type ChannelPresence, type RtcSignal } from "@/shared/contracts/channel-rtc";
import { ApiError, request } from "../api";

type Peer = {
  connection: RTCPeerConnection;
  negotiationId: string;
  started: number;
  local: Extract<RtcSignal, { type: "ice" }>["candidate"][];
  remote: RTCIceCandidateInit[];
  descriptionSent: boolean;
  channel?: RTCDataChannel;
  lostAt?: number;
};
type RtcState = { online: string[]; open: number; sent: number; received: number; status: "joining" | "available" | "fallback" };
const idle: RtcState = { online: [], open: 0, sent: 0, received: 0, status: "joining" };

function uuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function decode64(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), byte => byte.charCodeAt(0));
}

function startRtc(channelId: string, threadId: string, onStatus: (state: RtcState) => void,
  onMessage: (message: ChannelMessage) => void, onReconnect: () => void, onLostAccess: () => void) {
  const base = "/api/channels/" + channelId + "/rtc";
  const controller = new AbortController();
  const pending = new Map<string, Peer>();
  const earlyIce = new Map<string, { negotiationId: string; candidates: RTCIceCandidateInit[] }>();
  const retired = new Map<string, Set<string>>();
  const seen = new Set<string>();
  const encoder = new TextEncoder();
  let directory = new Map<string, string>();
  let state = idle;
  let peerId = uuid();
  let config: RTCConfiguration = {};
  let iceExpiresAt = 0;
  let verificationKey: Uint8Array | undefined;
  let cursor = 0;
  let joined = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let paused = false;
  const supportsRtc = typeof RTCPeerConnection !== "undefined";

  function emit(update: Partial<RtcState>) {
    if (!controller.signal.aborted) {
      state = { ...state, ...update, open: [...pending.values()].filter(peer => peer.channel?.readyState === "open").length };
      onStatus(state);
    }
  }
  const sendRequest = <T,>(body: object) => request<T>(base, {
    method: "POST", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, peerId }),
  });
  function drop(id: string) {
    const peer = pending.get(id);
    if (!peer) return;
    pending.delete(id);
    const generations = retired.get(id) ?? new Set<string>();
    generations.add(peer.negotiationId);
    if (generations.size > 8) generations.delete(generations.values().next().value!);
    retired.set(id, generations);
    peer.channel?.close();
    peer.connection.close();
  }
  function clearPeers() {
    for (const id of pending.keys()) drop(id);
    earlyIce.clear();
    retired.clear();
    directory.clear();
  }
  async function transmit(to: string, peer: Peer, signal: RtcSignal) {
    if (pending.get(to) === peer && !controller.signal.aborted) {
      await sendRequest({ action: "signal", to, negotiationId: peer.negotiationId, signal });
    }
  }
  function attachDataChannel(id: string, peer: Peer, channel: RTCDataChannel) {
    if (channel.label !== "botbot-channel-v1" || peer.channel) { channel.close(); return; }
    peer.channel = channel;
    const update = () => emit({});
    channel.onopen = update;
    channel.onclose = () => { if (pending.get(id) === peer) { drop(id); update(); } };
    channel.onerror = channel.onclose;
    channel.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 62_000 || !verificationKey || pending.get(id) !== peer) return;
      try {
        const packet = channelPacket.parse(JSON.parse(data));
        if (!ed25519.verify(decode64(packet.signature), encoder.encode(packet.data), verificationKey)) return;
        const message = channelMessage.parse(JSON.parse(packet.data));
        if (message.threadId !== threadId || message.channelId !== channelId || message.authorId !== directory.get(id) || seen.has(message.id)) return;
        seen.add(message.id);
        if (seen.size > 1024) seen.delete(seen.values().next().value!);
        onMessage(message);
        emit({ received: state.received + 1 });
      } catch { /* Invalid or obsolete peer packets are ignored. */ }
    };
  }
  function newPeer(id: string, negotiationId: string) {
    drop(id);
    const connection = new RTCPeerConnection(config);
    const queued = earlyIce.get(id);
    earlyIce.delete(id);
    const peer: Peer = { connection, negotiationId, started: Date.now(), local: [],
      remote: queued?.negotiationId === negotiationId ? queued.candidates : [], descriptionSent: false };
    pending.set(id, peer);
    connection.onicecandidate = event => {
      if (!event.candidate || pending.get(id) !== peer) return;
      const candidate = { ...event.candidate.toJSON(), candidate: event.candidate.candidate };
      if (peer.descriptionSent) void transmit(id, peer, { type: "ice", candidate }).catch(() => {});
      else peer.local.push(candidate);
    };
    connection.onconnectionstatechange = () => {
      if (pending.get(id) !== peer) return;
      const current = connection.connectionState;
      if (current === "failed" || current === "closed") drop(id);
      else peer.lostAt = current === "disconnected" ? Date.now() : undefined;
      emit({});
    };
    connection.ondatachannel = event => attachDataChannel(id, peer, event.channel);
    return peer;
  }
  async function describe(id: string, peer: Peer, type: "offer" | "answer") {
    const { connection } = peer;
    await connection.setLocalDescription(type === "offer" ? await connection.createOffer() : await connection.createAnswer());
    if (!connection.localDescription?.sdp) throw new Error("No local description");
    await transmit(id, peer, { type, sdp: connection.localDescription.sdp });
    peer.descriptionSent = true;
    for (const candidate of peer.local.splice(0)) await transmit(id, peer, { type: "ice", candidate });
  }
  async function receive({ from, negotiationId, signal }: ChannelPresence["signals"][number]) {
    if (retired.get(from)?.has(negotiationId)) return;
    let peer = pending.get(from);
    if (signal.type === "ice") {
      if (peer?.negotiationId === negotiationId) {
        if (peer.connection.remoteDescription) await peer.connection.addIceCandidate(signal.candidate);
        else if (peer.remote.length < 64) peer.remote.push(signal.candidate);
      } else if (from < peerId) {
        const cached = earlyIce.get(from);
        const candidates = cached?.negotiationId === negotiationId ? cached.candidates : [];
        if (candidates.length < 64) candidates.push(signal.candidate);
        earlyIce.set(from, { negotiationId, candidates });
      }
      return;
    }
    if (signal.type === "offer") {
      if (from > peerId || peer?.negotiationId === negotiationId) return;
      peer = newPeer(from, negotiationId);
    }
    if (!peer || peer.negotiationId !== negotiationId) return;
    if (signal.type === "answer" && peer.connection.signalingState !== "have-local-offer") return;
    await peer.connection.setRemoteDescription(signal);
    for (const candidate of peer.remote.splice(0)) await peer.connection.addIceCandidate(candidate).catch(() => {});
    if (signal.type === "offer") await describe(from, peer, "answer");
  }
  async function tick() {
    if (controller.signal.aborted || paused) return;
    try {
      if (!joined || (iceExpiresAt && Date.now() >= iceExpiresAt - 60_000)) {
        const data = await sendRequest<{ iceServers: RTCIceServer[]; verificationKey: string; iceExpiresAt?: number }>({ action: "join", threadId });
        const connecting = !joined;
        joined = true;
        config = { iceServers: data.iceServers };
        iceExpiresAt = data.iceExpiresAt ?? 0;
        verificationKey = decode64(data.verificationKey);
        if (connecting) onReconnect();
        else for (const peer of pending.values()) {
          try { peer.connection.setConfiguration(config); } catch { /* A new peer still uses the refreshed credentials. */ }
        }
      }
      const update = await request<ChannelPresence>(`${base}?peer=${peerId}&after=${cursor}`,
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]) });
      if (controller.signal.aborted || paused) return;
      if (attempts) onReconnect();
      attempts = 0;
      cursor = update.cursor;
      directory = new Map(update.peers.map(peer => [peer.id, peer.actorId]));
      for (const [id, peer] of pending) {
        if (!directory.has(id) || (peer.lostAt && Date.now() - peer.lostAt > 2500)
          || (peer.channel?.readyState !== "open" && Date.now() - peer.started > 15_000)) drop(id);
      }
      for (const id of earlyIce.keys()) if (!directory.has(id)) earlyIce.delete(id);
      for (const id of retired.keys()) if (!directory.has(id)) retired.delete(id);
      emit({ online: update.online, status: supportsRtc ? "available" : "fallback" });
      if (supportsRtc) {
        for (const frame of update.signals) if (directory.has(frame.from)) await receive(frame).catch(() => {});
        for (const id of directory.keys()) if (peerId < id && !pending.has(id)) {
          const peer = newPeer(id, uuid());
          attachDataChannel(id, peer, peer.connection.createDataChannel("botbot-channel-v1"));
          await describe(id, peer, "offer").catch(() => { if (pending.get(id) === peer) drop(id); });
        }
      }
    } catch (error) {
      if (controller.signal.aborted || paused) return;
      if (error instanceof ApiError && [401, 404].includes(error.status)) {
        clearPeers();
        emit({ online: [], status: "fallback" });
        onLostAccess();
        return;
      }
      if (error instanceof ApiError && error.status === 410) {
        joined = false;
        cursor = 0;
        peerId = uuid();
      }
      attempts++;
      clearPeers();
      emit({ online: [], status: "fallback" });
      if (attempts === 1) onReconnect();
    }
    if (!controller.signal.aborted && !paused) timer = setTimeout(() => void tick(), attempts ? Math.min(attempts * 650, 3000) : 650);
  }
  function leave() {
    clearTimeout(timer);
    clearPeers();
    if (joined) {
      joined = false;
      const body = new Blob([JSON.stringify({ action: "leave", peerId })], { type: "application/json" });
      if (!navigator.sendBeacon(base, body)) {
        void fetch(base, { method: "POST", body, keepalive: true }).catch(() => {});
      }
    }
  }
  const pageHide = () => { paused = true; leave(); };
  const pageShow = (event: PageTransitionEvent) => { if (event.persisted) { paused = false; cursor = 0; void tick(); } };
  window.addEventListener("pagehide", pageHide);
  window.addEventListener("pageshow", pageShow);
  void tick();
  return {
    send(packet: ChannelPacket) {
      if (controller.signal.aborted) return;
      const encoded = JSON.stringify(packet);
      const size = encoder.encode(encoded).byteLength;
      let sent = 0;
      for (const { channel, connection } of pending.values()) {
        if (channel?.readyState !== "open" || channel.bufferedAmount > 128_000 || size > (connection.sctp?.maxMessageSize || 64_000)) continue;
        try { channel.send(encoded); sent++; } catch { /* The server event allows history recovery. */ }
      }
      if (sent) emit({ sent: state.sent + sent });
    },
    close() {
      controller.abort();
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", pageShow);
      leave();
    },
  };
}

export function useChannelRtc(channelId: string | undefined, threadId: string | undefined, callbacks: {
  onMessage: (message: ChannelMessage) => void; onReconnect: () => void; onLostAccess: () => void;
}) {
  const [current, setCurrent] = useState<{ threadId: string; state: RtcState }>();
  const instance = useRef<ReturnType<typeof startRtc> | null>(null);
  const latest = useRef(callbacks);
  useEffect(() => { latest.current = callbacks; }, [callbacks]);
  useEffect(() => {
    if (!channelId || !threadId) return;
    const connection = startRtc(channelId, threadId, state => setCurrent({ threadId, state }),
      message => latest.current.onMessage(message), () => latest.current.onReconnect(), () => latest.current.onLostAccess());
    instance.current = connection;
    return () => { instance.current = null; connection.close(); };
  }, [channelId, threadId]);
  return {
    state: current?.threadId === threadId ? current?.state ?? idle : idle,
    send: (packet: ChannelPacket) => instance.current?.send(packet),
  };
}
