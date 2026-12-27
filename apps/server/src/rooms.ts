import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";
import type {
  ClientMessage,
  PlaybackState,
  RoomMember,
  ServerMessage,
} from "@smotrim/shared";
import { pool } from "./db.js";
import { generateToken, generateSalt, hashPassword, safeEqual, generateRoomId } from "./crypto.js";
import { parseVideoUrl, emptyPlayback } from "./source.js";
import type { Platform } from "./source.js";
import { deleteVideoFile } from "./storage.js";

const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
// Join tokens live 24 hours. Rooms are ephemeral (30-min inactivity sweep,
// tokens are deleted along with the room), so a long TTL is safe and lets
// participants reload the page without losing access.
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

interface Room {
  id: string;
  passwordSalt: string | null;
  passwordHash: string | null;
  playback: PlaybackState;
  /** Stored file id when the room plays a host-uploaded video. */
  videoId?: string;
  members: Map<string, { nickname: string; socket: WebSocket }>;
  lastActivity: number;
  createdAt: number;
}

interface JoinToken {
  roomId: string;
  nickname: string;
  expiresAt: number;
}

const rooms = new Map<string, Room>();
const tokens = new Map<string, JoinToken>();

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function persistRoom(room: Room): Promise<void> {
  await pool.query(
    `INSERT INTO rooms (id, password_hash, source_url, platform, video_id, playing, position, updated_at, last_activity, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (id) DO UPDATE SET
       password_hash = EXCLUDED.password_hash,
       source_url = EXCLUDED.source_url,
       platform = EXCLUDED.platform,
       video_id = EXCLUDED.video_id,
       playing = EXCLUDED.playing,
       position = EXCLUDED.position,
       updated_at = EXCLUDED.updated_at,
       last_activity = EXCLUDED.last_activity,
       created_at = EXCLUDED.created_at`,
    [
      room.id,
      room.passwordHash,
      room.playback.url,
      room.playback.platform,
       room.videoId ?? null,
      room.playback.playing,
      room.playback.position,
      room.playback.updatedAt,
      room.lastActivity,
      room.createdAt,
    ],
  );
}

/** Load a room from the DB into memory (lazy). Returns null if not found. */
async function loadRoom(roomId: string): Promise<Room | null> {
  const existing = rooms.get(roomId);
  if (existing) return existing;

  const { rows } = await pool.query("SELECT * FROM rooms WHERE id = $1", [roomId]);
  if (rows.length === 0) return null;
  const row = rows[0];

  const room: Room = {
    id: row.id,
    passwordSalt: null, // salt is embedded in the hash for simplicity
    passwordHash: row.password_hash,
    playback: {
      url: row.source_url,
      platform: row.platform as Platform,
      playing: row.playing,
      position: row.position,
      updatedAt: Number(row.updated_at),
    },
    videoId: row.video_id ?? undefined,
    members: new Map(),
    lastActivity: Number(row.last_activity),
    createdAt: Number(row.created_at),
  };
  rooms.set(roomId, room);
  return room;
}

async function deleteRoom(roomId: string): Promise<void> {
  const room = rooms.get(roomId);
  if (room?.videoId) {
    deleteVideoFile(room.videoId).catch(() => {});
  }
  rooms.delete(roomId);
  await pool.query("DELETE FROM rooms WHERE id = $1", [roomId]);
  for (const [token, t] of tokens) {
    if (t.roomId === roomId) tokens.delete(token);
  }
}

// ---------------------------------------------------------------------------
// Room creation / joining
// ---------------------------------------------------------------------------

export async function createRoom(
  password?: string,
  nickname?: string,
): Promise<{
  roomId: string;
  hasPassword: boolean;
  token: string;
}> {
  const roomId = await uniqueRoomId();
  const now = Date.now();
  const room: Room = {
    id: roomId,
    passwordSalt: null,
    passwordHash: password ? hashPassword(password, roomId) : null,
    playback: emptyPlayback(),
    members: new Map(),
    lastActivity: now,
    createdAt: now,
  };
  rooms.set(roomId, room);
  await persistRoom(room);

  const token = issueToken(roomId, nickname?.trim() || "Хост");
  return { roomId, hasPassword: Boolean(password), token };
}

export async function joinRoom(
  roomId: string,
  password: string | undefined,
  nickname?: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  const room = await loadRoom(roomId);
  if (!room) return { ok: false, error: "Комната не найдена" };

  if (room.passwordHash) {
    if (!password) return { ok: false, error: "Требуется пароль" };
    if (!safeEqual(hashPassword(password, room.id), room.passwordHash)) {
      return { ok: false, error: "Неверный пароль" };
    }
  }

  const token = issueToken(roomId, nickname || "Гость");
  return { ok: true, token };
}

function issueToken(roomId: string, nickname: string): string {
  const token = generateToken();
  tokens.set(token, {
    roomId,
    nickname,
    expiresAt: Date.now() + TOKEN_TTL_MS,
  });
  return token;
}

export function consumeToken(token: string): { roomId: string; nickname: string } | null {
  const t = tokens.get(token);
  if (!t) return null;
  if (t.expiresAt < Date.now()) {
    tokens.delete(token);
    return null;
  }
  // Tokens are reusable within their TTL so that a page reload or a
  // StrictMode double-mount doesn't invalidate the join. They still expire
  // after TOKEN_TTL_MS, which bounds the window for abuse.
  return { roomId: t.roomId, nickname: t.nickname };
}

async function uniqueRoomId(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const id = generateRoomId();
    const { rows } = await pool.query("SELECT 1 FROM rooms WHERE id = $1", [id]);
    if (rows.length === 0 && !rooms.has(id)) return id;
  }
  throw new Error("Could not generate a unique room id");
}

// ---------------------------------------------------------------------------
// WebSocket handling
// ---------------------------------------------------------------------------

export function attachWsServer(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (socket, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const roomId = url.searchParams.get("roomId") ?? "";
    const token = url.searchParams.get("token") ?? "";

    const cred = consumeToken(token);
    if (!cred || cred.roomId !== roomId) {
      socket.send(JSON.stringify({ type: "error", code: "auth", message: "Нет доступа к комнате" }));
      socket.close();
      return;
    }

    loadRoom(roomId).then((room) => {
      if (!room) {
        socket.send(JSON.stringify({ type: "error", code: "no_room", message: "Комната не найдена" }));
        socket.close();
        return;
      }
      setupSocket(room, socket, cred.nickname);
    });
  });

  // Sweeper: remove inactive rooms.
  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.members.size === 0 && now - room.lastActivity > INACTIVITY_MS) {
        deleteRoom(room.id).catch(() => {});
      }
    }
    // Clean expired tokens.
    for (const [token, t] of tokens) {
      if (t.expiresAt < now) tokens.delete(token);
    }
  }, SWEEP_INTERVAL_MS);

  return wss;
}

function setupSocket(room: Room, socket: WebSocket, nickname: string): void {
  const memberId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  room.members.set(memberId, { nickname, socket });
  room.lastActivity = Date.now();

  send(socket, {
    type: "welcome",
    roomId: room.id,
    youAre: memberId,
    playback: currentPlayback(room),
  });
  broadcastMembers(room);

  socket.on("message", (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    handleClientMessage(room, memberId, msg);
  });

  socket.on("close", () => {
    room.members.delete(memberId);
    room.lastActivity = Date.now();
    broadcastMembers(room);
  });

  socket.on("error", () => {
    room.members.delete(memberId);
    broadcastMembers(room);
  });
}

function handleClientMessage(room: Room, memberId: string, msg: ClientMessage): void {
  room.lastActivity = Date.now();

  switch (msg.type) {
    case "set_source": {
      const parsed = parseVideoUrl(msg.url);
      if (!parsed) {
        sendTo(room, memberId, {
          type: "error",
          code: "bad_url",
          message: "Не удалось распознать ссылку на видео",
        });
        return;
      }
      room.playback = {
        url: parsed.url,
        platform: parsed.platform,
        playing: false,
        position: 0,
        updatedAt: Date.now(),
      };
      room.videoId = parsed.videoId;
      broadcastState(room);
      persistRoom(room).catch(() => {});
      break;
    }
    case "play": {
      room.playback = {
        ...room.playback,
        playing: true,
        position: clamp(msg.position),
        updatedAt: Date.now(),
      };
      broadcastState(room);
      persistRoom(room).catch(() => {});
      break;
    }
    case "pause": {
      room.playback = {
        ...room.playback,
        playing: false,
        position: clamp(msg.position),
        updatedAt: Date.now(),
      };
      broadcastState(room);
      persistRoom(room).catch(() => {});
      break;
    }
    case "seek": {
      room.playback = {
        ...room.playback,
        position: clamp(msg.position),
        updatedAt: Date.now(),
      };
      broadcastState(room);
      persistRoom(room).catch(() => {});
      break;
    }
    case "sync_request": {
      sendTo(room, memberId, { type: "state", playback: currentPlayback(room) });
      break;
    }
    case "join": {
      // Nickname is already handled via the token; ignore.
      break;
    }
  }
}

function clamp(position: number): number {
  if (!Number.isFinite(position) || position < 0) return 0;
  return Math.min(position, 24 * 3600); // sanity cap: 24h
}

/** Compute the *current* playback position, extrapolating while playing. */
function currentPlayback(room: Room): PlaybackState {
  const { playing, position, updatedAt } = room.playback;
  if (!playing) return { ...room.playback };
  const elapsed = (Date.now() - updatedAt) / 1000;
  return { ...room.playback, position: position + elapsed };
}

function broadcastState(room: Room): void {
  const payload: ServerMessage = { type: "state", playback: currentPlayback(room) };
  for (const { socket } of room.members.values()) {
    send(socket, payload);
  }
}

function broadcastMembers(room: Room): void {
  const members: RoomMember[] = [...room.members.entries()].map(([id, m]) => ({
    id,
    nickname: m.nickname,
  }));
  const payload: ServerMessage = { type: "members", members };
  for (const { socket } of room.members.values()) {
    send(socket, payload);
  }
}

function sendTo(room: Room, memberId: string, payload: ServerMessage): void {
  const member = room.members.get(memberId);
  if (member) send(member.socket, payload);
}

function send(socket: WebSocket, payload: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

// ---------------------------------------------------------------------------
// HTTP-facing room info
// ---------------------------------------------------------------------------

export async function getRoomInfo(roomId: string) {
  const room = await loadRoom(roomId);
  if (!room) return null;
  return {
    roomId: room.id,
    hasPassword: Boolean(room.passwordHash),
    playback: currentPlayback(room),
    members: [...room.members.entries()].map(([id, m]) => ({ id, nickname: m.nickname })),
  };
}

/**
 * Point a room at a freshly uploaded video file.
 * Called by the host right after POST /api/rooms/:id/upload succeeds.
 */
export async function attachUploadedVideo(
  roomId: string,
  videoId: string,
  fileName: string,
): Promise<
  | { ok: true; playback: PlaybackState }
  | { ok: false; error: string }
> {
  const room = await loadRoom(roomId);
  if (!room) return { ok: false, error: "Комната не найдена" };

  // Delete the previously uploaded file (if any) before switching.
  if (room.videoId && room.videoId !== videoId) {
    deleteVideoFile(room.videoId).catch(() => {});
  }

  room.videoId = videoId;
  room.playback = {
    url: `/video/${videoId}`,
    platform: "uploaded",
    playing: false,
    position: 0,
    updatedAt: Date.now(),
    fileName,
  };
  broadcastState(room);
  persistRoom(room).catch(() => {});
  return { ok: true, playback: currentPlayback(room) };
}
