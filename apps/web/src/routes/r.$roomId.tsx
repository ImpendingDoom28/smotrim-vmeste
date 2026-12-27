import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaybackState } from "@smotrim/shared";
import { API_BASE } from "~/lib/api";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";
import { ThemeToggle } from "~/components/theme-toggle";
import {
  createPlayerAdapter,
  type VideoPlayerAdapter,
} from "~/lib/player";
import { useRoomSync } from "~/lib/useRoomSync";
import { getNickname, setNickname } from "~/lib/nickname";
import {
  Play,
  Pause,
  Copy,
  Check,
  Users,
  Link2,
  Film,
  Loader2,
  Lock,
  Upload,
} from "lucide-react";

export const Route = createFileRoute("/r/$roomId")({
  validateSearch: (search: Record<string, unknown>) => {
    return {
      token: typeof search.token === "string" ? search.token : undefined,
    };
  },
  component: RoomPage,
});

function RoomPage() {
  const { roomId } = Route.useParams();
  const { token } = Route.useSearch();

  const [sourceUrl, setSourceUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [origin, setOrigin] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-join: when the page is opened directly from an invite/resume link
  // (no token in the URL), fetch a token automatically. If the room is
  // password-protected, ask for the password first.
  const [resolvedToken, setResolvedToken] = useState<string | null>(token ?? null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  // Initialize from the persisted tab nickname so reloads and silent re-joins
  // keep the same identity instead of falling back to «Гость».
  const [nicknameInput, setNicknameInput] = useState(getNickname);
  const [joining, setJoining] = useState(false);

  // Persist the nickname as soon as it's typed so a later re-join (e.g. after
  // a server restart dropped the token) doesn't lose the identity.
  useEffect(() => {
    if (nicknameInput.trim()) setNickname(nicknameInput.trim());
  }, [nicknameInput]);

  useEffect(() => {
    if (token) {
      setResolvedToken(token);
      return;
    }
    // No token — check if the room requires a password.
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/rooms/${roomId}`);
        if (!res.ok) {
          if (!cancelled) setError("Комната не найдена");
          return;
        }
        const info = await res.json();
        if (cancelled) return;
        if (info.hasPassword) {
          setNeedsPassword(true);
          return;
        }
        // No password — join directly.
        const joinRes = await fetch(`${API_BASE}/api/rooms/${roomId}/join`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nickname: nicknameInput || undefined }),
        });
        const data = await joinRes.json();
        if (cancelled) return;
        if (data.ok && data.token) {
          setResolvedToken(data.token);
        } else {
          setError(data.error ?? "Не удалось подключиться к комнате");
        }
      } catch {
        if (!cancelled) setError("Сервер недоступен");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, token]);

  const handlePasswordJoin = async () => {
    setJoining(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/rooms/${roomId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: passwordInput || undefined,
          nickname: nicknameInput || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Неверный пароль");
        return;
      }
      setResolvedToken(data.token);
      setNeedsPassword(false);
    } catch {
      setError("Сервер недоступен");
    } finally {
      setJoining(false);
    }
  };

  // Re-join to obtain a fresh token. Called when the server rejects the
  // current one (expired token, or a server restart dropped it from memory).
  // Password-protected rooms can't rejoin silently, so we show the gate.
  const rejoin = useCallback(async () => {
    try {
      const infoRes = await fetch(`${API_BASE}/api/rooms/${roomId}`);
      if (!infoRes.ok) {
        setError("Комната не найдена");
        return;
      }
      const info = await infoRes.json();
      if (info.hasPassword) {
        setResolvedToken(null);
        setNeedsPassword(true);
        return;
      }
      const joinRes = await fetch(`${API_BASE}/api/rooms/${roomId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: nicknameInput || undefined }),
      });
      const data = await joinRes.json();
      if (data.ok && data.token) {
        setResolvedToken(data.token);
        setError(null);
      } else {
        setError(data.error ?? "Не удалось подключиться к комнате");
      }
    } catch {
      setError("Сервер недоступен");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  const playerRef = useRef<VideoPlayerAdapter | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedState = useRef<PlaybackState | null>(null);

  const handleState = useCallback((state: PlaybackState) => {
    const player = playerRef.current;
    if (!player || !playerReady) return;

    const prev = lastAppliedState.current;
    lastAppliedState.current = state;

    // Only react to meaningful changes.
    if (!prev) return;
    if (prev.url !== state.url) return; // source changed, handled separately

    // Play/pause changes.
    if (prev.playing !== state.playing) {
      if (state.playing) {
        player.play(state.position);
      } else {
        player.pause();
      }
      return;
    }

    // Seek changes (only if the deviation is significant).
    const drift = Math.abs(player.getCurrentTime() - state.position);
    if (drift > 3) {
      player.seek(state.position);
    }
  }, [playerReady]);

  const { status, playback, members, youAre, send } = useRoomSync({
    roomId,
    token: resolvedToken ?? "",
    onState: handleState,
    onError: (msg) => setError(msg),
    onAuthError: () => void rejoin(),
  });

  // When the source changes, (re)load the player. Track the mounted URL so
  // that a new link replaces the current player instead of being ignored.
  const mountedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!playback?.url || !playerContainerRef.current) return;

    // Source changed — tear down the old player before mounting the new one.
    if (playerRef.current && mountedUrlRef.current !== playback.url) {
      playerRef.current.destroy();
      playerRef.current = null;
      setPlayerReady(false);
      lastAppliedState.current = null;
    }
    if (playerRef.current) return; // already mounted for this URL

    // Create the adapter first, then wire callbacks that reference it.
    const adapter = createPlayerAdapter({
      container: playerContainerRef.current,
      url: playback.url,
      platform: playback.platform,
      onReady: () => {
        setPlayerReady(true);
        // Apply the current state immediately.
        if (playback.playing) {
          playerRef.current?.play(playback.position);
        }
      },
      onStateChange: (playing) => {
        // Local player state changed — inform the server so others sync.
        const pos = playerRef.current?.getCurrentTime() ?? 0;
        send(playing ? { type: "play", position: pos } : { type: "pause", position: pos });
      },
      onTimeChange: (_time) => {
        // Reserved for periodic drift correction (not needed for 2-4 users).
      },
      onEnded: () => {
        send({ type: "pause", position: playerRef.current?.getCurrentTime() ?? 0 });
      },
      onError: (msg) => setError(msg),
    });

    if (adapter) {
      playerRef.current = adapter;
      mountedUrlRef.current = playback.url;
    }
  }, [playback?.url, playback?.platform, playback?.playing, playback?.position, send]);

  // Capture the origin on the client only (avoid SSR window access).
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, []);

  const handleSetSource = () => {
    const url = sourceUrl.trim();
    if (!url) return;
    send({ type: "set_source", url });
    setSourceUrl("");
    setError(null);
  };

  // Upload a video file to the server. On success the server attaches the
  // file to the room and broadcasts the new source, so the player loads
  // automatically for everyone.
  const handleUpload = () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file || uploading) return;
    setUploading(true);
    setUploadProgress(0);
    setError(null);

    const form = new FormData();
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/rooms/${roomId}/upload`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        setUploadProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (xhr.status >= 200 && xhr.status < 300) {
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText) as { error?: string };
        setError(data.error ?? "Не удалось загрузить видео");
      } catch {
        setError("Не удалось загрузить видео");
      }
    };
    xhr.onerror = () => {
      setUploading(false);
      setUploadProgress(0);
      setError("Сервер недоступен");
    };
    xhr.send(form);
  };

  const handlePlayPause = () => {
    const player = playerRef.current;
    if (!player || !playback) return;
    const pos = player.getCurrentTime() || playback.position;
    // Use the room's authoritative state, not the local player's state,
    // because RuTube/VK players don't expose a synchronous isPlaying getter.
    if (playback.playing) {
      player.pause();
      send({ type: "pause", position: pos });
    } else {
      player.play(pos);
      send({ type: "play", position: pos });
    }
  };

  const handleCopyLink = async () => {
    const link = `${origin}/r/${roomId}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: select the text.
    }
  };

  // Password gate: shown when the room requires a password and we don't have
  // a token yet.
  if (needsPassword && !resolvedToken) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="h-5 w-5" />
              Комната защищена паролем
            </CardTitle>
            <CardDescription>
              Введите 6-значный пароль, чтобы войти в комнату {roomId}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="join-nickname">Ваше имя</Label>
              <Input
                id="join-nickname"
                placeholder="Например, Саша"
                value={nicknameInput}
                onChange={(e) => setNicknameInput(e.target.value)}
                maxLength={32}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="join-password">Пароль</Label>
              <Input
                id="join-password"
                type="password"
                placeholder="6 цифр"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                maxLength={6}
                inputMode="numeric"
                onKeyDown={(e) => e.key === "Enter" && handlePasswordJoin()}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button
              className="w-full"
              size="lg"
              onClick={handlePasswordJoin}
              disabled={joining || passwordInput.length !== 6}
            >
              {joining ? "Входим…" : "Войти"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="border-b">
        <div className="flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <Film className="h-6 w-6 text-primary" />
            <span className="font-semibold">Смотрим вместе</span>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col px-4">
        {/* Single panel: columns are joined and divided by a border.
            No top border — the header's bottom border already provides it. */}
        <div className="grid flex-1 overflow-hidden border-x border-b bg-card lg:grid-cols-[1fr_320px]">
          {/* Left column: video input on top, player below */}
          <div className="flex min-h-0 flex-col border-b lg:border-b-0 lg:border-r">
            {/* Video source input */}
            <div className="space-y-3 p-4">
              <div className="flex gap-2">
                <Input
                  className="h-9"
                  placeholder="Вставьте ссылку на YouTube, RuTube или VK Video"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSetSource()}
                />
                <Button size="sm" onClick={handleSetSource} disabled={!sourceUrl.trim()}>
                  <Link2 className="h-4 w-4" />
                  Смотреть
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv"
                  className="hidden"
                  onChange={handleUpload}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                >
                  <Upload className="h-4 w-4" />
                  {uploading ? `${uploadProgress}%` : "Загрузить видео"}
                </Button>
              </div>
              {uploading && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>

            <Separator />

            {/* Player */}
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <div className="relative mx-auto aspect-video w-full max-w-full overflow-hidden rounded-lg border bg-muted [max-height:calc(100vh-280px)]">
                <div ref={playerContainerRef} className="h-full w-full" />
                {!playback?.url && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                    <Film className="h-12 w-12" />
                    <p>Добавьте ссылку на видео или загрузите свой файл</p>
                  </div>
                )}
                {playback?.url && !playerReady && (
                  <div className="absolute inset-0 flex items-center justify-center bg-background/80">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  </div>
                )}
              </div>

              {/* Controls */}
              <div className="mt-4 flex items-center gap-3">
                <Button
                  size="lg"
                  onClick={handlePlayPause}
                  disabled={!playback?.url || !playerReady}
                  className="w-32"
                >
                  {playback?.playing ? (
                    <>
                      <Pause className="h-5 w-5" />
                      Пауза
                    </>
                  ) : (
                    <>
                      <Play className="h-5 w-5" />
                      Смотреть
                    </>
                  )}
                </Button>
                <div className="text-sm text-muted-foreground">
                  {status === "open" ? "Подключено" : "Подключение…"}
                </div>
              </div>
            </div>
          </div>

          {/* Right column: members */}
          <div>
            <div className="flex items-center justify-between p-4">
              <h2 className="flex items-center gap-2 font-semibold">
                <Users className="h-4 w-4" />
                Участники
              </h2>
              <Button variant="outline" size="sm" onClick={handleCopyLink}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Скопировано" : "Пригласить"}
              </Button>
            </div>
            <Separator />
            <div className="p-4">
              <ul className="space-y-2">
                {members.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs font-medium">
                      {m.nickname.charAt(0).toUpperCase()}
                    </span>
                    {m.nickname}
                    {m.id === youAre && (
                      <span className="text-xs text-muted-foreground">(вы)</span>
                    )}
                  </li>
                ))}
                {members.length === 0 && (
                  <li className="text-sm text-muted-foreground">
                    Пока никого нет
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
