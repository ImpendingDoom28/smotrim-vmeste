import type { PlaybackState, VideoPlatform } from "@smotrim/shared";

export type Platform = VideoPlatform;

export interface ParsedSource {
  platform: Platform;
  url: string;
}

const YOUTUBE_RE =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/i;
const RUTUBE_RE = /rutube\.ru\/(?:play|video|trailers)\/([\w]+)/i;
const VK_RE = /vk(?:video)?\.ru\/video[\w-]*([\w-]+)/i;

/**
 * Parse a video URL into a platform + normalized URL.
 * Returns null for unrecognized URLs.
 */
export function parseVideoUrl(raw: string): ParsedSource | null {
  const url = raw.trim();
  if (!url) return null;

  const yt = url.match(YOUTUBE_RE);
  if (yt) {
    return { platform: "youtube", url: normalizeYoutube(url, yt[1]) };
  }

  const rt = url.match(RUTUBE_RE);
  if (rt) {
    return { platform: "rutube", url: normalizeRutube(rt[1]) };
  }

  const vk = url.match(VK_RE);
  if (vk) {
    return { platform: "vk", url: normalizeVk(url) };
  }

  return null;
}

function normalizeYoutube(url: string, id: string): string {
  // Use the embed URL form so we can control it via the IFrame API.
  if (url.includes("youtu.be/")) {
    return `https://www.youtube.com/embed/${id}`;
  }
  if (url.includes("/embed/")) return url;
  return `https://www.youtube.com/embed/${id}?enablejsapi=1`;
}

function normalizeRutube(id: string): string {
  return `https://rutube.ru/play/embed/${id}`;
}

function normalizeVk(url: string): string {
  // Keep the original URL; VK's player API works with the standard embed.
  return url;
}

/** Build a fresh playback state for a room (no video yet). */
export function emptyPlayback(): PlaybackState {
  return {
    url: "",
    platform: "youtube",
    playing: false,
    position: 0,
    updatedAt: Date.now(),
  };
}