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
  if (typeof track.streamUrl !== "string") return false;
  const trimmed = track.streamUrl.trim();
  // Route ALL BG Full (Audius HTTPS + native My Music content://) and direct HTTPS tracks through Media3 ExoPlayer.
  return trimmed.startsWith("https://") || trimmed.startsWith("content://");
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
  trackChanged: new Set(),
  playbackError: new Set()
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
    plugin.addListener("playbackError", (payload) => {
      for (const cb of listeners.playbackError) {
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

export function onNativePlaybackError(cb) {
  ensureNativeListeners();
  listeners.playbackError.add(cb);
  return () => listeners.playbackError.delete(cb);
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

export async function nativeImportLocalAudio() {
  const plugin = getPlugin();
  if (!plugin || typeof plugin.importLocalAudio !== "function") {
    throw new Error("Native audio picker is unavailable on this platform.");
  }
  return plugin.importLocalAudio();
}

export async function nativeReleaseLocalAudioPermission(uri) {
  const plugin = getPlugin();
  if (!plugin || typeof plugin.releaseLocalAudioPermission !== "function") return null;
  if (typeof uri !== "string" || !uri.startsWith("content://")) return null;
  try {
    return await plugin.releaseLocalAudioPermission({ uri });
  } catch {
    return null;
  }
}
