import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { initDb } from "./db.js";
import { createRoom, joinRoom, getRoomInfo, attachWsServer } from "./rooms.js";
import { registerUploadRoutes } from "./uploads.js";

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? "0.0.0.0";

async function main() {
  await initDb();

  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(multipart, {
    limits: { fileSize: (Number(process.env.MAX_UPLOAD_MB ?? 2048)) * 1024 * 1024 },
  });
  await registerUploadRoutes(app);

  app.get("/health", async () => ({ ok: true }));

  app.post("/api/rooms", async (request, reply) => {
    const body = request.body as { password?: string; nickname?: string } | undefined;
    const password = body?.password?.trim() || undefined;
    if (password && !/^\d{6}$/.test(password)) {
      return reply.code(400).send({ error: "Пароль должен состоять из 6 цифр" });
    }
    const nickname = body?.nickname?.trim();
    const result = await createRoom(password, nickname && nickname.length > 0 ? nickname : undefined);
    return reply.send(result);
  });

  app.get("/api/rooms/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const info = await getRoomInfo(id);
    if (!info) return reply.code(404).send({ error: "Комната не найдена" });
    return reply.send(info);
  });

  app.post("/api/rooms/:id/join", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { password?: string; nickname?: string } | undefined;
    const nickname = body?.nickname?.trim();
    const result = await joinRoom(id, body?.password, nickname && nickname.length > 0 ? nickname : undefined);
    if (!result.ok) {
      return reply.code(403).send(result);
    }
    return reply.send(result);
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`Server listening on http://${HOST}:${PORT}`);

  // Attach the WebSocket server to the underlying HTTP server.
  attachWsServer(app.server);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
