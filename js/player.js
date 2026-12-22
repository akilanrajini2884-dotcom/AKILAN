import { state, emit, saveUiPreference } from "./store.js";
import { api } from "./api-client.js";
import { normalizeTrack, parseLrc, safeHttpsUrl, showToast } from "./utils.js";
import {
  canRouteTrackNatively, nativeLoadQueue, nativePlay, nativePause,
  nativeNext, nativePrevious, nativeSeekTo, onNativePlaybackStateChanged,
  onNativeTrackChanged, onNativePlaybackError
} from "./nativeAudioBridge.js";

const audio = new Audio();
audio.preload = "none";

let activeUsingNative = false;

const YT_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const PROGRESS_SYNC_INTERVAL_MS = 7000;

let playbackVersion = 0;
let lyricsAbort = null;
let ytApiPromise = null;
let ytPlayer = null;
let ytReady = false;
let ytPendingVideoId = "";
let ytPendingSeekSec = 0;
let ytMetadataLoadedForId = "";
let ytPollTimer = 0;
let lastProgressSentAt = 0;
let seekSyncTimer = 0;
let sleepIntervalId = 0;
let activeLocalId = "";
let userManuallyMuted = false;
let relatedFetchVersion = 0;
let isAppendingRelated = false;
let lastMediaPosUpdateAt = 0;
let wakeLockSentinel = null;
let tempSpeedActive = false;
let speedBeforeTemp = 1;

let callbacks = {
  openNowPlaying: () => {},
  showYoutubeError: () => {},
  hideYoutubeError: () => {},
  getYoutubeHost: () => null
};

export function configurePlayer(hooks) {
  callbacks = { ...callbacks, ...hooks };
}

function isYoutube(track) {
  return Boolean(track && track.source === "youtube" && YT_ID_PATTERN.test(track.videoId));
}

function ensureUnmutedIfAutomatic() {
  if (!Number.isFinite(state.volume) || state.volume <= 0) {
    state.volume = 1;
    saveUiPreference("pulse-volume", 1);
  }
  if (!userManuallyMuted) {
    state.muted = false;
    saveUiPreference("pulse-muted", false);
  }
}

function applyAudioVolume() {
  const safeVol = Number.isFinite(state.volume) && state.volume > 0 ? Math.min(1, state.volume) : 1;
  audio.volume = state.muted ? 0 : safeVol;
  audio.muted = Boolean(state.muted);
}

function applyYoutubeVolume() {
  if (!ytPlayer || !ytReady) return;
  const safeVol = Number.isFinite(state.volume) && state.volume > 0 ? Math.min(1, state.volume) : 1;
  try {
    if (state.muted) {
      ytPlayer.mute();
    } else {
      ytPlayer.unMute();
      ytPlayer.setVolume(Math.round(safeVol * 100));
    }
  } catch { /* ignore */ }
}

function applyPlaybackRateToActive() {
  audio.playbackRate = state.playbackRate;
  if (ytPlayer && ytReady && typeof ytPlayer.setPlaybackRate === "function") {
    try { ytPlayer.setPlaybackRate(state.playbackRate); } catch { /* ignore */ }
  }
}

function stopYtPolling() {
  if (ytPollTimer) {
    window.clearInterval(ytPollTimer);
    ytPollTimer = 0;
  }
}

function maybeSyncProgress(force = false, completed = false) {
  const track = state.currentTrack;
  if (!track || state.settings.history_paused) return;
  if (track.source === "local") return;
  const now = Date.now();
  if (!force && now - lastProgressSentAt < PROGRESS_SYNC_INTERVAL_MS) return;
  lastProgressSentAt = now;
  const progressSec = state.currentTime;
  const durationSec = state.duration || track.duration || 0;
  api.logHistory({ track, progressSec, durationSec, completed, keepalive: force }).catch(() => {});
}

export function flushProgressBeacon() {
  const track = state.currentTrack;
  if (!track || state.settings.history_paused || track.source === "local") return;
  const completed = state.duration > 0 && state.currentTime >= state.duration * 0.92;
  // Never overwrite previously saved resume progress with 0s on pagehide/switch while buffering
  if (state.currentTime <= 0 && !completed) return;
  api.beaconHistory({
    track,
    progressSec: state.currentTime,
    durationSec: state.duration || track.duration || 0,
    completed
  });
}

function updateActiveLyric(currentTime) {
  if (!state.syncedLyricLines.length) return;
  let nextIndex = -1;
  for (let i = 0; i < state.syncedLyricLines.length; i += 1) {
    if (state.syncedLyricLines[i].time > currentTime) break;
    nextIndex = i;
  }
  if (nextIndex !== state.activeLyricIndex) {
    state.activeLyricIndex = nextIndex;
    emit("lyric-active");
  }
}

function syncYoutubeMetadata() {
  if (!ytPlayer || !isYoutube(state.currentTrack) || typeof ytPlayer.getVideoData !== "function") return;
  try {
    const data = ytPlayer.getVideoData();
    if (!data || data.video_id !== state.currentTrack.videoId) return;
    if (ytMetadataLoadedForId === state.currentTrack.videoId) return;
    const fetchedTitle = typeof data.title === "string" ? data.title.trim() : "";
    const fetchedAuthor = typeof data.author === "string" ? data.author.trim() : "";
    if (!fetchedTitle) return;
    ytMetadataLoadedForId = state.currentTrack.videoId;
    if (state.currentTrack.title === "YouTube Track") {
      state.currentTrack = {
        ...state.currentTrack,
        title: fetchedTitle,
        artist: fetchedAuthor || "YouTube"
      };
      state.queue = state.queue.map((item) => item.id === state.currentTrack.id ? state.currentTrack : item);
      emit("track");
      loadLyrics(state.currentTrack);
      maybeSyncProgress(true, false);
    }
  } catch { /* ignore */ }
}

function startYtPolling() {
  stopYtPolling();
  ytPollTimer = window.setInterval(() => {
    if (!isYoutube(state.currentTrack) || !ytPlayer) {
      stopYtPolling();
      return;
    }
    try {
      const t = ytPlayer.getCurrentTime();
      const d = ytPlayer.getDuration();
      if (Number.isFinite(t) && t >= 0) state.currentTime = t;
      if (Number.isFinite(d) && d > 0) state.duration = d;
      syncYoutubeMetadata();
      updateActiveLyric(state.currentTime);
      emit("time");
      if (state.isPlaying) maybeSyncProgress(false, false);
    } catch { /* ignore */ }
  }, 500);
}

function pauseYoutube() {
  stopYtPolling();
  if (ytPlayer && ytReady && typeof ytPlayer.pauseVideo === "function") {
    try { ytPlayer.pauseVideo(); } catch { /* ignore */ }
  }
}

function loadYoutubeIframeApi() {
  if (window.YT && typeof window.YT.Player === "function") {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      ytApiPromise = null;
      reject(new Error(message));
    };
    const timer = window.setTimeout(() => fail("YouTube player took too long to load."), 10000);
    const prior = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prior === "function") {
        try { prior(); } catch { /* ignore */ }
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(window.YT);
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => fail("Could not load official YouTube player (check connection or blocker).");
      document.head.append(script);
    }
  });
  return ytApiPromise;
}

function handleYoutubeError(event) {
  if (!isYoutube(state.currentTrack)) return;
  stopYtPolling();
  state.isPlaying = false;
  state.ytHasError = true;
  state.playbackStatus = "";
  const code = event ? event.data : 0;
  let message = "This YouTube video couldn’t be played inside Akilan Music World.";
  if (code === 101 || code === 150) {
    message = "This video can’t be embedded in external apps (restricted by its owner). Open it directly on YouTube to listen.";
  } else if (code === 100) {
    message = "This YouTube video was removed or is set to private.";
  } else if (code === 2) {
    message = "Invalid YouTube video ID.";
  } else if (code === 5) {
    message = "This video couldn’t play in the embedded player.";
  }
  callbacks.showYoutubeError(state.currentTrack.videoId, message);
  emit("playback");
}

function handleYoutubeStateChange(event) {
  if (!isYoutube(state.currentTrack) || !window.YT || !window.YT.PlayerState) {
    try { event.target.pauseVideo(); } catch { /* ignore */ }
    return;
  }
  const s = event.data;
  const PS = window.YT.PlayerState;
  if (s === PS.PLAYING) {
    state.isPlaying = true;
    state.ytHasError = false;
    state.playbackStatus = "";
    callbacks.hideYoutubeError();
    try {
      const d = event.target.getDuration();
      if (Number.isFinite(d) && d > 0) state.duration = d;
    } catch { /* ignore */ }
    applyYoutubeVolume();
    applyPlaybackRateToActive();
    syncYoutubeMetadata();
    startYtPolling();
    syncWakeLock();
    emit("playback");
  } else if (s === PS.PAUSED) {
    state.isPlaying = false;
    stopYtPolling();
    releaseWakeLock();
    try {
      const t = event.target.getCurrentTime();
      if (Number.isFinite(t) && t >= 0) state.currentTime = t;
    } catch { /* ignore */ }
    if (state.playbackStatus === "Buffering…" || state.playbackStatus === "Loading YouTube player…") {
      state.playbackStatus = "";
    }
    maybeSyncProgress(true, false);
    emit("playback");
  } else if (s === PS.BUFFERING) {
    state.playbackStatus = "Buffering…";
    emit("playback");
  } else if (s === PS.ENDED) {
    state.isPlaying = false;
    stopYtPolling();
    releaseWakeLock();
    maybeSyncProgress(true, true);
    handleTrackEnded();
  }
}

async function startYoutube(track, version, resumeAt) {
  state.ytHasError = false;
  state.currentTime = resumeAt > 0 ? resumeAt : 0;
  state.duration = track.duration || 0;
  state.isPlaying = false;
  state.playbackStatus = "Loading YouTube player…";
  ytMetadataLoadedForId = "";
  ytPendingVideoId = track.videoId;
  ytPendingSeekSec = resumeAt > 0 ? resumeAt : 0;
  callbacks.hideYoutubeError();
  emit("playback");
  emit("time");

  try {
    const YT = await loadYoutubeIframeApi();
    if (version !== playbackVersion || !isYoutube(state.currentTrack) || state.currentTrack.videoId !== track.videoId) return;

    if (ytPlayer && ytReady) {
      ytPlayer.loadVideoById({
        videoId: track.videoId,
        startSeconds: ytPendingSeekSec > 0 ? Math.floor(ytPendingSeekSec) : 0
      });
      ytPendingSeekSec = 0;
      applyYoutubeVolume();
      applyPlaybackRateToActive();
      return;
    }

    const host = callbacks.getYoutubeHost();
    if (!host) throw new Error("YouTube player container unavailable.");

    const playerVars = {
      autoplay: 1,
      controls: 1,
      playsinline: 1,
      rel: 0,
      modestbranding: 1
    };
    if (ytPendingSeekSec > 0) playerVars.start = Math.floor(ytPendingSeekSec);
    if (location.protocol === "http:" || location.protocol === "https:") {
      playerVars.origin = location.origin;
    }

    ytPlayer = new YT.Player(host, {
      width: "100%",
      height: "100%",
      videoId: track.videoId,
      playerVars,
      events: {
        onReady: (ev) => {
          ytReady = true;
          if (!isYoutube(state.currentTrack)) {
            try { ev.target.pauseVideo(); } catch { /* ignore */ }
            return;
          }
          if (ytPendingVideoId && ytPendingVideoId !== track.videoId) {
            try {
              ev.target.loadVideoById({
                videoId: ytPendingVideoId,
                startSeconds: ytPendingSeekSec > 0 ? Math.floor(ytPendingSeekSec) : 0
              });
            } catch { /* ignore */ }
            ytPendingSeekSec = 0;
            return;
          }
          applyYoutubeVolume();
          applyPlaybackRateToActive();
          try { ev.target.playVideo(); } catch { /* ignore autoplay block */ }
          state.playbackStatus = "";
          emit("playback");
        },
        onStateChange: handleYoutubeStateChange,
        onError: handleYoutubeError
      }
    });
  } catch (error) {
    if (version !== playbackVersion) return;
    state.ytHasError = true;
    state.playbackStatus = "";
    callbacks.showYoutubeError(track.videoId, error.message || "Could not load YouTube player.");
    emit("playback");
  }
}

export function loadLyrics(track) {
  if (lyricsAbort) {
    lyricsAbort.abort();
    lyricsAbort = null;
  }
  state.lyrics = { plainLyrics: "", syncedLyrics: "" };
  state.syncedLyricLines = [];
  state.activeLyricIndex = -1;

  if (!track || track.source === "local") {
    state.lyricsLoading = false;
    emit("lyrics");
    return;
  }
  if (track.source === "youtube" && track.title === "YouTube Track") {
    state.lyricsLoading = false;
    emit("lyrics");
    return;
  }

  state.lyricsLoading = true;
  emit("lyrics");
  const controller = new AbortController();
  lyricsAbort = controller;
  const targetTrackId = track.id;

  api.lyrics(track, { signal: controller.signal }).then((res) => {
    if (controller.signal.aborted || !state.currentTrack || state.currentTrack.id !== targetTrackId) return;
    state.lyrics = {
      plainLyrics: typeof res.plainLyrics === "string" ? res.plainLyrics : "",
      syncedLyrics: typeof res.syncedLyrics === "string" ? res.syncedLyrics : ""
    };
    state.syncedLyricLines = parseLrc(state.lyrics.syncedLyrics);
    state.activeLyricIndex = -1;
    state.lyricsLoading = false;
    updateActiveLyric(state.currentTime);
    emit("lyrics");
  }).catch(() => {
    if (controller.signal.aborted || !state.currentTrack || state.currentTrack.id !== targetTrackId) return;
    state.lyricsLoading = false;
    emit("lyrics");
  });
}

export function getLyricCardPayload() {
  if (!state.currentTrack) return null;
  if (state.syncedLyricLines.length) {
    return {
      track: state.currentTrack,
      lines: state.syncedLyricLines.map((line) => line.text),
      isSynced: true,
      activeIndex: state.activeLyricIndex
    };
  }
  const plainLines = String(state.lyrics.plainLyrics || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (plainLines.length) {
    return {
      track: state.currentTrack,
      lines: plainLines,
      isSynced: false,
      activeIndex: -1
    };
  }
  return null;
}

function releaseLocalIfUnused(nextLocalId) {
  if (activeLocalId && activeLocalId !== nextLocalId && window.PulseLocalLibrary) {
    window.PulseLocalLibrary.releaseAudioUrl(activeLocalId);
    activeLocalId = "";
  }
}

async function populateRelatedQueue(track, fallbackList = [], { appendOnly = false, limit = 16 } = {}) {
  if (!track || track.source === "local") return [];
  const version = appendOnly ? relatedFetchVersion : ++relatedFetchVersion;
  const fallbackCandidates = (Array.isArray(fallbackList) ? fallbackList : [])
    .map(normalizeTrack)
    .filter((t) => t && t.id !== track.id && state.reactions.get(t.id) !== "dislike");

  const excludeIds = appendOnly
    ? state.queue.map((q) => q.id)
    : [track.id];

  let relatedTracks = [];
  try {
    const res = await api.related(track, limit, { excludeIds });
    relatedTracks = (res && Array.isArray(res.related) ? res.related : [])
      .map(normalizeTrack)
      .filter((t) => t && t.id !== track.id && state.reactions.get(t.id) !== "dislike");
  } catch {
    relatedTracks = [];
  }

  if (version !== relatedFetchVersion || !state.currentTrack) return [];

  // Keep Related tab synced automatically whenever fresh suggestions arrive
  if (!appendOnly && relatedTracks.length) {
    state.relatedTracks = relatedTracks;
    state.relatedForTrackId = track.id;
    state.relatedLoading = false;
    emit("related");
  }

  // Fallback to remaining current search/context list if /api/related returned empty or failed
  const merged = relatedTracks.length ? relatedTracks : fallbackCandidates;
  if (!merged.length) return [];

  const existingIds = new Set(appendOnly ? state.queue.map((q) => q.id) : [state.currentTrack.id]);
  const additions = [];
  for (const item of merged) {
    if (existingIds.has(item.id)) continue;
    existingIds.add(item.id);
    additions.push(item);
  }
  if (!additions.length) return [];

  if (appendOnly) {
    state.queue.push(...additions);
  } else {
    // Keep the currently playing track at index 0 followed by freshly populated related tracks
    state.queue = [state.currentTrack, ...additions];
    state.queueIndex = 0;
  }
  emit("queue");
  return additions;
}

export async function loadRelatedForCurrentTrack(force = false) {
  const track = state.currentTrack;
  if (!track || track.source === "local") {
    state.relatedTracks = [];
    state.relatedForTrackId = "";
    state.relatedLoading = false;
    emit("related");
    return [];
  }
  if (!force && state.relatedForTrackId === track.id && state.relatedTracks.length) {
    return state.relatedTracks;
  }
  state.relatedLoading = true;
  state.relatedForTrackId = track.id;
  emit("related");
  try {
    const res = await api.related(track, 18, { excludeIds: [track.id] });
    if (!state.currentTrack || state.currentTrack.id !== track.id) return [];
    state.relatedTracks = (res && Array.isArray(res.related) ? res.related : [])
      .map(normalizeTrack)
      .filter((t) => t && t.id !== track.id && state.reactions.get(t.id) !== "dislike");
    return state.relatedTracks;
  } catch {
    if (state.currentTrack && state.currentTrack.id === track.id) state.relatedTracks = [];
    return [];
  } finally {
    if (state.currentTrack && state.currentTrack.id === track.id) {
      state.relatedLoading = false;
      emit("related");
    }
  }
}

export async function startSongRadio(rawTrack) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  showToast(`Starting ${track.title} Radio…`, "info", 2200);
  state.settings.autoplay_enabled = true;
  await playTrack(track, [track], { autoQueueRelated: true, openModal: true });
  await populateRelatedQueue(track, [], { appendOnly: false, limit: 18 });
}

async function maybeReplenishQueue() {
  if (isAppendingRelated || !state.settings.autoplay_enabled || !state.currentTrack) return;
  if (state.currentTrack.source === "local") return;
  const remaining = state.queue.length - 1 - state.queueIndex;
  // Auto-append fresh related songs whenever fewer than 2 songs remain in queue
  if (remaining >= 2) return;
  isAppendingRelated = true;
  try {
    await populateRelatedQueue(state.currentTrack, [], { appendOnly: true, limit: 15 });
  } finally {
    isAppendingRelated = false;
  }
}

export async function playTrack(rawTrack, queueList = null, { resumeAt = 0, openModal = false, autoQueueRelated = false } = {}) {
  const track = normalizeTrack(rawTrack);
  if (!track) {
    showToast("This track has an invalid source and cannot be played.", "error");
    return;
  }

  // Save previous track progress before switching
  if (state.currentTrack && state.currentTrack.id !== track.id) {
    flushProgressBeacon();
  }

  // Ensure playback starts unmuted unless the user explicitly clicked mute during this session
  ensureUnmutedIfAutomatic();
  emit("volume");

  const contextList = Array.isArray(queueList) ? queueList.map(normalizeTrack).filter(Boolean) : [];
  if (autoQueueRelated && track.source !== "local") {
    // Start immediately with fallback context list so Next works even before /api/related finishes
    const others = contextList.filter((t) => t.id !== track.id && state.reactions.get(t.id) !== "dislike");
    state.queue = [track, ...others];
    state.queueIndex = 0;
  } else if (contextList.length) {
    const idx = contextList.findIndex((t) => t.id === track.id);
    if (idx >= 0) {
      state.queue = contextList;
      state.queueIndex = idx;
    } else {
      state.queue = [track, ...contextList];
      state.queueIndex = 0;
    }
  } else if (state.queue.some((t) => t.id === track.id)) {
    state.queueIndex = state.queue.findIndex((t) => t.id === track.id);
  } else {
    state.queue = [track, ...state.queue];
    state.queueIndex = 0;
  }

  const version = ++playbackVersion;
  window.clearTimeout(seekSyncTimer);
  seekSyncTimer = 0;
  state.currentTrack = track;
  state.ytHasError = false;
  state.currentTime = resumeAt > 0 ? resumeAt : 0;
  state.duration = track.duration || 0;
  lastProgressSentAt = 0;

  // Stop HTML5 Audio cleanly
  audio.pause();
  audio.removeAttribute("src");
  audio.load();

  if (window.PulseLyricCard) window.PulseLyricCard.close();

  // Log initial play (skip placeholder pasted YT titles until metadata arrives)
  if (!(track.source === "youtube" && track.title === "YouTube Track") && track.source !== "local") {
    maybeSyncProgress(true, false);
  }

  // Immediately populate Up Next queue & Related tab with related Tamil songs
  if (autoQueueRelated && state.settings.autoplay_enabled && track.source !== "local" &&
      !(track.source === "youtube" && track.title === "YouTube Track")) {
    populateRelatedQueue(track, contextList, { appendOnly: false, limit: 16 });
  } else {
    if (track.source !== "local" && !(track.source === "youtube" && track.title === "YouTube Track")) {
      loadRelatedForCurrentTrack(false);
    }
    maybeReplenishQueue();
  }

  if (isYoutube(track)) {
    if (activeUsingNative) {
      activeUsingNative = false;
      nativePause().catch(() => {});
    }
    releaseLocalIfUnused("");
    emit("track");
    emit("queue");
    loadLyrics(track);
    if (openModal) callbacks.openNowPlaying("player");
    else if (!state.nowPlayingOpen) callbacks.openNowPlaying("player");
    await startYoutube(track, version, resumeAt);
    return;
  }

  // Non-YouTube track: stop YouTube immediately
  pauseYoutube();
  callbacks.hideYoutubeError();

  // Route HTTPS audio tracks through native Android Media3 foreground service when inside Capacitor APK
  if (canRouteTrackNatively(track)) {
    releaseLocalIfUnused("");
    activeUsingNative = true;
    emit("track");
    emit("queue");
    loadLyrics(track);
    if (openModal) callbacks.openNowPlaying("player");
    state.playbackStatus = "Starting native player…";
    state.isPlaying = false;
    emit("playback");
    try {
      const nativeQueue = state.queue.filter(canRouteTrackNatively);
      const startIdx = Math.max(0, nativeQueue.findIndex((t) => t.id === track.id));
      await nativeLoadQueue(nativeQueue, startIdx);
      if (resumeAt > 0 && Number.isFinite(resumeAt)) {
        await nativeSeekTo(resumeAt * 1000);
      }
      await nativePlay();
      if (version === playbackVersion) {
        state.isPlaying = true;
        state.playbackStatus = "";
        emit("playback");
      }
      return;
    } catch (err) {
      activeUsingNative = false;
      console.error("Native Media3 playback failed:", err && err.message);
      if (version === playbackVersion) {
        state.isPlaying = false;
        state.playbackStatus = (err && err.message) || "Couldn’t start native playback. Try another track.";
        emit("playback");
      }
      return;
    }
  } else if (activeUsingNative) {
    activeUsingNative = false;
    nativePause().catch(() => {});
  }

  updateMediaSession(track);
  emit("track");
  emit("queue");
  loadLyrics(track);
  if (openModal) callbacks.openNowPlaying("player");

  state.playbackStatus = "Loading track…";
  state.isPlaying = false;
  emit("playback");

  let srcUrl = track.streamUrl;
  if (track.source === "local") {
    if (!window.PulseLocalLibrary) {
      state.playbackStatus = "Local library is unavailable.";
      emit("playback");
      return;
    }
    try {
      srcUrl = await window.PulseLocalLibrary.getAudioUrl(track.localId);
    } catch (error) {
      if (version === playbackVersion) {
        state.playbackStatus = error.message || "Local audio could not be opened.";
        emit("playback");
      }
      return;
    }
    if (version !== playbackVersion) {
      if (!state.currentTrack || state.currentTrack.localId !== track.localId) {
        window.PulseLocalLibrary.releaseAudioUrl(track.localId);
      }
      return;
    }
    releaseLocalIfUnused(track.localId);
    activeLocalId = track.localId;
  } else {
    releaseLocalIfUnused("");
    srcUrl = safeHttpsUrl(srcUrl);
    if (!srcUrl) {
      state.playbackStatus = "This track stream URL is invalid.";
      emit("playback");
      return;
    }
  }

  audio.src = srcUrl;
  applyAudioVolume();
  applyPlaybackRateToActive();
  updateMediaSession(track);
  audio.load();

  if (resumeAt > 0 && Number.isFinite(resumeAt)) {
    const onMeta = () => {
      if (version === playbackVersion && Number.isFinite(audio.duration) && resumeAt < audio.duration - 2) {
        try { audio.currentTime = resumeAt; } catch { /* ignore */ }
      }
    };
    audio.addEventListener("loadedmetadata", onMeta, { once: true });
  }

  try {
    await audio.play();
    if (version === playbackVersion) {
      state.isPlaying = true;
      state.playbackStatus = "";
      emit("playback");
    }
  } catch (error) {
    if (version !== playbackVersion || error.name === "AbortError") return;
    state.isPlaying = false;
    state.playbackStatus = error.name === "NotAllowedError"
      ? "Tap Play to start playback."
      : "Couldn’t start playback. Try another track.";
    emit("playback");
  }
}

export async function togglePlay() {
  if (!state.currentTrack) return;
  if (!state.isPlaying) {
    ensureUnmutedIfAutomatic();
    emit("volume");
  }
  if (isYoutube(state.currentTrack)) {
    if (state.ytHasError) return;
    if (!ytPlayer || !ytReady) {
      startYoutube(state.currentTrack, playbackVersion, state.currentTime);
      return;
    }
    try {
      if (state.isPlaying) ytPlayer.pauseVideo();
      else {
        applyYoutubeVolume();
        ytPlayer.playVideo();
      }
    } catch {
      showToast("Use the YouTube player controls to play or pause.", "info");
    }
    return;
  }

  if (activeUsingNative) {
    try {
      if (state.isPlaying) await nativePause();
      else await nativePlay();
    } catch { /* ignore */ }
    return;
  }

  if (!audio.paused) {
    audio.pause();
    return;
  }
  if (!audio.currentSrc) {
    await playTrack(state.currentTrack, state.queue, { resumeAt: state.currentTime });
    return;
  }
  try {
    applyAudioVolume();
    await audio.play();
    state.playbackStatus = "";
    emit("playback");
  } catch (error) {
    if (error.name !== "AbortError") {
      state.playbackStatus = "Couldn’t resume playback.";
      emit("playback");
    }
  }
}

function scheduleSeekSync() {
  window.clearTimeout(seekSyncTimer);
  seekSyncTimer = window.setTimeout(() => {
    seekSyncTimer = 0;
    maybeSyncProgress(true, false);
  }, 600);
}

export function seekTo(seconds) {
  if (!state.currentTrack || !Number.isFinite(seconds)) return;
  const maxDur = state.duration || state.currentTrack.duration || 0;
  const target = maxDur > 0 ? Math.min(maxDur, Math.max(0, seconds)) : Math.max(0, seconds);
  state.currentTime = target;
  if (isYoutube(state.currentTrack)) {
    if (ytPlayer && ytReady && typeof ytPlayer.seekTo === "function") {
      try { ytPlayer.seekTo(target, true); } catch { /* ignore */ }
    }
  } else if (activeUsingNative) {
    nativeSeekTo(target * 1000).catch(() => {});
  } else if (audio.currentSrc) {
    try { audio.currentTime = target; } catch { /* ignore */ }
  }
  updateActiveLyric(target);
  updateMediaSessionPosition(true);
  emit("time");
  scheduleSeekSync();
}

export function seekBy(deltaSeconds) {
  seekTo(state.currentTime + deltaSeconds);
}

export function setVolume(val) {
  const next = Math.min(1, Math.max(0, Number(val)));
  if (!Number.isFinite(next)) return;
  state.volume = next;
  if (next > 0) {
    state.muted = false;
    userManuallyMuted = false;
  } else {
    state.muted = true;
    userManuallyMuted = true;
  }
  saveUiPreference("pulse-volume", next > 0 ? next : 1);
  saveUiPreference("pulse-muted", state.muted);
  applyAudioVolume();
  applyYoutubeVolume();
  emit("volume");
}

export function toggleMute() {
  state.muted = !state.muted;
  userManuallyMuted = state.muted;
  if (!state.muted && (!Number.isFinite(state.volume) || state.volume <= 0)) {
    state.volume = 1;
    saveUiPreference("pulse-volume", 1);
  }
  saveUiPreference("pulse-muted", state.muted);
  applyAudioVolume();
  applyYoutubeVolume();
  emit("volume");
}

export function setPlaybackRate(rate, persist = true) {
  const num = Number(rate);
  if (!Number.isFinite(num) || num < 0.25 || num > 3) return;
  tempSpeedActive = false;
  state.playbackRate = num;
  if (persist) state.settings.default_speed = num;
  applyPlaybackRateToActive();
  updateMediaSessionPosition(true);
  emit("settings");
  if (persist) {
    api.updateSettings({ default_speed: num }).catch(() => {});
  }
}

export function setTempSpeedActive(active) {
  if (!state.currentTrack) return false;
  if (active) {
    if (tempSpeedActive) return true;
    speedBeforeTemp = Number.isFinite(state.playbackRate) && state.playbackRate > 0 ? state.playbackRate : 1;
    tempSpeedActive = true;
    state.playbackRate = 2;
    applyPlaybackRateToActive();
    updateMediaSessionPosition(true);
    return true;
  }
  if (!tempSpeedActive) return false;
  tempSpeedActive = false;
  state.playbackRate = speedBeforeTemp;
  applyPlaybackRateToActive();
  updateMediaSessionPosition(true);
  return true;
}

export async function syncWakeLock() {
  const shouldHold = Boolean(
    isYoutube(state.currentTrack) &&
    state.isPlaying &&
    state.nowPlayingOpen &&
    document.visibilityState === "visible"
  );
  if (!shouldHold) {
    await releaseWakeLock();
    return;
  }
  if (wakeLockSentinel && !wakeLockSentinel.released) return;
  if (typeof navigator === "undefined" || !("wakeLock" in navigator) || !navigator.wakeLock) return;
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    wakeLockSentinel = sentinel;
    sentinel.addEventListener("release", () => {
      if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
    });
  } catch {
    // Ignore NotSupportedError / NotAllowedError gracefully
  }
}

export async function releaseWakeLock() {
  if (!wakeLockSentinel) return;
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  try {
    if (!sentinel.released) await sentinel.release();
  } catch { /* ignore */ }
}

export function setSleepTimer(minutes) {
  window.clearInterval(sleepIntervalId);
  sleepIntervalId = 0;
  const mins = Number(minutes) || 0;
  state.sleepMinutes = mins;
  if (mins <= 0) {
    state.sleepEndsAt = 0;
    emit("sleep");
    return;
  }
  state.sleepEndsAt = Date.now() + mins * 60 * 1000;
  emit("sleep");
  sleepIntervalId = window.setInterval(() => {
    const remaining = Math.max(0, state.sleepEndsAt - Date.now());
    if (remaining <= 0) {
      window.clearInterval(sleepIntervalId);
      sleepIntervalId = 0;
      state.sleepEndsAt = 0;
      state.sleepMinutes = 0;
      audio.pause();
      pauseYoutube();
      if (activeUsingNative) nativePause().catch(() => {});
      state.isPlaying = false;
      showToast("Sleep timer ended — playback paused.", "info");
      emit("sleep");
      emit("playback");
      return;
    }
    emit("sleep");
  }, 1000);
}

// --- Queue controls ---
export function playNextInQueue(rawTrack) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  if (!state.currentTrack) {
    playTrack(track, [track]);
    return;
  }
  const existingIdx = state.queue.findIndex((t) => t.id === track.id);
  if (existingIdx === state.queueIndex) {
    showToast("This track is already playing.", "info");
    return;
  }
  if (existingIdx >= 0) {
    state.queue.splice(existingIdx, 1);
    if (existingIdx < state.queueIndex) state.queueIndex -= 1;
  }
  state.queue.splice(state.queueIndex + 1, 0, track);
  emit("queue");
  showToast(`Playing next: ${track.title}`, "success");
}

export function addToQueue(rawTrack) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  if (!state.currentTrack) {
    playTrack(track, [track]);
    return;
  }
  if (state.queue.some((t) => t.id === track.id)) {
    showToast("Already in Up Next queue.", "info");
    return;
  }
  state.queue.push(track);
  emit("queue");
  showToast(`Added to queue: ${track.title}`, "success");
}

export function removeFromQueue(index) {
  if (index < 0 || index >= state.queue.length) return;
  if (index === state.queueIndex) {
    showToast("Switch tracks before removing the currently playing song.", "info");
    return;
  }
  state.queue.splice(index, 1);
  if (index < state.queueIndex) state.queueIndex -= 1;
  emit("queue");
}

export function moveQueueItem(fromIndex, toIndex) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 ||
      fromIndex >= state.queue.length || toIndex >= state.queue.length) return;
  const currentId = state.currentTrack ? state.currentTrack.id : null;
  const [moved] = state.queue.splice(fromIndex, 1);
  state.queue.splice(toIndex, 0, moved);
  if (currentId) {
    state.queueIndex = state.queue.findIndex((t) => t.id === currentId);
  }
  emit("queue");
}

export function clearUpcomingQueue() {
  if (!state.currentTrack) {
    state.queue = [];
    state.queueIndex = -1;
  } else {
    state.queue = [state.currentTrack];
    state.queueIndex = 0;
  }
  emit("queue");
}

export function toggleShuffle() {
  state.shuffle = !state.shuffle;
  emit("queue");
  showToast(state.shuffle ? "Shuffle on" : "Shuffle off", "info", 1800);
}

export function cycleRepeat() {
  state.repeat = state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
  emit("queue");
  const label = state.repeat === "off" ? "Repeat off" : state.repeat === "all" ? "Repeat all" : "Repeat one";
  showToast(label, "info", 1800);
}

async function fetchAutoplayNext() {
  const track = state.currentTrack;
  if (!track || track.source === "local") return false;
  try {
    const added = await populateRelatedQueue(track, [], { appendOnly: true });
    if (!added.length) return false;
    const isHidden = typeof document !== "undefined" && document.hidden;
    const target = isHidden
      ? (added.find((t) => !isYoutube(t)) || null)
      : added[0];
    if (!target) return false;
    await playTrack(target, state.queue);
    return true;
  } catch {
    return false;
  }
}

function findNextBackgroundSafeIndex(fromIndex) {
  for (let i = fromIndex + 1; i < state.queue.length; i += 1) {
    if (!isYoutube(state.queue[i])) return i;
  }
  if (state.repeat === "all") {
    for (let i = 0; i <= fromIndex && i < state.queue.length; i += 1) {
      if (!isYoutube(state.queue[i])) return i;
    }
  }
  return -1;
}

export async function playBgSafeFromQueueOrFallback() {
  // 1. Check current queue for next non-YouTube track
  const qIdx = findNextBackgroundSafeIndex(state.queueIndex);
  if (qIdx >= 0 && state.queue[qIdx]) {
    await playTrack(state.queue[qIdx], state.queue);
    return true;
  }
  // 2. Fallback to any background-safe track from queue, trending, home, or My Music
  const pools = [
    state.queue,
    state.trending,
    state.homeData && state.homeData.trending,
    state.homeData && state.homeData.recentlyPlayed,
    state.localTracks
  ];
  for (const list of pools) {
    if (!Array.isArray(list)) continue;
    const match = list.find((t) => t && !isYoutube(t));
    if (match) {
      await playTrack(match, list.filter((t) => t && !isYoutube(t)), { autoQueueRelated: true });
      return true;
    }
  }
  showToast("No BG-safe track loaded yet — open Explore or My Music to pick one.", "info", 3200);
  return false;
}

export async function playNext({ fromBackgroundEnd = false } = {}) {
  if (!state.queue.length) return;
  if (activeUsingNative && !fromBackgroundEnd) {
    try {
      await nativeNext();
      return;
    } catch { /* fallback to queue logic */ }
  }
  const skipYoutube = Boolean(fromBackgroundEnd || (typeof document !== "undefined" && document.hidden));

  if (state.repeat === "one" && state.currentTrack && !(skipYoutube && isYoutube(state.currentTrack))) {
    seekTo(0);
    if (!state.isPlaying) togglePlay();
    return;
  }
  if (state.shuffle && state.queue.length > 1) {
    const others = state.queue
      .map((t, i) => ({ t, i }))
      .filter(({ t, i }) => i !== state.queueIndex && (!skipYoutube || !isYoutube(t)));
    if (others.length) {
      const nextIdx = others[Math.floor(Math.random() * others.length)].i;
      await playTrack(state.queue[nextIdx], state.queue);
      return;
    }
  }
  if (skipYoutube) {
    const bgIdx = findNextBackgroundSafeIndex(state.queueIndex);
    if (bgIdx >= 0) {
      await playTrack(state.queue[bgIdx], state.queue);
      return;
    }
  } else if (state.queueIndex >= 0 && state.queueIndex < state.queue.length - 1) {
    await playTrack(state.queue[state.queueIndex + 1], state.queue);
    return;
  } else if (state.repeat === "all" && state.queue.length) {
    await playTrack(state.queue[0], state.queue);
    return;
  }
  if (state.settings.autoplay_enabled) {
    const started = await fetchAutoplayNext();
    if (started) return;
  }
  state.isPlaying = false;
  emit("playback");
}

export async function playPrevious() {
  if (!state.currentTrack) return;
  if (state.currentTime > 3) {
    seekTo(0);
    return;
  }
  if (activeUsingNative) {
    try {
      await nativePrevious();
      return;
    } catch { /* fallback to queue logic */ }
  }
  if (state.queueIndex > 0) {
    await playTrack(state.queue[state.queueIndex - 1], state.queue);
  } else if (state.repeat === "all" && state.queue.length > 1) {
    await playTrack(state.queue[state.queue.length - 1], state.queue);
  } else {
    seekTo(0);
  }
}

async function handleTrackEnded() {
  const fromBg = typeof document !== "undefined" && document.hidden;
  if (state.repeat === "one" && state.currentTrack && !(fromBg && isYoutube(state.currentTrack))) {
    seekTo(0);
    if (isYoutube(state.currentTrack) && ytPlayer && ytReady) {
      try { ytPlayer.playVideo(); } catch { /* ignore */ }
    } else {
      audio.play().catch(() => {});
    }
    return;
  }
  await playNext({ fromBackgroundEnd: fromBg });
}

export function clearCurrentIfLocalDeleted(localId) {
  if (state.currentTrack && state.currentTrack.localId === localId) {
    playbackVersion += 1;
    window.clearTimeout(seekSyncTimer);
    seekSyncTimer = 0;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (activeUsingNative) {
      activeUsingNative = false;
      nativePause().catch(() => {});
    }
    releaseLocalIfUnused("");
    state.currentTrack = null;
    state.isPlaying = false;
    state.currentTime = 0;
    state.duration = 0;
    state.playbackStatus = "";
    state.lyrics = { plainLyrics: "", syncedLyrics: "" };
    state.syncedLyricLines = [];
    state.activeLyricIndex = -1;
    if (window.PulseLyricCard) window.PulseLyricCard.close();
    emit("track");
    emit("playback");
    emit("lyrics");
    emit("time");
  }
  state.queue = state.queue.filter((t) => t.localId !== localId);
  state.queueIndex = state.currentTrack ? state.queue.findIndex((t) => t.id === state.currentTrack.id) : -1;
  emit("queue");
}

function updateMediaSession(track) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    if (!track || track.source === "youtube") {
      navigator.mediaSession.playbackState = !track ? "none" : (state.isPlaying ? "playing" : "paused");
      return;
    }
    const artwork = [];
    const safeArt = safeHttpsUrl(track.artwork);
    if (safeArt) {
      artwork.push({ src: safeArt, sizes: "512x512", type: "image/jpeg" });
      artwork.push({ src: safeArt, sizes: "256x256", type: "image/jpeg" });
    }
    artwork.push({ src: "./assets/icons/icon-192.png", sizes: "192x192", type: "image/png" });
    artwork.push({ src: "./assets/icons/icon-512.png", sizes: "512x512", type: "image/png" });
    if (typeof window.MediaMetadata === "function") {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: track.title || "Akilan Music World",
        artist: track.artist || "Akilan Music World",
        album: track.album || "Akilan Music World",
        artwork
      });
    }
    navigator.mediaSession.playbackState = state.isPlaying ? "playing" : "paused";
    updateMediaSessionPosition(true);
  } catch { /* ignore unsupported Media Session edge cases */ }
}

function updateMediaSessionPosition(force = false) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (typeof navigator.mediaSession.setPositionState !== "function") return;
  if (!state.currentTrack || isYoutube(state.currentTrack)) return;
  const now = Date.now();
  if (!force && now - lastMediaPosUpdateAt < 1000) return;
  const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (state.duration || 0);
  const pos = Number.isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : (state.currentTime || 0);
  const rate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
  if (dur <= 0) return;
  lastMediaPosUpdateAt = now;
  try {
    navigator.mediaSession.setPositionState({
      duration: dur,
      playbackRate: rate,
      position: Math.min(dur, Math.max(0, pos))
    });
  } catch { /* ignore invalid range or browser quirks */ }
}

function initMediaSessionHandlers() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const bind = (action, handler) => {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* ignore */ }
  };
  bind("play", () => {
    if (!state.isPlaying && state.currentTrack) togglePlay();
  });
  bind("pause", () => {
    if (state.isPlaying && state.currentTrack) togglePlay();
  });
  bind("previoustrack", () => {
    if (state.currentTrack) playPrevious();
  });
  bind("nexttrack", () => {
    if (state.currentTrack) playNext();
  });
  bind("stop", () => {
    if (!state.currentTrack) return;
    if (isYoutube(state.currentTrack)) {
      pauseYoutube();
    } else {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* ignore */ }
    }
    state.isPlaying = false;
    state.currentTime = 0;
    updateMediaSession(state.currentTrack);
    emit("playback");
    emit("time");
  });
  bind("seekbackward", (details) => {
    if (!state.currentTrack) return;
    const offset = details && Number.isFinite(details.seekOffset) && details.seekOffset > 0 ? details.seekOffset : 10;
    seekBy(-offset);
  });
  bind("seekforward", (details) => {
    if (!state.currentTrack) return;
    const offset = details && Number.isFinite(details.seekOffset) && details.seekOffset > 0 ? details.seekOffset : 10;
    seekBy(offset);
  });
  bind("seekto", (details) => {
    if (!state.currentTrack || !details || !Number.isFinite(details.seekTime)) return;
    if (details.fastSeek && !isYoutube(state.currentTrack) && typeof audio.fastSeek === "function") {
      try {
        audio.fastSeek(details.seekTime);
        state.currentTime = audio.currentTime;
        updateActiveLyric(state.currentTime);
        updateMediaSessionPosition(true);
        emit("time");
        scheduleSeekSync();
        return;
      } catch { /* fallback to seekTo */ }
    }
    seekTo(details.seekTime);
  });
}

initMediaSessionHandlers();

// Sync state events emitted from native Android Media3 foreground service
onNativePlaybackStateChanged((payload) => {
  if (!activeUsingNative) return;
  if (typeof payload.isPlaying === "boolean") state.isPlaying = payload.isPlaying;
  if (Number.isFinite(payload.positionMs) && payload.positionMs >= 0) {
    state.currentTime = payload.positionMs / 1000;
  }
  if (Number.isFinite(payload.durationMs) && payload.durationMs > 0) {
    state.duration = payload.durationMs / 1000;
  }
  updateActiveLyric(state.currentTime);
  emit("playback");
  emit("time");
  if (state.isPlaying) maybeSyncProgress(false, false);
});

onNativeTrackChanged((payload) => {
  if (!activeUsingNative || !payload || !payload.id) return;
  const matchIdx = state.queue.findIndex((t) => t.id === payload.id);
  if (matchIdx >= 0) {
    state.queueIndex = matchIdx;
    state.currentTrack = state.queue[matchIdx];
    loadLyrics(state.currentTrack);
    emit("track");
    emit("queue");
  }
});

onNativePlaybackError((payload) => {
  if (!activeUsingNative) return;
  state.isPlaying = false;
  state.playbackStatus = (payload && payload.message) || "Could not play this audio track.";
  emit("playback");
  showToast(state.playbackStatus, "error", 3600);
});

document.addEventListener("visibilitychange", () => {
  // Never pause HTML5 audio on backgrounding; only re-acquire screen Wake Lock for foreground YouTube playback.
  if (document.visibilityState === "visible") {
    syncWakeLock();
  } else {
    releaseWakeLock();
  }
});

// --- HTML5 Audio event wiring ---
audio.addEventListener("timeupdate", () => {
  if (isYoutube(state.currentTrack)) return;
  state.currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  updateActiveLyric(state.currentTime);
  updateMediaSessionPosition(false);
  emit("time");
  if (!audio.paused) maybeSyncProgress(false, false);
});

audio.addEventListener("loadedmetadata", () => {
  if (isYoutube(state.currentTrack)) return;
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  updateMediaSessionPosition(true);
  emit("time");
});

audio.addEventListener("durationchange", () => {
  if (isYoutube(state.currentTrack)) return;
  if (Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration;
  updateMediaSessionPosition(true);
  emit("time");
});

audio.addEventListener("play", () => {
  if (isYoutube(state.currentTrack)) return;
  state.isPlaying = true;
  releaseWakeLock();
  updateMediaSession(state.currentTrack);
  emit("playback");
});

audio.addEventListener("playing", () => {
  if (isYoutube(state.currentTrack)) return;
  state.isPlaying = true;
  state.playbackStatus = "";
  updateMediaSession(state.currentTrack);
  emit("playback");
});

audio.addEventListener("pause", () => {
  if (isYoutube(state.currentTrack)) return;
  state.isPlaying = false;
  if (state.playbackStatus === "Buffering…" || state.playbackStatus === "Loading track…") {
    state.playbackStatus = "";
  }
  updateMediaSession(state.currentTrack);
  maybeSyncProgress(true, false);
  emit("playback");
});

audio.addEventListener("waiting", () => {
  if (!isYoutube(state.currentTrack) && state.currentTrack && audio.getAttribute("src") && !audio.paused) {
    state.playbackStatus = "Buffering…";
    emit("playback");
  }
});

audio.addEventListener("ended", () => {
  if (isYoutube(state.currentTrack)) return;
  state.isPlaying = false;
  maybeSyncProgress(true, true);
  handleTrackEnded();
});

audio.addEventListener("error", () => {
  if (!isYoutube(state.currentTrack) && state.currentTrack && audio.getAttribute("src")) {
    state.isPlaying = false;
    state.playbackStatus = "This audio couldn’t be played. Try another track.";
    emit("playback");
  }
});
