const crypto = require("node:crypto");

const DEFAULT_SETTINGS = Object.freeze({
  history_paused: "false",
  autoplay_enabled: "true",
  default_speed: "1"
});

const ALLOWED_SOURCES = new Set(["youtube", "audius", "itunes", "local"]);
const YT_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const MAX_CACHE_ENTRIES = 300;
const MAX_TRACK_ENTRIES = 400;
const MAX_HISTORY_ENTRIES = 200;

const tracks = new Map();
const apiCache = new Map();
const listenHistory = [];
const searchHistory = new Map(); // normalized_query -> row
const reactions = new Map(); // track_id -> { track_id, reaction, updated_at }
const watchLater = new Map(); // track_id -> { track_id, added_at }
const playlists = new Map(); // id -> { id, name, description, created_at, updated_at, itemIds: [] }
const followedArtists = new Map(); // id -> row
const settings = new Map(Object.entries(DEFAULT_SETTINGS));

let nextHistoryId = 1;
let nextSearchId = 1;

function safeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function normalizeQuery(value) {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function normalizeTrackInput(input) {
  if (!input || typeof input !== "object") return null;
  const source = typeof input.source === "string" ? input.source.trim().toLowerCase() : "";
  if (!ALLOWED_SOURCES.has(source)) return null;

  let externalId = typeof input.external_id === "string"
    ? input.external_id.trim()
    : typeof input.externalId === "string"
      ? input.externalId.trim()
      : "";

  if (!externalId) {
    if (source === "youtube" && typeof input.videoId === "string") externalId = input.videoId.trim();
    else if (source === "audius" && typeof input.audiusId === "string") externalId = input.audiusId.trim();
    else if (source === "local" && typeof input.localId === "string") externalId = input.localId.trim();
    else if (typeof input.id === "string" && input.id.startsWith(`${source}-`)) {
      externalId = input.id.slice(source.length + 1);
    }
  }

  if (source === "youtube" && !YT_VIDEO_ID_PATTERN.test(externalId)) return null;

  const rawId = typeof input.id === "string" && input.id.trim()
    ? input.id.trim()
    : externalId
      ? `${source}-${externalId}`
      : "";
  if (!rawId || rawId.length > 200) return null;

  const title = typeof input.title === "string" ? input.title.trim().slice(0, 300) : "";
  if (!title) return null;

  const artist = typeof input.artist === "string" ? input.artist.trim().slice(0, 240) : "";
  const album = typeof input.album === "string" ? input.album.trim().slice(0, 240) : "";
  const artworkUrl = safeHttpsUrl(input.artwork_url || input.artworkUrl || input.artwork || "");
  const durationRaw = Number(input.duration_sec ?? input.durationSec ?? input.duration ?? 0);
  const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.min(durationRaw, 86400) : 0;
  const streamUrl = source === "youtube" || source === "local"
    ? ""
    : safeHttpsUrl(input.stream_url || input.streamUrl || input.audioUrl || input.previewUrl || "");
  const externalUrl = source === "youtube"
    ? `https://www.youtube.com/watch?v=${externalId}`
    : safeHttpsUrl(input.external_url || input.externalUrl || input.webUrl || "");

  return {
    id: rawId,
    source,
    external_id: externalId.slice(0, 160),
    title,
    artist,
    album,
    artwork_url: artworkUrl,
    duration_sec: durationSec,
    stream_url: streamUrl,
    external_url: externalUrl,
    created_at: new Date().toISOString()
  };
}

function makeDbId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function pruneMapCap(map, max) {
  while (map.size > max) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function initDb() {
  // Pure in-memory store for serverless deployments (no filesystem writes).
  return null;
}

function getDb() {
  return null;
}

function closeDb() {
  // Nothing to close for in-memory store.
}

function upsertTrack(input) {
  const track = normalizeTrackInput(input);
  if (!track) return null;
  const existing = tracks.get(track.id);
  const merged = existing
    ? {
      ...existing,
      title: track.title || existing.title,
      artist: track.artist || existing.artist,
      album: track.album || existing.album,
      artwork_url: track.artwork_url || existing.artwork_url,
      duration_sec: track.duration_sec > 0 ? track.duration_sec : existing.duration_sec,
      stream_url: track.stream_url || existing.stream_url,
      external_url: track.external_url || existing.external_url
    }
    : track;
  tracks.delete(track.id);
  tracks.set(track.id, merged);
  pruneMapCap(tracks, MAX_TRACK_ENTRIES);
  return { ...merged };
}

function upsertTracks(list) {
  if (!Array.isArray(list)) return 0;
  let count = 0;
  for (const item of list) {
    if (upsertTrack(item)) count += 1;
  }
  return count;
}

function getTrackById(trackId) {
  const row = tracks.get(trackId);
  return row ? { ...row } : null;
}

function getApiCache(cacheKey) {
  const entry = apiCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    apiCache.delete(cacheKey);
    return null;
  }
  return { data: entry.data, expiresAt: entry.expiresAt };
}

function setApiCache(cacheKey, provider, data, ttlMs) {
  const expiresAt = Date.now() + ttlMs;
  apiCache.delete(cacheKey);
  apiCache.set(cacheKey, { provider, data, expiresAt });
  pruneMapCap(apiCache, MAX_CACHE_ENTRIES);
}

function getSettings() {
  return {
    history_paused: settings.get("history_paused") === "true",
    autoplay_enabled: settings.get("autoplay_enabled") !== "false",
    default_speed: Number(settings.get("default_speed")) || 1
  };
}

function getSetting(key) {
  const all = getSettings();
  return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
}

function updateSettings(updates) {
  for (const [k, v] of Object.entries(updates)) {
    settings.set(k, String(v));
  }
  return getSettings();
}

function recordSearch(rawQuery) {
  const query = String(rawQuery || "").trim().slice(0, 200);
  const norm = normalizeQuery(query);
  if (!norm) return null;
  const now = new Date().toISOString();
  const existing = searchHistory.get(norm);
  if (existing) {
    existing.query = query;
    existing.searched_at = now;
    existing.search_count += 1;
    return { ...existing };
  }
  const row = {
    id: nextSearchId++,
    query,
    normalized_query: norm,
    searched_at: now,
    search_count: 1
  };
  searchHistory.set(norm, row);
  pruneMapCap(searchHistory, 80);
  return { ...row };
}

function listSearchHistory({ limit = 50, q = "" } = {}) {
  const norm = normalizeQuery(q);
  const rows = Array.from(searchHistory.values())
    .filter((row) => !norm || row.normalized_query.includes(norm))
    .sort((a, b) => b.searched_at.localeCompare(a.searched_at))
    .slice(0, Math.min(200, Math.max(1, limit)));
  return rows.map((r) => ({ ...r }));
}

function deleteSearchHistoryItem(id) {
  for (const [key, row] of searchHistory.entries()) {
    if (row.id === id) {
      searchHistory.delete(key);
      return true;
    }
  }
  return false;
}

function clearSearchHistory() {
  const count = searchHistory.size;
  searchHistory.clear();
  return count;
}

function logListen({ trackId, progressSec = 0, durationSec = 0, completed = false, updateId = null }) {
  const track = tracks.get(trackId);
  if (!track) return null;
  const now = new Date().toISOString();
  const safeProgress = Math.max(0, Number(progressSec) || 0);
  const safeDuration = Math.max(0, Number(durationSec) || track.duration_sec || 0);
  const doneFlag = completed ? 1 : 0;

  let entry = updateId ? listenHistory.find((h) => h.id === updateId) : null;
  if (!entry && listenHistory.length && listenHistory[0].track_id === trackId) {
    entry = listenHistory[0];
  }
  if (entry) {
    entry.played_at = now;
    entry.progress_sec = safeProgress;
    entry.duration_sec = safeDuration;
    entry.completed = doneFlag;
  } else {
    entry = {
      id: nextHistoryId++,
      track_id: trackId,
      played_at: now,
      progress_sec: safeProgress,
      duration_sec: safeDuration,
      completed: doneFlag
    };
    listenHistory.unshift(entry);
    if (listenHistory.length > MAX_HISTORY_ENTRIES) listenHistory.length = MAX_HISTORY_ENTRIES;
  }
  return { ...track, ...entry, history_id: entry.id };
}

function listListenHistory({ page = 1, limit = 25, q = "" } = {}) {
  const norm = normalizeQuery(q);
  const enriched = listenHistory
    .map((entry) => {
      const track = tracks.get(entry.track_id);
      if (!track) return null;
      if (norm && !`${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(norm)) {
        return null;
      }
      return { ...track, ...entry, history_id: entry.id };
    })
    .filter(Boolean);

  const safeLimit = Math.min(100, Math.max(1, limit));
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * safeLimit;
  return {
    items: enriched.slice(start, start + safeLimit),
    page: safePage,
    limit: safeLimit,
    total: enriched.length
  };
}

function deleteListenHistoryItem(id) {
  const idx = listenHistory.findIndex((h) => h.id === id);
  if (idx < 0) return false;
  listenHistory.splice(idx, 1);
  return true;
}

function clearListenHistory() {
  const count = listenHistory.length;
  listenHistory.length = 0;
  return count;
}

function setReaction(trackId, reaction) {
  const row = { track_id: trackId, reaction, updated_at: new Date().toISOString() };
  reactions.set(trackId, row);
  return { ...row };
}

function deleteReaction(trackId) {
  return reactions.delete(trackId);
}

function listReactions() {
  return Array.from(reactions.values()).map((r) => ({ ...r }));
}

function listLikedTracks() {
  return Array.from(reactions.values())
    .filter((r) => r.reaction === "like")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((r) => {
      const t = tracks.get(r.track_id);
      return t ? { ...t, reaction: "like", updated_at: r.updated_at } : null;
    })
    .filter(Boolean);
}

function getDislikedTrackIds() {
  const set = new Set();
  for (const [id, r] of reactions.entries()) {
    if (r.reaction === "dislike") set.add(id);
  }
  return set;
}

function listWatchLater() {
  return Array.from(watchLater.values())
    .sort((a, b) => b.added_at.localeCompare(a.added_at))
    .map((entry) => {
      const t = tracks.get(entry.track_id);
      return t ? { ...t, added_at: entry.added_at } : null;
    })
    .filter(Boolean);
}

function addWatchLater(trackId) {
  const row = { track_id: trackId, added_at: new Date().toISOString() };
  watchLater.set(trackId, row);
  return { ...row };
}

function removeWatchLater(trackId) {
  return watchLater.delete(trackId);
}

function formatPlaylist(pl) {
  const items = pl.itemIds
    .map((id, idx) => {
      const t = tracks.get(id);
      return t ? { ...t, position: idx } : null;
    })
    .filter(Boolean);
  return {
    id: pl.id,
    name: pl.name,
    description: pl.description,
    created_at: pl.created_at,
    updated_at: pl.updated_at,
    items
  };
}

function listPlaylists() {
  return Array.from(playlists.values())
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map(formatPlaylist);
}

function getPlaylistById(id) {
  const pl = playlists.get(id);
  return pl ? formatPlaylist(pl) : null;
}

function createPlaylist({ name, description = "" }) {
  const now = new Date().toISOString();
  const pl = {
    id: makeDbId("pl"),
    name,
    description,
    created_at: now,
    updated_at: now,
    itemIds: []
  };
  playlists.set(pl.id, pl);
  return formatPlaylist(pl);
}

function updatePlaylist(id, updates) {
  const pl = playlists.get(id);
  if (!pl) return null;
  if (updates.name !== undefined) pl.name = updates.name;
  if (updates.description !== undefined) pl.description = updates.description;
  pl.updated_at = new Date().toISOString();
  return formatPlaylist(pl);
}

function deletePlaylist(id) {
  return playlists.delete(id);
}

function addPlaylistItem(playlistId, trackId) {
  const pl = playlists.get(playlistId);
  if (!pl) return { error: "playlist_not_found" };
  if (pl.itemIds.includes(trackId)) return { error: "duplicate", playlist: formatPlaylist(pl) };
  pl.itemIds.push(trackId);
  pl.updated_at = new Date().toISOString();
  return { playlist: formatPlaylist(pl) };
}

function removePlaylistItem(playlistId, trackId) {
  const pl = playlists.get(playlistId);
  if (!pl) return { error: "playlist_not_found" };
  const idx = pl.itemIds.indexOf(trackId);
  if (idx < 0) return { error: "item_not_found" };
  pl.itemIds.splice(idx, 1);
  pl.updated_at = new Date().toISOString();
  return { playlist: formatPlaylist(pl) };
}

function reorderPlaylistItems(playlistId, trackIds) {
  const pl = playlists.get(playlistId);
  if (!pl) return { error: "playlist_not_found" };
  const currentSet = new Set(pl.itemIds);
  if (trackIds.length !== pl.itemIds.length || trackIds.some((id) => !currentSet.has(id))) {
    return { error: "invalid_order" };
  }
  pl.itemIds = [...trackIds];
  pl.updated_at = new Date().toISOString();
  return { playlist: formatPlaylist(pl) };
}

function listFollowedArtists() {
  return Array.from(followedArtists.values())
    .sort((a, b) => b.followed_at.localeCompare(a.followed_at))
    .map((a) => ({ ...a }));
}

function followArtist({ artistName, source = "general", artworkUrl = "" }) {
  const cleanName = String(artistName || "").trim().slice(0, 160);
  const norm = cleanName.toLocaleLowerCase();
  for (const existing of followedArtists.values()) {
    if (existing.artist_name.toLocaleLowerCase() === norm) return { ...existing };
  }
  const row = {
    id: makeDbId("art"),
    artist_name: cleanName,
    source: String(source || "general").slice(0, 40),
    artwork_url: safeHttpsUrl(artworkUrl),
    followed_at: new Date().toISOString()
  };
  followedArtists.set(row.id, row);
  return { ...row };
}

function unfollowArtist(id) {
  return followedArtists.delete(id);
}

function getSuggestions(prefix = "", limit = 10) {
  const norm = normalizeQuery(prefix);
  const results = [];
  const seen = new Set();

  const matchTier = (text) => {
    const h = normalizeQuery(text);
    if (!h) return 0;
    if (!norm) return 1;
    if (h.startsWith(norm)) return 3;
    const words = h.split(/[\s\-–—_.,()[\]{}|/]+/).filter(Boolean);
    if (words.some((w) => w.startsWith(norm))) return 2;
    if (h.includes(norm)) return 1;
    return 0;
  };

  const histMatches = Array.from(searchHistory.values())
    .map((row) => ({ row, tier: matchTier(row.normalized_query) }))
    .filter((entry) => entry.tier > 0)
    .sort((a, b) =>
      b.tier - a.tier ||
      b.row.search_count - a.row.search_count ||
      b.row.searched_at.localeCompare(a.row.searched_at)
    );

  for (const { row } of histMatches) {
    const key = `h:${row.normalized_query}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ type: "history", id: row.id, text: row.query, searchCount: row.search_count });
    if (results.length >= Math.min(limit, 6)) break;
  }

  for (const artist of followedArtists.values()) {
    if (results.length >= limit) break;
    if (matchTier(artist.artist_name) === 0) continue;
    const key = `a:${artist.artist_name.toLocaleLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ type: "artist", text: artist.artist_name });
  }

  for (const track of Array.from(tracks.values()).reverse()) {
    if (results.length >= limit) break;
    if (norm && matchTier(track.title) === 0 && matchTier(track.artist) === 0) continue;
    const key = `t:${track.title.toLocaleLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ type: "track", text: track.title, artist: track.artist, trackId: track.id });
  }

  return results.slice(0, limit);
}

function getHomeFeedData() {
  return {
    continueListening: [],
    recentlyPlayed: [],
    mostPlayed: [],
    recommended: []
  };
}

function getRelatedTracks(trackId, limit = 12) {
  const target = tracks.get(trackId);
  if (!target) return null;
  const disliked = getDislikedTrackIds();
  const stopWords = new Set(["the", "and", "for", "with", "from", "song", "video", "official", "full", "audio", "music", "feat"]);
  const tokens = new Set(
    `${target.title} ${target.artist}`
      .toLocaleLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((w) => w.length >= 3 && !stopWords.has(w))
  );
  const targetArtist = (target.artist || "").toLocaleLowerCase();

  const scored = [];
  for (const row of tracks.values()) {
    if (row.id === trackId || disliked.has(row.id)) continue;
    let score = 0;
    const rowArtist = (row.artist || "").toLocaleLowerCase();
    const rowTitle = (row.title || "").toLocaleLowerCase();
    if (targetArtist && rowArtist === targetArtist) score += 6;
    else if (targetArtist && rowArtist.includes(targetArtist)) score += 4;
    for (const word of tokens) {
      if (rowTitle.includes(word)) score += 2;
      if (rowArtist.includes(word)) score += 2;
    }
    if (row.source === target.source) score += 1;
    scored.push({ row: { ...row }, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return {
    track: { ...target },
    related: scored.slice(0, Math.min(30, Math.max(1, limit))).map((e) => e.row)
  };
}

function getRecentCatalogFallback(limit = 15) {
  const disliked = getDislikedTrackIds();
  return Array.from(tracks.values())
    .reverse()
    .filter((t) => !disliked.has(t.id) && (t.source === "audius" || t.source === "youtube"))
    .slice(0, limit)
    .map((t) => ({ ...t }));
}

function exportAllData() {
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    serverless: true,
    tracks: Array.from(tracks.values()),
    listen_history: listenHistory,
    search_history: listSearchHistory({ limit: 100 }),
    reactions: listReactions(),
    watch_later: listWatchLater(),
    playlists: listPlaylists(),
    followed_artists: listFollowedArtists(),
    settings: getSettings()
  };
}

module.exports = Object.freeze({
  initDb,
  getDb,
  closeDb,
  normalizeQuery,
  normalizeTrackInput,
  upsertTrack,
  upsertTracks,
  getTrackById,
  getApiCache,
  setApiCache,
  getSettings,
  getSetting,
  updateSettings,
  recordSearch,
  listSearchHistory,
  deleteSearchHistoryItem,
  clearSearchHistory,
  logListen,
  listListenHistory,
  deleteListenHistoryItem,
  clearListenHistory,
  setReaction,
  deleteReaction,
  listLikedTracks,
  listReactions,
  getDislikedTrackIds,
  listWatchLater,
  addWatchLater,
  removeWatchLater,
  listPlaylists,
  getPlaylistById,
  createPlaylist,
  updatePlaylist,
  deletePlaylist,
  addPlaylistItem,
  removePlaylistItem,
  reorderPlaylistItems,
  listFollowedArtists,
  followArtist,
  unfollowArtist,
  getSuggestions,
  getHomeFeedData,
  getRelatedTracks,
  getRecentCatalogFallback,
  exportAllData
});
