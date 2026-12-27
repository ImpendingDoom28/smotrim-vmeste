import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  ALLOWED_TYPES,
  findStoredFile,
  isValidVideoId,
  mimeForFileName,
  parseRange,
  resolveUploadConfig,
} from "./storage.js";

/**
 * Host video uploads and byte-range streaming.
 *
 * The host uploads a video file (e.g. .mp4) through POST /api/rooms/:id/upload.
 * The file is stored on disk under the data directory (UPLOAD_DIR) and gets a
 * random id. The room's source then points at GET /video/:id, which the server
 * serves with HTTP Range support so any participant can seek in the HTML5
 * player — the same way the sync protocol works for embedded platforms.
 */
export function registerUploadRoutes(app: FastifyInstance): void {
  const config = resolveUploadConfig();

  app.post<{ Params: { id: string } }>(
    "/api/rooms/:id/upload",
    {
      // Large uploads: raise the body limit. The file arrives as multipart.
      bodyLimit: config.maxUploadMb * 1024 * 1024,
    },
    async (request, reply) => {
      const { id: roomId } = request.params;

      // The room must exist before we store the file against it.
      const { getRoomInfo } = await import("./rooms.js");
      const roomInfo = await getRoomInfo(roomId);
      if (!roomInfo) {
        return reply.code(404).send({ ok: false, error: "Комната не найдена" });
      }

      const data = await request.file();
      if (!data) {
        return reply
          .code(400)
          .send({ ok: false, error: "Файл не передан (multipart)" });
      }

      const fileName = data.filename ?? "video";
      const mime = (data.mimetype ?? "").toLowerCase();
      if (!ALLOWED_TYPES.has(mime)) {
        return reply.code(415).send({
          ok: false,
          error: "Неподдерживаемый формат. Загрузите MP4, WebM или MOV",
        });
      }

      const videoId = randomUUID();
      const ext = path.extname(fileName).toLowerCase();
      const storedName = `${videoId}${ext || ".mp4"}`;
      const filePath = path.join(config.dir, storedName);

      fs.mkdirSync(config.dir, { recursive: true });

      const out = fs.createWriteStream(filePath);
      try {
        await new Promise<void>((resolve, reject) => {
          data.file.pipe(out);
          data.file.on("limit", () => {
            out.destroy();
            reject(new Error("too_large"));
          });
          data.file.on("error", reject);
          out.on("error", reject);
          out.on("finish", resolve);
        });
      } catch (err) {
        // Clean up a partial file on failure.
        fs.promises.unlink(filePath).catch(() => {});
        if (err instanceof Error && err.message === "too_large") {
          return reply
            .code(413)
            .send({ ok: false, error: "Файл слишком большой" });
        }
        return reply.code(500).send({ ok: false, error: "Не удалось сохранить файл" });
      }

      const size = fs.statSync(filePath).size;

      // Point the room at the uploaded file; the sync protocol broadcasts it.
      const { attachUploadedVideo } = await import("./rooms.js");
      const attached = await attachUploadedVideo(roomId, videoId, fileName);
      if (!attached.ok) {
        return reply.code(500).send({ ok: false, error: attached.error });
      }

      return reply.send({
        ok: true,
        videoId,
        fileName,
        size,
        url: `/video/${videoId}`,
      });
    },
  );

  // Stream a stored video with HTTP Range support (seeking).
  app.get<{ Params: { id: string } }>("/video/:id", async (request, reply) => {
    const { id } = request.params;
    // Only UUID-shaped ids reach the disk — prevents path traversal.
    if (!isValidVideoId(id)) {
      return reply.code(400).send({ error: "Некорректный идентификатор" });
    }

    const stored = findStoredFile(config.dir, id);
    if (!stored) return reply.code(404).send({ error: "Видео не найдено" });

    const filePath = path.join(config.dir, stored);
    const stat = await fs.promises.stat(filePath);
    const size = stat.size;
    const mime = mimeForFileName(stored);

    const range = parseRange(request.headers.range, size);
    if (range) {
      reply
        .code(206)
        .header("Content-Range", `bytes ${range.start}-${range.end}/${size}`)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", range.end - range.start + 1)
        .header("Content-Type", mime);
      return reply.send(
        fs.createReadStream(filePath, { start: range.start, end: range.end }),
      );
    }

    return reply
      .header("Accept-Ranges", "bytes")
      .header("Content-Length", size)
      .header("Content-Type", mime)
      .send(fs.createReadStream(filePath));
  });
}