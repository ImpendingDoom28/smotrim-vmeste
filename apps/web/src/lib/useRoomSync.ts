import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ClientMessage,
  PlaybackState,
  RoomMember,
  ServerMessage,
} from "@smotrim/shared";

const WS_URL =
  import.meta.env.VITE_WS_URL ?? "ws://localhost:3001/ws";

export type ConnectionStatus = "connecting" | "open" | "closed" | "error";

interface UseRoomSyncOptions {
  roomId: string;
  token: string;
  onState?: (state: PlaybackState) => void;
  onMembers?: (members: RoomMember[]) => void;
  onError?: (message: string) => void;
  /**
   * Called when the server rejects the connection (e.g. the join token has
   * expired). The caller is expected to obtain a fresh token and update the
   * `token` prop; the hook will then reconnect automatically.
   */
  onAuthError?: () => void;
}

interface UseRoomSyncReturn {
  status: ConnectionStatus;
  playback: PlaybackState | null;
  members: RoomMember[];
  youAre: string | null;
  /** Send a control message to the server. */
  send: (msg: ClientMessage) => void;
}

/**
 * WebSocket connection to a room with automatic reconnection.
 * Handles the sync protocol: server is authoritative, client sends
 * play/pause/seek and receives state updates.
 */
export function useRoomSync({
  roomId,
  token,
  onState,
  onMembers,
  onError,
  onAuthError,
}: UseRoomSyncOptions): UseRoomSyncReturn {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [youAre, setYouAre] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  // StrictMode-safe teardown: when the effect cleans up we wait a tick before
  // closing the socket. If a remount happens (StrictMode), the socket is
  // reused; if it's a genuine unmount, the socket is closed.
  const teardownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the latest callbacks in refs so the effect doesn't re-run on every render.
  const onStateRef = useRef(onState);
  const onMembersRef = useRef(onMembers);
  const onErrorRef = useRef(onError);
  const onAuthErrorRef = useRef(onAuthError);
  onStateRef.current = onState;
  onMembersRef.current = onMembers;
  onErrorRef.current = onError;
  onAuthErrorRef.current = onAuthError;

  // Set when the server rejects our credentials (expired/invalid token).
  // Retrying with the same token would fail forever, so we stop reconnecting
  // and ask the caller to re-issue a token.
  const authFailed = useRef(false);

  const connect = useCallback(() => {
    if (!mounted.current) return;
    // Reuse an existing open/connecting socket instead of creating a new one.
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) {
      setStatus("open");
      return;
    }
    setStatus("connecting");

    const ws = new WebSocket(`${WS_URL}?roomId=${roomId}&token=${token}`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mounted.current) return;
      setStatus("open");
    };

    ws.onmessage = (event) => {
      if (!mounted.current) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case "welcome":
          setYouAre(msg.youAre);
          setPlayback(msg.playback);
          onStateRef.current?.(msg.playback);
          break;
        case "state":
          setPlayback(msg.playback);
          onStateRef.current?.(msg.playback);
          break;
        case "members":
          setMembers(msg.members);
          onMembersRef.current?.(msg.members);
          break;
        case "error":
          onErrorRef.current?.(msg.message);
          // The server rejected our credentials (expired/invalid token).
          // Retrying would fail forever — stop and ask for a new token.
          if (msg.code === "auth") {
            authFailed.current = true;
            onAuthErrorRef.current?.();
          }
          break;
      }
    };

    ws.onclose = () => {
      if (!mounted.current) return;
      setStatus("closed");
      // Don't reconnect after an auth rejection or during a StrictMode
      // teardown (the socket is about to be reused).
      if (authFailed.current || teardownTimer.current) return;
      reconnectTimer.current = setTimeout(connect, 2000);
    };

    ws.onerror = () => {
      if (!mounted.current) return;
      setStatus("error");
      ws.close();
    };
  }, [roomId, token]);

  useEffect(() => {
    mounted.current = true;
    // A new token means the caller re-issued credentials — allow connecting
    // again even if a previous attempt was rejected.
    authFailed.current = false;
    // Cancel any pending teardown from a previous cleanup (StrictMode remount).
    if (teardownTimer.current) {
      clearTimeout(teardownTimer.current);
      teardownTimer.current = null;
    }
    connect();

    return () => {
      // Defer the actual teardown so a StrictMode remount can reuse the
      // socket. If the component is genuinely unmounting, the timer fires
      // and closes the socket.
      teardownTimer.current = setTimeout(() => {
        mounted.current = false;
        if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
        wsRef.current?.close();
        wsRef.current = null;
        teardownTimer.current = null;
      }, 0);
    };
  }, [connect]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  return { status, playback, members, youAre, send };
}