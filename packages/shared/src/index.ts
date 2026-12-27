/**
 * Shared protocol types used by both the web client and the server.
 * This file is consumed directly as TS source via the workspace link.
 */

/** Video source platform a room is currently playing. */
export type VideoPlatform = "youtube" | "rutube" | "vk" | "uploaded";

/** Playback state shared by all participants in a room. */
export interface PlaybackState {
  /** Source URL of the video (YouTube/RuTube/VK Video). */
  url: string;
  /** For uploaded videos: the stored file name (used for range requests). */
  videoId?: string;
  /** For uploaded videos: original file name (shown in the UI). */
  fileName?: string;
  /** Platform parsed from the URL. */
  platform: VideoPlatform;
  /** Whether the video is currently playing (room-wide truth). */
  playing: boolean;
  /** Current playback position in seconds. */
  position: number;
  /** Monotonic server timestamp (ms) of the last state change — used for drift correction. */
  updatedAt: number;
}

/** Client -> server messages. */
export type ClientMessage =
  | { type: "join"; nickname: string }
  | { type: "set_source"; url: string }
  | { type: "play"; position: number }
  | { type: "pause"; position: number }
  | { type: "seek"; position: number }
  | { type: "sync_request" };

/** Server -> client messages. */
export type ServerMessage =
  | { type: "welcome"; roomId: string; youAre: string; playback: PlaybackState }
  | { type: "state"; playback: PlaybackState }
  | { type: "members"; members: RoomMember[] }
  | { type: "error"; code: string; message: string };

export interface RoomMember {
  id: string;
  nickname: string;
}

/** Response of POST /api/rooms. */
export interface CreateRoomResponse {
  roomId: string;
  /** True if the room was created with a password. */
  hasPassword: boolean;
}

/** Response of GET /api/rooms/:id. */
export interface RoomInfo {
  roomId: string;
  hasPassword: boolean;
  playback: PlaybackState;
  members: RoomMember[];
}

/** Query/body for joining a room with a password. */
export interface JoinRoomInput {
  password?: string;
  nickname?: string;
}

/** Result of POST /api/rooms/:id/join. */
export interface JoinRoomResponse {
  ok: boolean;
  /** Short-lived join token to attach to the WebSocket connection. */
  token?: string;
  error?: string;
}
