import { normalizeTrack, toBackendTrack } from "./utils.js";

const KEYS = Object.freeze({
  listenHistory: "amw-listen-history-v1",
  searchHistory: "amw-search-history-v1",
  reactions: "amw-reactions-v1",
  watchLater: "amw-watch-later-v1",
  playlists: "amw-playlists-v1",
  followedArtists: "amw-followed-artists-v1",
  settings: "amw-settings-v1",
  seededFromServer: "amw-seeded-from-server-v1",
  legacyMigrated: "pulse-music-migrated-v1",
  swrHome: "amw-swr-home-v1",
  swrTrending: "amw-swr-trending-v1",
  swrArtists: "amw-swr-artists-v1"
});

const OLD_KEYS = Object.freeze({
  favorites: "pulse-music-favorites",
  recent: "pulse-music-recent",
  playlists: "pulse-music-playlists"
});

const MAX_HISTORY = 150;
const MAX_SEARCH = 80;
const DEFAULT_SETTINGS = Object.freeze({
  history_paused: false,
  autoplay_enabled: true,
  default_speed: 1
});

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function normalizeQuery(value) {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function makeId(prefix) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function dateBucketLabel(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startToday - startItem) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toISOString().slice(0, 10);
}

function safeTrackCopy(rawTrack) {
  const norm = normalizeTrack(rawTrack);
  if (!norm) return null;
  const backend = toBackendTrack(norm);
  if (!backend) return null;
  return {
    ...backend,
    localId: norm.localId || "",
    artwork_url: backend.artwork_url || "",
    stream_url: backend.stream_url || "",
    external_url: backend.external_url || ""
  };
}

// --- Settings ---
export function getSettings() {
  const raw = readJson(KEYS.settings, {});
  const speed = Number(raw.default_speed);
  return {
    history_paused: Boolean(raw.history_paused),
    autoplay_enabled: raw.autoplay_enabled !== false,
    default_speed: Number.isFinite(speed) && speed >= 0.25 && speed <= 3 ? speed : 1
  };
}

export function updateSettings(updates = {}) {
  const current = getSettings();
  const next = { ...current };
  if (typeof updates.history_paused === "boolean") next.history_paused = updates.history_paused;
  if (typeof updates.autoplay_enabled === "boolean") next.autoplay_enabled = updates.autoplay_enabled;
  if (updates.default_speed !== undefined) {
    const speed = Number(updates.default_speed);
    if (Number.isFinite(speed) && speed >= 0.25 && speed <= 3) next.default_speed = speed;
  }
  writeJson(KEYS.settings, next);
  return next;
}

// --- Search History ---
export function listSearchHistory(limit = 50, q = "") {
  const rows = readJson(KEYS.searchHistory, []);
  if (!Array.isArray(rows)) return [];
  const norm = normalizeQuery(q);
  return rows
    .filter((r) => r && typeof r.query === "string" && (!norm || normalizeQuery(r.query).includes(norm)))
    .sort((a, b) => String(b.searched_at || "").localeCompare(String(a.searched_at || "")))
    .slice(0, Math.min(200, Math.max(1, limit)));
}

export function recordSearch(rawQuery) {
  const query = String(rawQuery || "").trim().slice(0, 200);
  const norm = normalizeQuery(query);
  if (!norm) return null;
  const rows = readJson(KEYS.searchHistory, []);
  const list = Array.isArray(rows) ? rows : [];
  const now = new Date().toISOString();
  const idx = list.findIndex((r) => r && (r.normalized_query || normalizeQuery(r.query)) === norm);
  let item;
  if (idx >= 0) {
    item = {
      ...list[idx],
      query,
      normalized_query: norm,
      searched_at: now,
      search_count: (Number(list[idx].search_count) || 1) + 1
    };
    list.splice(idx, 1);
  } else {
    const maxId = list.reduce((m, r) => Math.max(m, Number(r && r.id) || 0), 0);
    item = {
      id: maxId + 1,
      query,
      normalized_query: norm,
      searched_at: now,
      search_count: 1
    };
  }
  list.unshift(item);
  writeJson(KEYS.searchHistory, list.slice(0, MAX_SEARCH));
  return item;
}

export function deleteSearchHistoryItem(id) {
  const rows = readJson(KEYS.searchHistory, []);
  if (!Array.isArray(rows)) return false;
  const next = rows.filter((r) => String(r && r.id) !== String(id));
  writeJson(KEYS.searchHistory, next);
  return next.length !== rows.length;
}

export function clearSearchHistory() {
  writeJson(KEYS.searchHistory, []);
  return true;
}

// --- Listen History ---
function readListenHistoryRaw() {
  const rows = readJson(KEYS.listenHistory, []);
  return Array.isArray(rows) ? rows.filter((r) => r && r.track && r.track.id) : [];
}

function formatHistoryRow(entry) {
  return {
    ...entry.track,
    history_id: entry.id,
    id: entry.track.id,
    played_at: entry.played_at,
    progress_sec: Number(entry.progress_sec) || 0,
    duration_sec: Number(entry.duration_sec) || Number(entry.track.duration_sec) || 0,
    completed: entry.completed ? 1 : 0
  };
}

export function logHistory({ track, progressSec = 0, durationSec = 0, completed = false, force = false }) {
  if (getSettings().history_paused && !force) return { paused: true, entry: null };
  const safe = safeTrackCopy(track);
  if (!safe) return { paused: false, entry: null };

  const list = readListenHistoryRaw();
  const now = new Date().toISOString();
  const safeProgress = Math.max(0, Number(progressSec) || 0);
  const safeDuration = Math.max(0, Number(durationSec) || Number(safe.duration_sec) || 0);
  const doneFlag = completed ? 1 : 0;

  let entry;
  if (list.length && list[0].track.id === safe.id) {
    entry = {
      ...list[0],
      track: { ...list[0].track, ...safe, duration_sec: safeDuration || list[0].track.duration_sec },
      played_at: now,
      progress_sec: safeProgress > 0 || doneFlag ? safeProgress : list[0].progress_sec,
      duration_sec: safeDuration || list[0].duration_sec,
      completed: doneFlag
    };
    list[0] = entry;
  } else {
    const maxId = list.reduce((m, r) => Math.max(m, Number(r && r.id) || 0), 0);
    entry = {
      id: maxId + 1,
      track: safe,
      played_at: now,
      progress_sec: safeProgress,
      duration_sec: safeDuration,
      completed: doneFlag
    };
    list.unshift(entry);
  }
  writeJson(KEYS.listenHistory, list.slice(0, MAX_HISTORY));
  return { paused: false, entry: formatHistoryRow(entry) };
}

export function getHistory({ page = 1, limit = 80, q = "", grouped = true } = {}) {
  const norm = normalizeQuery(q);
  const filtered = readListenHistoryRaw()
    .filter((entry) => {
      if (!norm) return true;
      const hay = `${entry.track.title || ""} ${entry.track.artist || ""} ${entry.track.album || ""}`.toLocaleLowerCase();
      return hay.includes(norm);
    })
    .map(formatHistoryRow);

  const safeLimit = Math.min(200, Math.max(1, limit));
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * safeLimit;
  const items = filtered.slice(start, start + safeLimit);
  const result = { items, page: safePage, limit: safeLimit, total: filtered.length };
  if (grouped) {
    const groupedMap = new Map();
    for (const item of items) {
      const label = dateBucketLabel(item.played_at);
      if (!groupedMap.has(label)) groupedMap.set(label, []);
      groupedMap.get(label).push(item);
    }
    result.groups = Array.from(groupedMap.entries()).map(([label, groupItems]) => ({ label, items: groupItems }));
  }
  return result;
}

export function deleteHistoryItem(id) {
  const list = readListenHistoryRaw();
  const next = list.filter((entry) => String(entry.id) !== String(id));
  writeJson(KEYS.listenHistory, next);
  return next.length !== list.length;
}

export function clearHistory() {
  writeJson(KEYS.listenHistory, []);
  return true;
}

// --- Reactions ---
function readReactionsData() {
  const raw = readJson(KEYS.reactions, null);
  if (!raw || typeof raw !== "object") return { map: {}, likedTracks: [] };
  return {
    map: raw.map && typeof raw.map === "object" ? { ...raw.map } : {},
    likedTracks: Array.isArray(raw.likedTracks) ? raw.likedTracks.filter((t) => t && t.id) : []
  };
}

export function listReactions() {
  const { map } = readReactionsData();
  return Object.entries(map).map(([track_id, reaction]) => ({ track_id, reaction }));
}

export function listLikedTracks() {
  return readReactionsData().likedTracks;
}

export function getDislikedIdSet() {
  const { map } = readReactionsData();
  const set = new Set();
  for (const [id, r] of Object.entries(map)) {
    if (r === "dislike") set.add(id);
  }
  return set;
}

export function setReaction(track, reaction) {
  const safe = safeTrackCopy(track);
  if (!safe || (reaction !== "like" && reaction !== "dislike")) return null;
  const data = readReactionsData();
  data.map[safe.id] = reaction;
  data.likedTracks = data.likedTracks.filter((t) => t.id !== safe.id);
  if (reaction === "like") {
    data.likedTracks.unshift({ ...safe, reaction: "like", updated_at: new Date().toISOString() });
  }
  writeJson(KEYS.reactions, data);
  return { track_id: safe.id, reaction, updated_at: new Date().toISOString() };
}

export function deleteReaction(trackId) {
  const data = readReactionsData();
  delete data.map[trackId];
  data.likedTracks = data.likedTracks.filter((t) => t.id !== trackId);
  writeJson(KEYS.reactions, data);
  return { deleted: true, track_id: trackId };
}

// --- Watch Later ---
export function listWatchLater() {
  const rows = readJson(KEYS.watchLater, []);
  return Array.isArray(rows) ? rows.filter((t) => t && t.id) : [];
}

export function addWatchLater(track) {
  const safe = safeTrackCopy(track);
  if (!safe) return null;
  const list = listWatchLater().filter((t) => t.id !== safe.id);
  const entry = { ...safe, added_at: new Date().toISOString() };
  list.unshift(entry);
  writeJson(KEYS.watchLater, list);
  return entry;
}

export function removeWatchLater(trackId) {
  const list = listWatchLater();
  const next = list.filter((t) => t.id !== trackId);
  writeJson(KEYS.watchLater, next);
  return { deleted: next.length !== list.length, track_id: trackId };
}

// --- Playlists ---
export function listPlaylists() {
  const rows = readJson(KEYS.playlists, []);
  return Array.isArray(rows) ? rows.filter((p) => p && typeof p.id === "string" && typeof p.name === "string") : [];
}

export function createPlaylist(name, description = "") {
  const now = new Date().toISOString();
  const pl = {
    id: makeId("pl"),
    name: String(name || "").trim().slice(0, 80) || "Untitled playlist",
    description: String(description || "").trim().slice(0, 400),
    created_at: now,
    updated_at: now,
    items: []
  };
  const list = [pl, ...listPlaylists()];
  writeJson(KEYS.playlists, list);
  return pl;
}

export function updatePlaylist(id, updates = {}) {
  const list = listPlaylists();
  const pl = list.find((p) => p.id === id);
  if (!pl) return null;
  if (typeof updates.name === "string" && updates.name.trim()) pl.name = updates.name.trim().slice(0, 80);
  if (typeof updates.description === "string") pl.description = updates.description.trim().slice(0, 400);
  pl.updated_at = new Date().toISOString();
  writeJson(KEYS.playlists, list);
  return pl;
}

export function deletePlaylist(id) {
  const list = listPlaylists();
  const next = list.filter((p) => p.id !== id);
  writeJson(KEYS.playlists, next);
  return { deleted: next.length !== list.length, id };
}

export function addPlaylistItem(playlistId, track) {
  const safe = safeTrackCopy(track);
  if (!safe) return null;
  const list = listPlaylists();
  const pl = list.find((p) => p.id === playlistId);
  if (!pl) return null;
  if (!Array.isArray(pl.items)) pl.items = [];
  if (!pl.items.some((i) => i.id === safe.id)) {
    pl.items.push(safe);
    pl.updated_at = new Date().toISOString();
    writeJson(KEYS.playlists, list);
  }
  return pl;
}

export function removePlaylistItem(playlistId, trackId) {
  const list = listPlaylists();
  const pl = list.find((p) => p.id === playlistId);
  if (!pl) return null;
  pl.items = (pl.items || []).filter((i) => i.id !== trackId);
  pl.updated_at = new Date().toISOString();
  writeJson(KEYS.playlists, list);
  return pl;
}

export function reorderPlaylist(playlistId, trackIds) {
  const list = listPlaylists();
  const pl = list.find((p) => p.id === playlistId);
  if (!pl) return null;
  const byId = new Map((pl.items || []).map((i) => [i.id, i]));
  const reordered = [];
  for (const id of trackIds) {
    if (byId.has(id)) {
      reordered.push(byId.get(id));
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) reordered.push(remaining);
  pl.items = reordered;
  pl.updated_at = new Date().toISOString();
  writeJson(KEYS.playlists, list);
  return pl;
}

// --- Followed Artists ---
export function listFollowedArtists() {
  const rows = readJson(KEYS.followedArtists, []);
  return Array.isArray(rows) ? rows.filter((a) => a && typeof a.artist_name === "string") : [];
}

export function followArtist({ artistName, source = "general", artworkUrl = "" }) {
  const cleanName = String(artistName || "").trim().slice(0, 160);
  if (!cleanName) return null;
  const list = listFollowedArtists();
  const existing = list.find((a) => a.artist_name.toLocaleLowerCase() === cleanName.toLocaleLowerCase());
  if (existing) return existing;
  const saved = {
    id: makeId("art"),
    artist_name: cleanName,
    source: String(source || "general").slice(0, 40),
    artwork_url: artworkUrl || "",
    followed_at: new Date().toISOString()
  };
  list.unshift(saved);
  writeJson(KEYS.followedArtists, list);
  return saved;
}

export function unfollowArtist(id) {
  const list = listFollowedArtists();
  const next = list.filter((a) => a.id !== id);
  writeJson(KEYS.followedArtists, next);
  return { deleted: next.length !== list.length, id };
}

// --- Local Home Feed & Instant Suggestions ---
export function getHomeFeed() {
  const history = readListenHistoryRaw();
  const disliked = getDislikedIdSet();
  const liked = listLikedTracks();
  const followedNames = new Set(listFollowedArtists().map((a) => a.artist_name.toLocaleLowerCase()));

  const continueListening = [];
  const seenContinue = new Set();
  for (const entry of history) {
    if (seenContinue.has(entry.track.id) || disliked.has(entry.track.id)) continue;
    const dur = Number(entry.duration_sec) || Number(entry.track.duration_sec) || 0;
    const prog = Number(entry.progress_sec) || 0;
    if (!entry.completed && prog >= 3 && (dur === 0 || prog < dur * 0.92)) {
      seenContinue.add(entry.track.id);
      continueListening.push(formatHistoryRow(entry));
      if (continueListening.length >= 12) break;
    }
  }

  const recentlyPlayed = [];
  const seenRecent = new Set();
  for (const entry of history) {
    if (seenRecent.has(entry.track.id) || disliked.has(entry.track.id)) continue;
    seenRecent.add(entry.track.id);
    recentlyPlayed.push(formatHistoryRow(entry));
    if (recentlyPlayed.length >= 12) break;
  }

  const playCounts = new Map();
  const trackById = new Map();
  for (const entry of history) {
    if (disliked.has(entry.track.id)) continue;
    playCounts.set(entry.track.id, (playCounts.get(entry.track.id) || 0) + 1);
    if (!trackById.has(entry.track.id)) trackById.set(entry.track.id, entry.track);
  }
  const mostPlayed = Array.from(playCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([id, count]) => ({ ...trackById.get(id), play_count: count }));

  const recSeen = new Set();
  const recommended = [];
  const pushRec = (t) => {
    if (!t || !t.id || disliked.has(t.id) || recSeen.has(t.id)) return;
    recSeen.add(t.id);
    recommended.push(t);
  };
  for (const t of liked) pushRec(t);
  for (const entry of history) {
    const artist = String(entry.track.artist || "").toLocaleLowerCase();
    if (artist && followedNames.has(artist)) pushRec(entry.track);
    if (recommended.length >= 12) break;
  }

  return {
    continueListening,
    recentlyPlayed,
    mostPlayed,
    recommended: recommended.slice(0, 12)
  };
}

export function getLocalSuggestions(prefix = "", limit = 8) {
  const norm = normalizeQuery(prefix);
  const out = [];
  const seen = new Set();

  const scoreTier = (text) => {
    const h = normalizeQuery(text);
    if (!h) return 0;
    if (!norm) return 1;
    if (h.startsWith(norm)) return 3;
    const words = h.split(/[\s\-–—_.,()[\]{}|/]+/).filter(Boolean);
    if (words.some((w) => w.startsWith(norm))) return 2;
    if (h.includes(norm)) return 1;
    return 0;
  };

  const histRows = listSearchHistory(80)
    .map((row) => ({ row, tier: scoreTier(row.normalized_query || row.query) }))
    .filter((entry) => entry.tier > 0)
    .sort((a, b) =>
      b.tier - a.tier ||
      (Number(b.row.search_count) || 0) - (Number(a.row.search_count) || 0) ||
      String(b.row.searched_at || "").localeCompare(String(a.row.searched_at || ""))
    );

  for (const { row } of histRows) {
    const k = `h:${normalizeQuery(row.query)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: "history", id: row.id, text: row.query });
    if (out.length >= 6) break;
  }

  if (norm) {
    for (const artist of listFollowedArtists()) {
      if (out.length >= limit) break;
      if (!scoreTier(artist.artist_name)) continue;
      const k = `a:${normalizeQuery(artist.artist_name)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ type: "artist", text: artist.artist_name });
    }
    const localTracks = [...readListenHistoryRaw().map((h) => h.track), ...listLikedTracks()];
    for (const track of localTracks) {
      if (out.length >= limit) break;
      if (!scoreTier(track.title) && !scoreTier(track.artist)) continue;
      const k = `t:${normalizeQuery(track.title)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ type: "track", text: track.title, artist: track.artist || "", trackId: track.id });
    }
  }

  return out.slice(0, limit);
}

export function getBootstrapPayload(extra = {}) {
  return {
    serverless: Boolean(extra.serverless),
    youtubeConfigured: Boolean(extra.youtubeConfigured),
    likedTracks: listLikedTracks(),
    reactions: listReactions(),
    watchLater: listWatchLater(),
    playlists: listPlaylists(),
    followedArtists: listFollowedArtists(),
    searchHistory: listSearchHistory(40),
    settings: getSettings()
  };
}

function hasAnyLocalData() {
  return Boolean(
    readListenHistoryRaw().length ||
    listSearchHistory(1).length ||
    listLikedTracks().length ||
    listWatchLater().length ||
    listPlaylists().length ||
    listFollowedArtists().length
  );
}

// One-time import from legacy pulse-music-* keys into amw-* local store
export function migrateLegacyKeys() {
  try {
    if (localStorage.getItem(KEYS.legacyMigrated) === "true") return null;
  } catch {
    return null;
  }

  const favs = readJson(OLD_KEYS.favorites, []);
  const recents = readJson(OLD_KEYS.recent, []);
  const playlists = readJson(OLD_KEYS.playlists, []);

  let favCount = 0;
  let recentCount = 0;
  let playlistCount = 0;

  if (Array.isArray(favs)) {
    for (const raw of favs) {
      if (setReaction(raw, "like")) favCount += 1;
    }
  }
  if (Array.isArray(recents)) {
    for (const raw of recents.slice().reverse()) {
      const res = logHistory({ track: raw, progressSec: 0, completed: false, force: true });
      if (res && res.entry) recentCount += 1;
    }
  }
  if (Array.isArray(playlists)) {
    for (const legacyPl of playlists) {
      if (!legacyPl || typeof legacyPl.name !== "string") continue;
      const created = createPlaylist(legacyPl.name, "");
      playlistCount += 1;
      const refs = Array.isArray(legacyPl.tracks) ? legacyPl.tracks : [];
      for (const ref of refs) {
        const candidate = ref && ref.kind === "remote" && ref.track
          ? ref.track
          : ref && ref.kind === "local" && typeof ref.localId === "string"
            ? {
              id: `local-${ref.localId}`,
              localId: ref.localId,
              source: "local",
              title: ref.title || "Local audio",
              artist: ref.artist || ""
            }
            : null;
        if (candidate) addPlaylistItem(created.id, candidate);
      }
    }
  }

  try { localStorage.setItem(KEYS.legacyMigrated, "true"); } catch { /* ignore */ }
  return favCount || recentCount || playlistCount ? { favCount, recentCount, playlistCount } : null;
}

// One-time seed from local SQLite server when upgrading an existing PC workspace
export function seedFromLocalServerBootstrap(bootstrap, serverHistoryItems = []) {
  if (!bootstrap || bootstrap.serverless) return false;
  try {
    if (localStorage.getItem(KEYS.seededFromServer) === "true") return false;
  } catch {
    return false;
  }

  if (!hasAnyLocalData()) {
    const map = {};
    for (const r of bootstrap.reactions || []) {
      if (r && r.track_id && (r.reaction === "like" || r.reaction === "dislike")) {
        map[r.track_id] = r.reaction;
      }
    }
    const likedTracks = (bootstrap.likedTracks || []).map(safeTrackCopy).filter(Boolean);
    if (Object.keys(map).length || likedTracks.length) {
      writeJson(KEYS.reactions, { map, likedTracks });
    }
    const wl = (bootstrap.watchLater || []).map(safeTrackCopy).filter(Boolean);
    if (wl.length) writeJson(KEYS.watchLater, wl);

    const pls = (bootstrap.playlists || []).map((pl) => ({
      ...pl,
      items: (pl.items || []).map(safeTrackCopy).filter(Boolean)
    }));
    if (pls.length) writeJson(KEYS.playlists, pls);

    if (Array.isArray(bootstrap.followedArtists) && bootstrap.followedArtists.length) {
      writeJson(KEYS.followedArtists, bootstrap.followedArtists);
    }
    if (Array.isArray(bootstrap.searchHistory) && bootstrap.searchHistory.length) {
      writeJson(KEYS.searchHistory, bootstrap.searchHistory.slice(0, MAX_SEARCH));
    }
    if (bootstrap.settings) updateSettings(bootstrap.settings);
    if (Array.isArray(serverHistoryItems) && serverHistoryItems.length) {
      const normalized = serverHistoryItems
        .map((row, idx) => {
          const safe = safeTrackCopy(row);
          if (!safe) return null;
          return {
            id: Number(row.history_id) || idx + 1,
            track: safe,
            played_at: row.played_at || new Date().toISOString(),
            progress_sec: Number(row.progress_sec) || 0,
            duration_sec: Number(row.duration_sec) || safe.duration_sec || 0,
            completed: row.completed ? 1 : 0
          };
        })
        .filter(Boolean);
      if (normalized.length) writeJson(KEYS.listenHistory, normalized.slice(0, MAX_HISTORY));
    }
  }

  try { localStorage.setItem(KEYS.seededFromServer, "true"); } catch { /* ignore */ }
  return true;
}

export function exportAllData() {
  return {
    exportedAt: new Date().toISOString(),
    app: "Akilan Music World",
    version: 2,
    listen_history: getHistory({ page: 1, limit: 200, grouped: false }).items,
    search_history: listSearchHistory(100),
    reactions: listReactions(),
    liked_tracks: listLikedTracks(),
    watch_later: listWatchLater(),
    playlists: listPlaylists(),
    followed_artists: listFollowedArtists(),
    settings: getSettings()
  };
}

// --- Stale-While-Revalidate Client Cache (instant <100ms render on mobile) ---
export function getSwrHome() {
  const cached = readJson(KEYS.swrHome, null);
  return cached && cached.data ? cached : null;
}

export function setSwrHome(data) {
  if (!data) return;
  writeJson(KEYS.swrHome, { ts: Date.now(), data });
}

export function getSwrTrending(category = "all") {
  const safeCat = String(category || "all").toLocaleLowerCase();
  const key = safeCat === "all" ? KEYS.swrTrending : `${KEYS.swrTrending}-${safeCat}`;
  const cached = readJson(key, null);
  return cached && Array.isArray(cached.tracks) ? cached : null;
}

export function setSwrTrending(tracks, meta = null, category = "all", extras = {}) {
  if (!Array.isArray(tracks)) return;
  const safeCat = String(category || "all").toLocaleLowerCase();
  const key = safeCat === "all" ? KEYS.swrTrending : `${KEYS.swrTrending}-${safeCat}`;
  writeJson(key, {
    ts: Date.now(),
    tracks: tracks.slice(0, 25),
    chartTracks: Array.isArray(extras.chartTracks) ? extras.chartTracks.slice(0, 20) : [],
    bgPlayTracks: Array.isArray(extras.bgPlayTracks) ? extras.bgPlayTracks.slice(0, 16) : [],
    quickPicks: Array.isArray(extras.quickPicks) ? extras.quickPicks.slice(0, 12) : [],
    meta
  });
}

export function getSwrArtist(artistName) {
  const key = normalizeQuery(artistName);
  if (!key) return null;
  const map = readJson(KEYS.swrArtists, {});
  const entry = map && typeof map === "object" ? map[key] : null;
  return entry && entry.data ? entry : null;
}

export function setSwrArtist(artistName, data) {
  const key = normalizeQuery(artistName);
  if (!key || !data) return;
  const raw = readJson(KEYS.swrArtists, {});
  const map = raw && typeof raw === "object" ? raw : {};
  map[key] = { ts: Date.now(), data };
  const entries = Object.entries(map).sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0)).slice(0, 12);
  writeJson(KEYS.swrArtists, Object.fromEntries(entries));
}
