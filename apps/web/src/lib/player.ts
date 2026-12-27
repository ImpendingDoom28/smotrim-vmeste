import type { VideoPlatform } from "@smotrim/shared";
import { API_BASE } from "./api";

/**
 * Common interface for controlling an embedded video player.
 * Implemented per platform (YouTube / RuTube / VK Video).
 */
export interface VideoPlayerAdapter {
  /** Play the video from the given position (seconds). */
  play(position?: number): void;
  /** Pause the video. */
  pause(): void;
  /** Seek to a position (seconds). */
  seek(position: number): void;
  /** Get the current playback position (seconds). */
  getCurrentTime(): number;
  /** Get the total duration (seconds), or 0 if unknown. */
  getDuration(): number;
  /** Whether the player is currently playing. */
  isPlaying(): boolean;
  /** Clean up the player (remove listeners, destroy instance). */
  destroy(): void;
}

/** Options for creating a player adapter. */
export interface PlayerAdapterOptions {
  /** The container element to mount the player into. */
  container: HTMLElement;
  /** The video source URL (already normalized to embed form). */
  url: string;
  /** Platform of the source. */
  platform: VideoPlatform;
  /** Called when the player is ready and can be controlled. */
  onReady?: () => void;
  /** Called when the playback state changes (play/pause). */
  onStateChange?: (playing: boolean) => void;
  /** Called periodically or on seek with the current time. */
  onTimeChange?: (time: number) => void;
  /** Called when the video ends. */
  onEnded?: () => void;
  /** Called when an error occurs. */
  onError?: (error: string) => void;
}

/**
 * Create a player adapter for the given platform.
 * Returns null if the platform is not supported.
 */
export function createPlayerAdapter(
  options: PlayerAdapterOptions,
): VideoPlayerAdapter | null {
  switch (options.platform) {
    case "youtube":
      return new YouTubeAdapter(options);
    case "rutube":
      return new RuTubeAdapter(options);
    case "vk":
      return new VKAdapter(options);
    case "uploaded":
      return new UploadedAdapter(options);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// YouTube adapter (uses the IFrame API)
// ---------------------------------------------------------------------------

interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement,
        opts: Record<string, unknown>,
      ) => YouTubePlayer;
      PlayerState?: { PLAYING: number; PAUSED: number; ENDED: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiLoaded = false;
let ytApiLoading: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (ytApiLoaded) return Promise.resolve();
  if (ytApiLoading) return ytApiLoading;

  ytApiLoading = new Promise<void>((resolve) => {
    if (window.YT?.Player) {
      ytApiLoaded = true;
      resolve();
      return;
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      ytApiLoaded = true;
      resolve();
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytApiLoading;
}

class YouTubeAdapter implements VideoPlayerAdapter {
  private player: YouTubePlayer | null = null;
  private options: PlayerAdapterOptions;
  private destroyed = false;

  constructor(options: PlayerAdapterOptions) {
    this.options = options;
    this.init();
  }

  private async init() {
    await loadYouTubeApi();
    if (this.destroyed) return;

    const videoId = extractYoutubeId(this.options.url);
    if (!videoId) {
      this.options.onError?.("Не удалось извлечь ID видео YouTube");
      return;
    }

    this.player = new window.YT!.Player(this.options.container, {
      videoId,
      playerVars: {
        autoplay: 0,
        controls: 1,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
      },
      events: {
        onReady: () => {
          this.options.onReady?.();
        },
        onStateChange: (e: { data: number }) => {
          const state = window.YT?.PlayerState;
          if (state) {
            if (e.data === state.PLAYING) {
              this.options.onStateChange?.(true);
            } else if (e.data === state.PAUSED) {
              this.options.onStateChange?.(false);
            } else if (e.data === state.ENDED) {
              this.options.onEnded?.();
            }
          }
        },
        onError: (e: { data: number }) => {
          this.options.onError?.(`Ошибка плеера YouTube (код ${e.data})`);
        },
      },
    });
  }

  play(position?: number): void {
    if (!this.player) return;
    if (position !== undefined && position > 0) {
      this.player.seekTo(position, true);
    }
    this.player.playVideo();
  }

  pause(): void {
    this.player?.pauseVideo();
  }

  seek(position: number): void {
    this.player?.seekTo(position, true);
  }

  getCurrentTime(): number {
    return this.player?.getCurrentTime() ?? 0;
  }

  getDuration(): number {
    return this.player?.getDuration() ?? 0;
  }

  isPlaying(): boolean {
    const state = window.YT?.PlayerState;
    if (!state || !this.player) return false;
    return this.player.getPlayerState() === state.PLAYING;
  }

  destroy(): void {
    this.destroyed = true;
    this.player?.destroy();
    this.player = null;
  }
}

function extractYoutubeId(url: string): string | null {
  const m = url.match(
    /(?:youtube\.com\/(?:embed\/|watch\?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/,
  );
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// RuTube adapter (uses postMessage API)
// ---------------------------------------------------------------------------

class RuTubeAdapter implements VideoPlayerAdapter {
  private options: PlayerAdapterOptions;
  private iframe: HTMLIFrameElement | null = null;
  private destroyed = false;
  private messageHandler: ((e: MessageEvent) => void) | null = null;

  constructor(options: PlayerAdapterOptions) {
    this.options = options;
    this.init();
  }

  private init() {
    const iframe = document.createElement("iframe");
    iframe.src = this.options.url;
    iframe.allow =
      "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    this.iframe = iframe;
    this.options.container.appendChild(iframe);

    this.messageHandler = (e: MessageEvent) => {
      if (this.destroyed) return;
      // The RuTube player sends messages as JSON strings, not objects.
      let parsed: { type?: string; data?: Record<string, unknown> } | null = null;
      if (typeof e.data === "string") {
        try {
          parsed = JSON.parse(e.data);
        } catch {
          return;
        }
      } else if (e.data && typeof e.data === "object") {
        parsed = e.data;
      }
      if (!parsed) return;
      const { type, data } = parsed;
      if (!type?.startsWith("player:")) return;

      switch (type) {
        case "player:ready":
          this.options.onReady?.();
          break;
        case "player:playStart":
        case "player:changeState":
          if (data?.playingState === "play") {
            this.options.onStateChange?.(true);
          } else if (data?.playingState === "pause") {
            this.options.onStateChange?.(false);
          }
          break;
        case "player:currentTime":
          if (typeof data?.currentTime === "number") {
            this.options.onTimeChange?.(data.currentTime);
          }
          break;
        case "player:durationChange":
          // Duration is available but we don't need to act on it.
          break;
        case "player:playComplete":
          this.options.onEnded?.();
          break;
        case "player:error":
          this.options.onError?.("Ошибка плеера RuTube");
          break;
      }
    };
    window.addEventListener("message", this.messageHandler);
  }

  private send(command: string, params: Record<string, unknown> = {}) {
    if (!this.iframe?.contentWindow) return;
    this.iframe.contentWindow.postMessage(
      JSON.stringify({ type: command, data: params }),
      "*",
    );
  }

  play(position?: number): void {
    if (position !== undefined && position > 0) {
      this.send("player:setTime", { time: position });
    }
    this.send("player:play");
  }

  pause(): void {
    this.send("player:pause");
  }

  seek(position: number): void {
    this.send("player:setTime", { time: position });
  }

  getCurrentTime(): number {
    // RuTube doesn't expose a synchronous getter; rely on onTimeChange.
    return 0;
  }

  getDuration(): number {
    return 0;
  }

  isPlaying(): boolean {
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    this.iframe?.remove();
    this.iframe = null;
  }
}

// ---------------------------------------------------------------------------
// Uploaded video adapter (native HTML5 <video> with server range streaming)
// ---------------------------------------------------------------------------

class UploadedAdapter implements VideoPlayerAdapter {
  private options: PlayerAdapterOptions;
  private video: HTMLVideoElement | null = null;
  private destroyed = false;

  constructor(options: PlayerAdapterOptions) {
    this.options = options;
    this.init();
  }

  private init() {
    const video = document.createElement("video");
    // Uploaded videos are served by the backend with HTTP Range support, so
    // the native player can seek freely. The URL is relative to the backend.
    video.src = this.options.url.startsWith("/")
      ? `${API_BASE}${this.options.url}`
      : this.options.url;
    video.style.width = "100%";
    video.style.height = "100%";
    video.controls = true;
    video.playsInline = true;
    video.preload = "auto";
    this.video = video;
    this.options.container.appendChild(video);

    video.addEventListener("loadedmetadata", () => {
      if (!this.destroyed) this.options.onReady?.();
    });
    video.addEventListener("play", () => {
      if (!this.destroyed) this.options.onStateChange?.(true);
    });
    video.addEventListener("pause", () => {
      if (!this.destroyed) this.options.onStateChange?.(false);
    });
    video.addEventListener("ended", () => {
      if (!this.destroyed) this.options.onEnded?.();
    });
    video.addEventListener("timeupdate", () => {
      if (!this.destroyed) this.options.onTimeChange?.(video.currentTime);
    });
    video.addEventListener("error", () => {
      if (!this.destroyed) this.options.onError?.("Ошибка воспроизведения видео");
    });
  }

  play(position?: number): void {
    if (!this.video) return;
    if (position !== undefined && position > 0) {
      this.video.currentTime = position;
    }
    void this.video.play().catch(() => {
      // Autoplay may be blocked until the user interacts; ignore.
    });
  }

  pause(): void {
    this.video?.pause();
  }

  seek(position: number): void {
    if (this.video) this.video.currentTime = position;
  }

  getCurrentTime(): number {
    return this.video?.currentTime ?? 0;
  }

  getDuration(): number {
    return this.video?.duration || 0;
  }

  isPlaying(): boolean {
    return this.video ? !this.video.paused && !this.video.ended : false;
  }

  destroy(): void {
    this.destroyed = true;
    this.video?.pause();
    this.video?.remove();
    this.video = null;
  }
}

// ---------------------------------------------------------------------------
// VK Video adapter (uses postMessage API)
// ---------------------------------------------------------------------------

class VKAdapter implements VideoPlayerAdapter {
  private options: PlayerAdapterOptions;
  private iframe: HTMLIFrameElement | null = null;
  private destroyed = false;
  private messageHandler: ((e: MessageEvent) => void) | null = null;

  constructor(options: PlayerAdapterOptions) {
    this.options = options;
    this.init();
  }

  private init() {
    const iframe = document.createElement("iframe");
    iframe.src = this.options.url;
    iframe.allow =
      "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    this.iframe = iframe;
    this.options.container.appendChild(iframe);

    this.messageHandler = (e: MessageEvent) => {
      if (this.destroyed) return;
      // VK may send messages as JSON strings or objects.
      let parsed: { type?: string } | null = null;
      if (typeof e.data === "string") {
        try {
          parsed = JSON.parse(e.data);
        } catch {
          return;
        }
      } else if (e.data && typeof e.data === "object") {
        parsed = e.data;
      }
      if (!parsed) return;
      const { type } = parsed;
      if (!type) return;

      switch (type) {
        case "ready":
          this.options.onReady?.();
          break;
        case "play":
          this.options.onStateChange?.(true);
          break;
        case "pause":
          this.options.onStateChange?.(false);
          break;
        case "ended":
          this.options.onEnded?.();
          break;
        case "error":
          this.options.onError?.("Ошибка плеера VK Video");
          break;
      }
    };
    window.addEventListener("message", this.messageHandler);
  }

  private send(command: string, params: Record<string, unknown> = {}) {
    if (!this.iframe?.contentWindow) return;
    this.iframe.contentWindow.postMessage(
      JSON.stringify({ type: command, data: params }),
      "*",
    );
  }

  play(position?: number): void {
    if (position !== undefined && position > 0) {
      this.send("seek", { time: position });
    }
    this.send("play");
  }

  pause(): void {
    this.send("pause");
  }

  seek(position: number): void {
    this.send("seek", { time: position });
  }

  getCurrentTime(): number {
    return 0;
  }

  getDuration(): number {
    return 0;
  }

  isPlaying(): boolean {
    return false;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    this.iframe?.remove();
    this.iframe = null;
  }
}
