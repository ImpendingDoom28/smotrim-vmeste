import fs from "node:fs";
import path from "node:path";

/**
 * Pure file-storage helpers for host-uploaded videos.
 * Kept free of imports from rooms.ts / uploads.ts to avoid circular deps.
 */

const DEFAULT_MAX_UPLOAD_MB = 2048;

export interface UploadConfig {
  /** Directory for stored video files. */
  dir: string;
  /** Maximum upload size in megabytes. */
  maxUploadMb: number;
}

export function resolveUploadConfig(): UploadConfig {
  return {
    dir: process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"),
    maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? DEFAULT_MAX_UPLOAD_MB),
  };
}

/** MIME types we accept for direct HTML5 playback. */
export const ALLOWED_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/x-msvideo",
  "video/mpeg",
]);

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
};

/** Parse a byte-range header like "bytes=1000-2000" or "bytes=1000-". */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null;
  const m = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null;
  const startStr = m[1];
  const endStr = m[2];
  if (!startStr && !endStr) return null;

  let start: number;
  let end: number;
  if (!startStr) {
    // Suffix range: last N bytes.
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Number(endStr) : size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (end < start) end = start;
  }
  if (start >= size) return null;
  if (end >= size) end = size - 1;
  return { start, end };
}

export function mimeForFileName(name: string): string {
  const ext = path.extname(name).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** Validate a video id (UUID shape) — guards against path traversal. */
export function isValidVideoId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id,
  );
}

/** Find the stored file name for a video id, or null if not present. */
export function findStoredFile(dir: string, videoId: string): string | null {
  try {
    const files = fs.readdirSync(dir);
    const stored = files.find((f) => f.startsWith(videoId));
    return stored ?? null;
  } catch {
    return null;
  }
}

/** Delete the stored file for a video id (best-effort). */
export async function deleteVideoFile(
  videoId: string,
  dir: string = resolveUploadConfig().dir,
): Promise<void> {
  try {
    const stored = findStoredFile(dir, videoId);
    if (stored) await fs.promises.unlink(path.join(dir, stored));
  } catch {
    // Ignore: the file may already be gone.
  }
}