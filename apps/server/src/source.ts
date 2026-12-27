import type { PlaybackState, VideoPlatform } from "@smotrim/shared";

export type Platform = VideoPlatform;

export interface ParsedSource {
  platform: Platform;
  url: string;
  /** Present for uploaded videos: the stored file id. */
  videoId?: string;
}

const YOUTUBE_RE =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/i;
const RUTUBE_RE = /rutube\.ru\/(?:play|video|trailers)\/([\w]+)/i;
// VK watch pages live on vk.com (and the newer vkvideo.ru / vk.ru mirrors).
const VK_PAGE_RE =
  /(?:vk\.com|vkvideo\.ru|vk\.ru)\/video(-?\d+)_(\d+)/i;
// Already-normalized VK embed URLs.
const VK_EXT_RE =
  /vk\.com\/video_ext\.php\?oid=(-?\d+)&id=(\d+)/i;
// Host-uploaded videos are served by this server as /video/<uuid>.
const UPLOAD_RE = /^\/video\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Parse a video URL into a platform + normalized URL.
 * Returns null for unrecognized URLs.
 */
export function parseVideoUrl(raw: string): ParsedSource | null {
  const url = raw.trim();
  if (!url) return null;

  const up = url.match(UPLOAD_RE);
  if (up) {
    return { platform: "uploaded", url: `/video/${up[1]}`, videoId: up[1] };
  }

  const yt = url.match(YOUTUBE_RE);
  if (yt) {
    return { platform: "youtube", url: normalizeYoutube(url, yt[1]) };
  }

  const rt = url.match(RUTUBE_RE);
  if (rt) {
    return { platform: "rutube", url: normalizeRutube(rt[1]) };
  }

  const vkExt = url.match(VK_EXT_RE);
  if (vkExt) {
    return { platform: "vk", url: normalizeVkEmbed(vkExt[1], vkExt[2]) };
  }

  const vk = url.match(VK_PAGE_RE);
  if (vk) {
    // Convert a watch page (vk.com/video-123_456) into an embeddable
    // video_ext.php URL — watch pages can't be framed in an iframe.
    return { platform: "vk", url: normalizeVkEmbed(vk[1], vk[2]) };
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

/**
 * Build a VK Video embed URL. VK watch pages (vk.com/video-123_456) can't be
 * framed, so we convert them to the video_ext.php embed form, which VK allows
 * in iframes. The `hash` param is omitted — VK serves the player without it.
 */
function normalizeVkEmbed(oid: string, id: string): string {
  return `https://vk.com/video_ext.php?oid=${oid}&id=${id}`;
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
