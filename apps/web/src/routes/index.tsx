import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { API_BASE } from "~/lib/api";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";
import { getNickname, setNickname as persistNickname } from "~/lib/nickname";
import { Film, Users, Lock, Link2 } from "lucide-react";

export const Route = createFileRoute("/")({
  component: LandingPage,
});

function LandingPage() {
  const navigate = useNavigate();
  const [nickname, setNickname] = useState(getNickname);
  // The host's display name is kept separate from the participant name so
  // both cards can be filled independently.
  const [hostName, setHostName] = useState(getNickname);
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinRoomId, setJoinRoomId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    if (hostName.trim()) persistNickname(hostName.trim());
    try {
      const res = await fetch(`${API_BASE}/api/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: password || undefined, nickname: hostName.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Не удалось создать комнату");
        return;
      }
      navigate({
        to: "/r/$roomId",
        params: { roomId: data.roomId },
        search: { token: data.token },
      });
    } catch {
      setError("Сервер недоступен");
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async () => {
    const roomId = joinRoomId.trim().toUpperCase();
    if (!roomId) {
      setError("Введите код комнаты");
      return;
    }
    setJoining(true);
    setError(null);
    if (nickname.trim()) persistNickname(nickname.trim());
    try {
      const res = await fetch(`${API_BASE}/api/rooms/${roomId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: password || undefined, nickname: nickname || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Не удалось войти в комнату");
        return;
      }
      navigate({
        to: "/r/$roomId",
        params: { roomId },
        search: { token: data.token },
      });
    } catch {
      setError("Сервер недоступен");
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-4xl space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Film className="h-8 w-8" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Смотрим вместе</h1>
          <p className="mt-2 text-muted-foreground">
            Создайте комнату и смотрите фильмы вместе с друзьями. Воспроизведение
            синхронизируется между всеми участниками.
          </p>
        </div>

        {/* Two sections side by side on desktop, stacked on mobile. */}
        <div className="grid gap-6 md:grid-cols-[1fr_auto_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Присоединиться к комнате
              </CardTitle>
              <CardDescription>
                Введите код комнаты, который вы получили по ссылке
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="nickname">Ваше имя</Label>
                <Input
                  id="nickname"
                  placeholder="Например, Саша"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={32}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="room-code">Код комнаты</Label>
                <Input
                  id="room-code"
                  placeholder="Например, A1B2C3"
                  value={joinRoomId}
                  onChange={(e) => setJoinRoomId(e.target.value.toUpperCase())}
                  maxLength={6}
                  className="font-mono text-lg tracking-widest"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password" className="flex items-center gap-1">
                  <Lock className="h-3 w-3" />
                  Пароль (если есть)
                </Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="6 цифр"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={6}
                  inputMode="numeric"
                />
              </div>
              {error && (
                <p className="text-sm text-destructive">{error}</p>
              )}
              <Button
                className="w-full"
                size="lg"
                onClick={handleJoin}
                disabled={joining || creating}
              >
                <Link2 className="h-4 w-4" />
                {joining ? "Входим…" : "Войти в комнату"}
              </Button>
            </CardContent>
          </Card>

          {/* Divider: vertical on desktop, horizontal on mobile. */}
          <div className="relative hidden md:flex">
            <Separator orientation="vertical" className="h-full" />
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-background px-2 py-1 text-sm text-muted-foreground">
              или
            </span>
          </div>
          <div className="relative md:hidden">
            <Separator />
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-background px-3 text-sm text-muted-foreground">
              или
            </span>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Создать новую комнату</CardTitle>
              <CardDescription>
                Вы станете хостом. Можно защитить комнату паролем из 6 цифр.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="host-name">Ваше имя</Label>
                <Input
                  id="host-name"
                  placeholder="Например, Саша"
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  maxLength={32}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="create-password" className="flex items-center gap-1">
                  <Lock className="h-3 w-3" />
                  Пароль (необязательно)
                </Label>
                <Input
                  id="create-password"
                  type="password"
                  placeholder="6 цифр"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={6}
                  inputMode="numeric"
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button
                className="w-full"
                size="lg"
                variant="outline"
                onClick={handleCreate}
                disabled={creating || joining}
              >
                {creating ? "Создаём…" : "Создать комнату"}
              </Button>
            </CardContent>
            <CardFooter className="justify-center">
              <p className="text-xs text-muted-foreground">
                После создания вы получите ссылку-приглашение
              </p>
            </CardFooter>
          </Card>
        </div>
      </div>
    </div>
  );
}
