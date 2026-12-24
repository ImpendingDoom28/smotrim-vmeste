/**
 * Base URL for the backend API.
 *
 * In development the web app runs on port 3000 and the backend on 3001, so we
 * point at the backend directly. In production both are usually served from the
 * same origin, in which case an empty base (relative paths) is correct.
 *
 * Override with VITE_API_URL if needed.
 */
export const API_BASE =
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV ? "http://localhost:3001" : "");