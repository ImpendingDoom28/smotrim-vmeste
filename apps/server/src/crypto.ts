import crypto from "node:crypto";

/** Generate a short, URL-friendly room id (6 chars, unambiguous alphabet). */
export function generateRoomId(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let id = "";
  for (let i = 0; i < 6; i++) {
    id += alphabet[bytes[i] % alphabet.length];
  }
  return id;
}

/** Generate a random join token. */
export function generateToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

/** Hash a room password with a random salt (single round of sha256 is fine for 6-digit codes stored server-side; we add a per-room salt). */
export function hashPassword(password: string, salt: string): string {
  return crypto.createHash("sha256").update(salt + password).digest("hex");
}

export function generateSalt(): string {
  return crypto.randomBytes(8).toString("hex");
}

/** Constant-time string compare. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}