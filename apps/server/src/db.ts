import pg from "pg";

const connectionString =
  process.env.DATABASE_URL ??
  "postgres://smotrim:smotrim@localhost:5432/smotrim";

export const pool = new pg.Pool({
  connectionString,
  max: 10,
});

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      password_hash TEXT,
      source_url TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT 'youtube',
      video_id TEXT,
      playing BOOLEAN NOT NULL DEFAULT FALSE,
      position DOUBLE PRECISION NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL DEFAULT 0,
      last_activity BIGINT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL DEFAULT 0
    );
  `);
  // Add video_id for databases created before this column existed.
  await pool.query(`
    ALTER TABLE rooms ADD COLUMN IF NOT EXISTS video_id TEXT;
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS join_tokens (
      token TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      nickname TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    );
  `);
}
