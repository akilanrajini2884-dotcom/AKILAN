import { isNativeAndroid } from "./api-config.js";

function getPlugin() {
  if (!isNativeAndroid()) return null;
  try {
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    return plugins && plugins.NativeAudio ? plugins.NativeAudio : null;
  } catch {
    return null;
  }
}

export function isNativeAudioAvailable() {
  return Boolean(getPlugin());
}

export function canRouteTrackNatively(track) {
  if (!isNativeAudioAvailable() || !track) return false;
  // Official YouTube IFrame embeds always run foreground-only in WebView (no stream scraping).
  if (track.source === "youtube") return false;
  // Local IndexedDB blob URLs cannot be read directly by ExoPlayer across processes; route remote HTTPS audio URLs natively.
  if (track.source === "local") return false;
  return typeof track.streamUrl === "string" && track.streamUrl.startsWith("https://");
}

function serializeNativeTrack(track) {
  return {
    id: String(track.id || ""),
    title: String(track.title || "Akilan Music World"),
    artist: String(track.artist || "Akilan Music World"),
    album: String(track.album || "Akilan Music World"),
    artworkUrl: typeof track.artwork === "string" && track.artwork.startsWith("https://") ? track.artwork : "",
    streamUrl: String(track.streamUrl || ""),
    durationMs: Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration * 1000) : 0
  };
}

const listeners = {
  playbackStateChanged: new Set(),
  trackChanged: new Set()
};
let listenersBound = false;

function ensureNativeListeners() {
  if (listenersBound) return;
  const plugin = getPlugin();
  if (!plugin || typeof plugin.addListener !== "function") return;
  listenersBound = true;
  try {
    plugin.addListener("playbackStateChanged", (payload) => {
      for (const cb of listeners.playbackStateChanged) {
        try { cb(payload || {}); } catch { /* ignore */ }
      }
    });
    plugin.addListener("trackChanged", (payload) => {
      for (const cb of listeners.trackChanged) {
        try { cb(payload || {}); } catch { /* ignore */ }
      }
    });
  } catch {
    listenersBound = false;
  }
}

export function onNativePlaybackStateChanged(cb) {
  ensureNativeListeners();
  listeners.playbackStateChanged.add(cb);
  return () => listeners.playbackStateChanged.delete(cb);
}

export function onNativeTrackChanged(cb) {
  ensureNativeListeners();
  listeners.trackChanged.add(cb);
  return () => listeners.trackChanged.delete(cb);
}

export async function nativeLoadQueue(tracks, startIndex = 0) {
  const plugin = getPlugin();
  if (!plugin) return null;
  ensureNativeListeners();
  const payloadTracks = (Array.isArray(tracks) ? tracks : [])
    .filter(canRouteTrackNatively)
    .map(serializeNativeTrack);
  if (!payloadTracks.length) return null;
  const safeIndex = Math.max(0, Math.min(payloadTracks.length - 1, Number(startIndex) || 0));
  return plugin.loadQueue({ tracks: payloadTracks, startIndex: safeIndex });
}

export async function nativePlay() {
  const plugin = getPlugin();
  return plugin ? plugin.play() : null;
}

export async function nativePause() {
  const plugin = getPlugin();
  return plugin ? plugin.pause() : null;
}

export async function nativeNext() {
  const plugin = getPlugin();
  return plugin ? plugin.next() : null;
}

export async function nativePrevious() {
  const plugin = getPlugin();
  return plugin ? plugin.previous() : null;
}

export async function nativeSeekTo(positionMs) {
  const plugin = getPlugin();
  return plugin ? plugin.seekTo({ positionMs: Math.max(0, Math.round(Number(positionMs) || 0)) }) : null;
}

export async function nativeGetPlaybackState() {
  const plugin = getPlugin();
  return plugin ? plugin.getPlaybackState() : null;
}

export async function nativeCheckPermissions() {
  const plugin = getPlugin();
  if (!plugin) return { notifications: false, overlay: false };
  return plugin.checkPermissions();
}

export async function nativeRequestPermissions() {
  const plugin = getPlugin();
  if (!plugin) return { notifications: false, overlay: false };
  return plugin.requestPermissions();
}

export async function nativeShowMiniPlayer() {
  const plugin = getPlugin();
  return plugin ? plugin.showMiniPlayer() : null;
}

export async function nativeHideMiniPlayer() {
  const plugin = getPlugin();
  return plugin ? plugin.hideMiniPlayer() : null;
}
