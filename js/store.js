const listeners = new Set();

export const state = {
  view: "home",
  libraryTab: "likes",
  sidebarCollapsed: false,
  searchQuery: "",
  searchSource: "all",
  searchResults: [],
  searchRelatedTracks: [],
  searchRelatedLoading: false,
  searchRelatedFor: null,
  searchProviders: null,
  searchError: "",
  searchHistory: [],
  homeData: null,
  homeCategory: "all",
  homeCategoryLoading: false,
  becauseYouListened: null,
  trending: [],
  trendingCategory: "all",
  exploreFilter: "all",
  activeArtistName: "",
  artistFilter: "all",
  artistSearchFilter: "",
  artistData: null,
  artistLoading: false,
  relatedTracks: [],
  relatedLoading: false,
  relatedForTrackId: "",
  historyData: { items: [], groups: [], total: 0 },
  historyQuery: "",
  likedTracks: [],
  reactions: new Map(), // trackId -> "like" | "dislike"
  watchLater: [],
  playlists: [],
  followedArtists: [],
  localTracks: [],
  settings: {
    history_paused: false,
    autoplay_enabled: true,
    default_speed: 1
  },
  youtubeConfigured: false,
  backendOnline: true,

  // Playback state
  currentTrack: null,
  queue: [],
  queueIndex: -1,
  shuffle: false,
  repeat: "off", // "off" | "all" | "one"
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  playbackRate: 1,
  playbackStatus: "",
  ytHasError: false,

  // Lyrics state
  lyrics: { plainLyrics: "", syncedLyrics: "" },
  syncedLyricLines: [],
  activeLyricIndex: -1,
  lyricsLoading: false,

  // Sleep timer
  sleepEndsAt: 0,
  sleepMinutes: 0,

  // Active modals/tabs
  nowPlayingTab: "player",
  nowPlayingOpen: false
};

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emit(topic = "all") {
  for (const listener of listeners) {
    try { listener(topic, state); } catch (err) { console.error(err); }
  }
}

export function getReaction(trackId) {
  return state.reactions.get(trackId) || "";
}

export function isWatchLater(trackId) {
  return state.watchLater.some((item) => item.id === trackId);
}

export function findFollowedArtist(artistName) {
  const target = String(artistName || "").trim().toLocaleLowerCase();
  if (!target) return null;
  return state.followedArtists.find((a) => String(a.artist_name || "").trim().toLocaleLowerCase() === target) || null;
}

export function applyBootstrap(payload, normalizeTrackFn) {
  if (!payload) return;
  state.youtubeConfigured = Boolean(payload.youtubeConfigured);
  state.likedTracks = (payload.likedTracks || []).map(normalizeTrackFn).filter(Boolean);
  state.reactions = new Map();
  for (const row of payload.reactions || []) {
    if (row && row.track_id && (row.reaction === "like" || row.reaction === "dislike")) {
      state.reactions.set(row.track_id, row.reaction);
    }
  }
  state.watchLater = (payload.watchLater || []).map(normalizeTrackFn).filter(Boolean);
  state.playlists = (payload.playlists || []).map((pl) => ({
    ...pl,
    items: (pl.items || []).map(normalizeTrackFn).filter(Boolean)
  }));
  state.followedArtists = Array.isArray(payload.followedArtists) ? payload.followedArtists : [];
  state.searchHistory = Array.isArray(payload.searchHistory) ? payload.searchHistory : [];
  if (payload.settings) {
    state.settings = {
      history_paused: Boolean(payload.settings.history_paused),
      autoplay_enabled: payload.settings.autoplay_enabled !== false,
      default_speed: Number(payload.settings.default_speed) || 1
    };
    state.playbackRate = state.settings.default_speed;
  }
  emit("bootstrap");
}

export function restoreUiPreferences() {
  try {
    state.sidebarCollapsed = localStorage.getItem("pulse-sidebar-collapsed") === "true";
    // Fix mute bug: Number(null) === 0 previously forced volume to 0 on fresh loads.
    const rawVol = localStorage.getItem("pulse-volume");
    const vol = rawVol !== null && rawVol.trim() !== "" ? Number(rawVol) : NaN;
    if (Number.isFinite(vol) && vol > 0 && vol <= 1) {
      state.volume = vol;
    } else {
      state.volume = 1;
      localStorage.setItem("pulse-volume", "1");
    }
    // Always start unmuted on app load (mute is only honored when manually toggled during session).
    state.muted = false;
    localStorage.setItem("pulse-muted", "false");
  } catch {
    state.volume = 1;
    state.muted = false;
  }
}

export function saveUiPreference(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* ignore */ }
}
