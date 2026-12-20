const config = require("./config");
if (config.IS_SERVERLESS) {
  module.exports = require("./memoryDb");
  return;
}

const fs = require("node:fs");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { DATA_DIR, DB_PATH } = config;

const DEFAULT_SETTINGS = Object.freeze({
  history_paused: "false",
  autoplay_enabled: "true",
  default_speed: "1"
});

const ALLOWED_SOURCES = new Set(["youtube", "audius", "itunes", "local"]);
const YT_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

let dbInstance = null;

function plain(row) {
  return row ? { ...row } : null;
}

function plainAll(rows) {
  return Array.isArray(rows) ? rows.map((row) => ({ ...row })) : [];
}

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

function initDb(dbPath = DB_PATH) {
  if (dbInstance) return dbInstance;
  if (dbPath !== ":memory:") {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK (source IN ('youtube', 'audius', 'itunes', 'local')),
      external_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT '',
      album TEXT NOT NULL DEFAULT '',
      artwork_url TEXT NOT NULL DEFAULT '',
      duration_sec REAL NOT NULL DEFAULT 0,
      stream_url TEXT NOT NULL DEFAULT '',
      external_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS listen_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      played_at TEXT NOT NULL,
      progress_sec REAL NOT NULL DEFAULT 0,
      duration_sec REAL NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS search_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query TEXT NOT NULL,
      normalized_query TEXT NOT NULL UNIQUE,
      searched_at TEXT NOT NULL,
      search_count INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS reactions (
      track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
      reaction TEXT NOT NULL CHECK (reaction IN ('like', 'dislike')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watch_later (
      track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      added_at TEXT NOT NULL,
      UNIQUE(playlist_id, track_id)
    );

    CREATE TABLE IF NOT EXISTS followed_artists (
      id TEXT PRIMARY KEY,
      artist_name TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'general',
      artwork_url TEXT NOT NULL DEFAULT '',
      followed_at TEXT NOT NULL,
      UNIQUE(artist_name, source)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_cache (
      cache_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      response_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
    CREATE INDEX IF NOT EXISTS idx_tracks_source ON tracks(source);
    CREATE INDEX IF NOT EXISTS idx_listen_history_track_id ON listen_history(track_id);
    CREATE INDEX IF NOT EXISTS idx_listen_history_played_at ON listen_history(played_at DESC);
    CREATE INDEX IF NOT EXISTS idx_search_history_searched_at ON search_history(searched_at DESC);
    CREATE INDEX IF NOT EXISTS idx_playlist_items_order ON playlist_items(playlist_id, position ASC);
    CREATE INDEX IF NOT EXISTS idx_api_cache_expires_at ON api_cache(expires_at);
  `);

  const now = new Date().toISOString();
  const seedSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  `);
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    seedSetting.run(key, value, now);
  }

  // Clean expired cache rows on startup
  db.prepare("DELETE FROM api_cache WHERE expires_at <= ?").run(Date.now());

  dbInstance = db;
  return db;
}

function getDb() {
  return dbInstance || initDb();
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function runInTransaction(fn) {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* ignore */ }
    throw error;
  }
}

// --- Tracks ---
function upsertTrack(input) {
  const track = normalizeTrackInput(input);
  if (!track) return null;
  const db = getDb();
  db.prepare(`
    INSERT INTO tracks (
      id, source, external_id, title, artist, album,
      artwork_url, duration_sec, stream_url, external_url, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      external_id = CASE WHEN excluded.external_id <> '' THEN excluded.external_id ELSE tracks.external_id END,
      title = excluded.title,
      artist = CASE WHEN excluded.artist <> '' THEN excluded.artist ELSE tracks.artist END,
      album = CASE WHEN excluded.album <> '' THEN excluded.album ELSE tracks.album END,
      artwork_url = CASE WHEN excluded.artwork_url <> '' THEN excluded.artwork_url ELSE tracks.artwork_url END,
      duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE tracks.duration_sec END,
      stream_url = CASE WHEN excluded.stream_url <> '' THEN excluded.stream_url ELSE tracks.stream_url END,
      external_url = CASE WHEN excluded.external_url <> '' THEN excluded.external_url ELSE tracks.external_url END
  `).run(
    track.id, track.source, track.external_id, track.title, track.artist,
    track.album, track.artwork_url, track.duration_sec, track.stream_url,
    track.external_url, track.created_at
  );
  return getTrackById(track.id);
}

function upsertTracks(inputs) {
  if (!Array.isArray(inputs) || !inputs.length) return [];
  return runInTransaction((db) => {
    const stmt = db.prepare(`
      INSERT INTO tracks (
        id, source, external_id, title, artist, album,
        artwork_url, duration_sec, stream_url, external_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        external_id = CASE WHEN excluded.external_id <> '' THEN excluded.external_id ELSE tracks.external_id END,
        title = excluded.title,
        artist = CASE WHEN excluded.artist <> '' THEN excluded.artist ELSE tracks.artist END,
        album = CASE WHEN excluded.album <> '' THEN excluded.album ELSE tracks.album END,
        artwork_url = CASE WHEN excluded.artwork_url <> '' THEN excluded.artwork_url ELSE tracks.artwork_url END,
        duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE tracks.duration_sec END,
        stream_url = CASE WHEN excluded.stream_url <> '' THEN excluded.stream_url ELSE tracks.stream_url END,
        external_url = CASE WHEN excluded.external_url <> '' THEN excluded.external_url ELSE tracks.external_url END
    `);
    const saved = [];
    for (const raw of inputs) {
      const t = normalizeTrackInput(raw);
      if (!t) continue;
      stmt.run(
        t.id, t.source, t.external_id, t.title, t.artist,
        t.album, t.artwork_url, t.duration_sec, t.stream_url,
        t.external_url, t.created_at
      );
      saved.push(t);
    }
    return saved;
  });
}

function getTrackById(id) {
  if (typeof id !== "string" || !id) return null;
  return plain(getDb().prepare("SELECT * FROM tracks WHERE id = ?").get(id));
}

// --- API Cache ---
function getApiCache(cacheKey) {
  const row = getDb().prepare(
    "SELECT provider, response_json, expires_at FROM api_cache WHERE cache_key = ? AND expires_at > ?"
  ).get(cacheKey, Date.now());
  if (!row) return null;
  try {
    return {
      provider: row.provider,
      expiresAt: row.expires_at,
      data: JSON.parse(row.response_json)
    };
  } catch {
    getDb().prepare("DELETE FROM api_cache WHERE cache_key = ?").run(cacheKey);
    return null;
  }
}

function setApiCache(cacheKey, provider, data, ttlMs) {
  const db = getDb();
  const expiresAt = Date.now() + ttlMs;
  db.prepare(`
    INSERT INTO api_cache (cache_key, provider, response_json, expires_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      provider = excluded.provider,
      response_json = excluded.response_json,
      expires_at = excluded.expires_at
  `).run(cacheKey, provider, JSON.stringify(data), expiresAt);
  // Lazily prune expired cache entries
  db.prepare("DELETE FROM api_cache WHERE expires_at <= ?").run(Date.now());
}

// --- Settings ---
function parseSettingValue(key, rawValue) {
  if (key === "history_paused" || key === "autoplay_enabled") {
    return rawValue === "true" || rawValue === "1";
  }
  if (key === "default_speed") {
    const n = Number(rawValue);
    return Number.isFinite(n) && n >= 0.25 && n <= 3 ? n : 1;
  }
  return rawValue;
}

function getSettings() {
  const rows = plainAll(getDb().prepare("SELECT key, value FROM settings").all());
  const out = {};
  for (const row of rows) {
    out[row.key] = parseSettingValue(row.key, row.value);
  }
  return out;
}

function getSetting(key) {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? parseSettingValue(key, row.value) : null;
}

function updateSettings(updates) {
  const now = new Date().toISOString();
  return runInTransaction((db) => {
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    for (const [key, value] of Object.entries(updates)) {
      stmt.run(key, String(value), now);
    }
    return getSettings();
  });
}

// --- Search History ---
function recordSearch(query) {
  const cleaned = String(query || "").trim().slice(0, 200);
  const normalized = normalizeQuery(cleaned);
  if (!cleaned || !normalized) return null;
  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(`
    INSERT INTO search_history (query, normalized_query, searched_at, search_count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(normalized_query) DO UPDATE SET
      query = excluded.query,
      searched_at = excluded.searched_at,
      search_count = search_history.search_count + 1
  `).run(cleaned, normalized, now);
  return plain(db.prepare("SELECT * FROM search_history WHERE normalized_query = ?").get(normalized));
}

function listSearchHistory({ limit = 50, q = "" } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const norm = normalizeQuery(q);
  if (norm) {
    return plainAll(getDb().prepare(`
      SELECT * FROM search_history
      WHERE normalized_query LIKE ?
      ORDER BY searched_at DESC
      LIMIT ?
    `).all(`%${norm}%`, safeLimit));
  }
  return plainAll(getDb().prepare(`
    SELECT * FROM search_history
    ORDER BY searched_at DESC
    LIMIT ?
  `).all(safeLimit));
}

function deleteSearchHistoryItem(id) {
  const result = getDb().prepare("DELETE FROM search_history WHERE id = ?").run(id);
  return result.changes > 0;
}

function clearSearchHistory() {
  const result = getDb().prepare("DELETE FROM search_history").run();
  return result.changes;
}

// --- Listen History ---
function logListen({ trackId, progressSec = 0, durationSec = 0, completed = false, updateId = null }) {
  const db = getDb();
  const now = new Date().toISOString();
  const safeProgress = Number.isFinite(progressSec) && progressSec >= 0 ? progressSec : 0;
  const safeDuration = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
  const safeCompleted = completed || (safeDuration > 0 && safeProgress >= safeDuration * 0.92) ? 1 : 0;

  if (updateId !== null && Number.isInteger(updateId) && updateId > 0) {
    const updated = db.prepare(`
      UPDATE listen_history
      SET progress_sec = ?, duration_sec = CASE WHEN ? > 0 THEN ? ELSE duration_sec END,
          completed = CASE WHEN ? = 1 THEN 1 ELSE completed END,
          played_at = ?
      WHERE id = ? AND track_id = ?
    `).run(safeProgress, safeDuration, safeDuration, safeCompleted, now, updateId, trackId);
    if (updated.changes > 0) {
      return plain(db.prepare(`
        SELECT h.*, t.source, t.external_id, t.title, t.artist, t.album, t.artwork_url, t.stream_url, t.external_url
        FROM listen_history h JOIN tracks t ON t.id = h.track_id
        WHERE h.id = ?
      `).get(updateId));
    }
  }

  // Merge rapid updates for the same track within 10 minutes
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = db.prepare(`
    SELECT id FROM listen_history
    WHERE track_id = ? AND played_at >= ?
    ORDER BY played_at DESC LIMIT 1
  `).get(trackId, tenMinAgo);

  if (recent) {
    db.prepare(`
      UPDATE listen_history
      SET progress_sec = ?, duration_sec = CASE WHEN ? > 0 THEN ? ELSE duration_sec END,
          completed = CASE WHEN ? = 1 THEN 1 ELSE completed END,
          played_at = ?
      WHERE id = ?
    `).run(safeProgress, safeDuration, safeDuration, safeCompleted, now, recent.id);
    return plain(db.prepare(`
      SELECT h.*, t.source, t.external_id, t.title, t.artist, t.album, t.artwork_url, t.stream_url, t.external_url
      FROM listen_history h JOIN tracks t ON t.id = h.track_id
      WHERE h.id = ?
    `).get(recent.id));
  }

  const info = db.prepare(`
    INSERT INTO listen_history (track_id, played_at, progress_sec, duration_sec, completed)
    VALUES (?, ?, ?, ?, ?)
  `).run(trackId, now, safeProgress, safeDuration, safeCompleted);

  return plain(db.prepare(`
    SELECT h.*, t.source, t.external_id, t.title, t.artist, t.album, t.artwork_url, t.stream_url, t.external_url
    FROM listen_history h JOIN tracks t ON t.id = h.track_id
    WHERE h.id = ?
  `).get(info.lastInsertRowid));
}

function listListenHistory({ page = 1, limit = 25, q = "" } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 25));
  const offset = (safePage - 1) * safeLimit;
  const norm = normalizeQuery(q);
  const db = getDb();

  if (norm) {
    const pattern = `%${norm}%`;
    const totalRow = db.prepare(`
      SELECT COUNT(*) AS total
      FROM listen_history h JOIN tracks t ON t.id = h.track_id
      WHERE LOWER(t.title) LIKE ? OR LOWER(t.artist) LIKE ?
    `).get(pattern, pattern);
    const items = plainAll(db.prepare(`
      SELECT h.*, t.source, t.external_id, t.title, t.artist, t.album, t.artwork_url, t.stream_url, t.external_url
      FROM listen_history h JOIN tracks t ON t.id = h.track_id
      WHERE LOWER(t.title) LIKE ? OR LOWER(t.artist) LIKE ?
      ORDER BY h.played_at DESC
      LIMIT ? OFFSET ?
    `).all(pattern, pattern, safeLimit, offset));
    return { items, page: safePage, limit: safeLimit, total: totalRow ? totalRow.total : 0 };
  }

  const totalRow = db.prepare("SELECT COUNT(*) AS total FROM listen_history").get();
  const items = plainAll(db.prepare(`
    SELECT h.*, t.source, t.external_id, t.title, t.artist, t.album, t.artwork_url, t.stream_url, t.external_url
    FROM listen_history h JOIN tracks t ON t.id = h.track_id
    ORDER BY h.played_at DESC
    LIMIT ? OFFSET ?
  `).all(safeLimit, offset));
  return { items, page: safePage, limit: safeLimit, total: totalRow ? totalRow.total : 0 };
}

function deleteListenHistoryItem(id) {
  return getDb().prepare("DELETE FROM listen_history WHERE id = ?").run(id).changes > 0;
}

function clearListenHistory() {
  return getDb().prepare("DELETE FROM listen_history").run().changes;
}

// --- Reactions ---
function setReaction(trackId, reaction) {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO reactions (track_id, reaction, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(track_id) DO UPDATE SET reaction = excluded.reaction, updated_at = excluded.updated_at
  `).run(trackId, reaction, now);
  return plain(getDb().prepare("SELECT * FROM reactions WHERE track_id = ?").get(trackId));
}

function deleteReaction(trackId) {
  return getDb().prepare("DELETE FROM reactions WHERE track_id = ?").run(trackId).changes > 0;
}

function listLikedTracks() {
  return plainAll(getDb().prepare(`
    SELECT t.*, r.updated_at AS liked_at
    FROM reactions r JOIN tracks t ON t.id = r.track_id
    WHERE r.reaction = 'like'
    ORDER BY r.updated_at DESC
  `).all());
}

function listReactions() {
  return plainAll(getDb().prepare("SELECT * FROM reactions ORDER BY updated_at DESC").all());
}

function getDislikedTrackIds() {
  return new Set(
    getDb().prepare("SELECT track_id FROM reactions WHERE reaction = 'dislike'").all().map((r) => r.track_id)
  );
}

// --- Watch Later ---
function listWatchLater() {
  return plainAll(getDb().prepare(`
    SELECT w.track_id, w.added_at, t.source, t.external_id, t.title, t.artist, t.album,
           t.artwork_url, t.duration_sec, t.stream_url, t.external_url
    FROM watch_later w JOIN tracks t ON t.id = w.track_id
    ORDER BY w.added_at DESC
  `).all());
}

function addWatchLater(trackId) {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO watch_later (track_id, added_at) VALUES (?, ?)
    ON CONFLICT(track_id) DO UPDATE SET added_at = excluded.added_at
  `).run(trackId, now);
  return plain(getDb().prepare(`
    SELECT w.track_id, w.added_at, t.source, t.external_id, t.title, t.artist, t.album,
           t.artwork_url, t.duration_sec, t.stream_url, t.external_url
    FROM watch_later w JOIN tracks t ON t.id = w.track_id
    WHERE w.track_id = ?
  `).get(trackId));
}

function removeWatchLater(trackId) {
  return getDb().prepare("DELETE FROM watch_later WHERE track_id = ?").run(trackId).changes > 0;
}

// --- Playlists ---
function getPlaylistItems(playlistId) {
  return plainAll(getDb().prepare(`
    SELECT pi.id, pi.playlist_id, pi.track_id, pi.position, pi.added_at,
           t.source, t.external_id, t.title, t.artist, t.album,
           t.artwork_url, t.duration_sec, t.stream_url, t.external_url
    FROM playlist_items pi JOIN tracks t ON t.id = pi.track_id
    WHERE pi.playlist_id = ?
    ORDER BY pi.position ASC, pi.id ASC
  `).all(playlistId));
}

function listPlaylists() {
  const playlists = plainAll(getDb().prepare("SELECT * FROM playlists ORDER BY updated_at DESC, created_at DESC").all());
  return playlists.map((pl) => ({ ...pl, items: getPlaylistItems(pl.id) }));
}

function getPlaylistById(playlistId) {
  const pl = plain(getDb().prepare("SELECT * FROM playlists WHERE id = ?").get(playlistId));
  if (!pl) return null;
  return { ...pl, items: getPlaylistItems(playlistId) };
}

function createPlaylist({ name, description = "" }) {
  const id = makeDbId("playlist");
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO playlists (id, name, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, name, description, now, now);
  return getPlaylistById(id);
}

function updatePlaylist(playlistId, { name, description }) {
  const existing = getDb().prepare("SELECT * FROM playlists WHERE id = ?").get(playlistId);
  if (!existing) return null;
  const nextName = name !== undefined ? name : existing.name;
  const nextDesc = description !== undefined ? description : existing.description;
  const now = new Date().toISOString();
  getDb().prepare(`
    UPDATE playlists SET name = ?, description = ?, updated_at = ? WHERE id = ?
  `).run(nextName, nextDesc, now, playlistId);
  return getPlaylistById(playlistId);
}

function deletePlaylist(playlistId) {
  return getDb().prepare("DELETE FROM playlists WHERE id = ?").run(playlistId).changes > 0;
}

function addPlaylistItem(playlistId, trackId) {
  const existingPl = getDb().prepare("SELECT id FROM playlists WHERE id = ?").get(playlistId);
  if (!existingPl) return { error: "playlist_not_found" };

  return runInTransaction((db) => {
    const dup = db.prepare(
      "SELECT id FROM playlist_items WHERE playlist_id = ? AND track_id = ?"
    ).get(playlistId, trackId);
    if (dup) return { error: "duplicate", playlist: getPlaylistById(playlistId) };

    const posRow = db.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM playlist_items WHERE playlist_id = ?"
    ).get(playlistId);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO playlist_items (playlist_id, track_id, position, added_at)
      VALUES (?, ?, ?, ?)
    `).run(playlistId, trackId, posRow.next_pos, now);
    db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(now, playlistId);
    return { playlist: getPlaylistById(playlistId) };
  });
}

function removePlaylistItem(playlistId, trackId) {
  const existingPl = getDb().prepare("SELECT id FROM playlists WHERE id = ?").get(playlistId);
  if (!existingPl) return { error: "playlist_not_found" };

  return runInTransaction((db) => {
    const deleted = db.prepare(
      "DELETE FROM playlist_items WHERE playlist_id = ? AND track_id = ?"
    ).run(playlistId, trackId);
    if (deleted.changes === 0) return { error: "item_not_found" };

    const remaining = db.prepare(
      "SELECT id FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC, id ASC"
    ).all(playlistId);
    const updatePos = db.prepare("UPDATE playlist_items SET position = ? WHERE id = ?");
    remaining.forEach((row, idx) => updatePos.run(idx, row.id));
    db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), playlistId);
    return { playlist: getPlaylistById(playlistId) };
  });
}

function reorderPlaylistItems(playlistId, trackIds) {
  const existingPl = getDb().prepare("SELECT id FROM playlists WHERE id = ?").get(playlistId);
  if (!existingPl) return { error: "playlist_not_found" };

  return runInTransaction((db) => {
    const currentRows = db.prepare(
      "SELECT track_id FROM playlist_items WHERE playlist_id = ?"
    ).all(playlistId);
    const currentSet = new Set(currentRows.map((r) => r.track_id));
    const uniqueIncoming = new Set(trackIds);
    if (uniqueIncoming.size !== currentSet.size || !trackIds.every((id) => currentSet.has(id))) {
      return { error: "invalid_order" };
    }
    const updatePos = db.prepare(
      "UPDATE playlist_items SET position = ? WHERE playlist_id = ? AND track_id = ?"
    );
    trackIds.forEach((trackId, index) => updatePos.run(index, playlistId, trackId));
    db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), playlistId);
    return { playlist: getPlaylistById(playlistId) };
  });
}

// --- Followed Artists ---
function listFollowedArtists() {
  return plainAll(getDb().prepare("SELECT * FROM followed_artists ORDER BY followed_at DESC").all());
}

function followArtist({ artistName, source = "general", artworkUrl = "" }) {
  const cleanedName = String(artistName || "").trim().slice(0, 200);
  if (!cleanedName) return null;
  const safeSource = typeof source === "string" && source.trim() ? source.trim().toLowerCase().slice(0, 40) : "general";
  const safeArt = safeHttpsUrl(artworkUrl);
  const existing = getDb().prepare(
    "SELECT * FROM followed_artists WHERE LOWER(artist_name) = LOWER(?) AND source = ?"
  ).get(cleanedName, safeSource);
  if (existing) {
    if (safeArt && safeArt !== existing.artwork_url) {
      getDb().prepare("UPDATE followed_artists SET artwork_url = ? WHERE id = ?").run(safeArt, existing.id);
    }
    return plain(getDb().prepare("SELECT * FROM followed_artists WHERE id = ?").get(existing.id));
  }
  const id = makeDbId("artist");
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO followed_artists (id, artist_name, source, artwork_url, followed_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, cleanedName, safeSource, safeArt, now);
  return plain(getDb().prepare("SELECT * FROM followed_artists WHERE id = ?").get(id));
}

function unfollowArtist(id) {
  return getDb().prepare("DELETE FROM followed_artists WHERE id = ?").run(id).changes > 0;
}

// --- Autocomplete, Home Feed & Related ---
function scoreMatchTier(haystack, needle) {
  const h = String(haystack || "").toLocaleLowerCase();
  const n = String(needle || "").toLocaleLowerCase();
  if (!h || !n) return 0;
  if (h.startsWith(n)) return 3;
  // Word-boundary start match (Unicode-safe)
  const words = h.split(/[\s\-–—_.,()[\]{}|/]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(n))) return 2;
  if (h.includes(n)) return 1;
  return 0;
}

function getSuggestions(prefix) {
  const norm = normalizeQuery(prefix);
  const db = getDb();
  const seen = new Set();
  const suggestions = [];
  const MAX_SUGGESTIONS = 10;

  const push = (type, text, extra = {}) => {
    const clean = String(text || "").trim();
    if (!clean) return;
    const key = `${type}|${clean.toLocaleLowerCase()}`;
    if (seen.has(key) || suggestions.length >= MAX_SUGGESTIONS) return;
    seen.add(key);
    suggestions.push({ type, text: clean, ...extra });
  };

  if (!norm) {
    for (const row of db.prepare("SELECT id, query, search_count, searched_at FROM search_history ORDER BY searched_at DESC LIMIT 8").all()) {
      push("history", row.query, { id: row.id, search_count: row.search_count });
    }
    for (const row of db.prepare("SELECT artist_name FROM followed_artists ORDER BY followed_at DESC LIMIT 2").all()) {
      push("artist", row.artist_name);
    }
    return suggestions;
  }

  // Tiered ranking: prefix > word-boundary > substring, then search_count, then recency
  const historyRows = plainAll(db.prepare(`
    SELECT id, query, normalized_query, search_count, searched_at
    FROM search_history
    WHERE normalized_query LIKE ?
    ORDER BY search_count DESC, searched_at DESC
    LIMIT 60
  `).all(`%${norm}%`));

  const rankedHistory = historyRows
    .map((row) => ({ row, tier: scoreMatchTier(row.normalized_query, norm) }))
    .filter((item) => item.tier > 0)
    .sort((a, b) =>
      b.tier - a.tier ||
      (b.row.search_count || 0) - (a.row.search_count || 0) ||
      String(b.row.searched_at || "").localeCompare(String(a.row.searched_at || ""))
    );

  for (const item of rankedHistory.slice(0, 6)) {
    push("history", item.row.query, { id: item.row.id, search_count: item.row.search_count });
  }

  const artistRows = plainAll(db.prepare(`
    SELECT artist_name FROM followed_artists
    WHERE LOWER(artist_name) LIKE ?
    ORDER BY followed_at DESC
    LIMIT 8
  `).all(`%${norm}%`));
  artistRows
    .sort((a, b) => scoreMatchTier(b.artist_name, norm) - scoreMatchTier(a.artist_name, norm))
    .slice(0, 3)
    .forEach((row) => push("artist", row.artist_name));

  const trackRows = plainAll(db.prepare(`
    SELECT id, title, artist FROM tracks
    WHERE LOWER(title) LIKE ? OR LOWER(artist) LIKE ?
    ORDER BY created_at DESC
    LIMIT 24
  `).all(`%${norm}%`, `%${norm}%`));
  trackRows
    .sort((a, b) =>
      Math.max(scoreMatchTier(b.title, norm), scoreMatchTier(b.artist, norm)) -
      Math.max(scoreMatchTier(a.title, norm), scoreMatchTier(a.artist, norm))
    )
    .slice(0, 5)
    .forEach((row) => push("track", row.title, { trackId: row.id, artist: row.artist }));

  return suggestions;
}

function getHomeFeedData() {
  const db = getDb();
  const disliked = getDislikedTrackIds();

  const continueRows = plainAll(db.prepare(`
    SELECT h.id AS history_id, h.played_at, h.progress_sec, h.duration_sec AS history_duration_sec,
           t.*
    FROM listen_history h
    JOIN tracks t ON t.id = h.track_id
    WHERE h.completed = 0 AND h.progress_sec > 0
    ORDER BY h.played_at DESC
    LIMIT 30
  `).all());
  const continueSeen = new Set();
  const continueListening = [];
  for (const row of continueRows) {
    if (continueSeen.has(row.id) || disliked.has(row.id)) continue;
    continueSeen.add(row.id);
    continueListening.push(row);
    if (continueListening.length >= 10) break;
  }

  const recentRows = plainAll(db.prepare(`
    SELECT h.id AS history_id, h.played_at, h.progress_sec, h.completed, t.*
    FROM listen_history h
    JOIN tracks t ON t.id = h.track_id
    ORDER BY h.played_at DESC
    LIMIT 40
  `).all());
  const recentSeen = new Set();
  const recentlyPlayed = [];
  for (const row of recentRows) {
    if (recentSeen.has(row.id)) continue;
    recentSeen.add(row.id);
    recentlyPlayed.push(row);
    if (recentlyPlayed.length >= 12) break;
  }

  const mostPlayed = plainAll(db.prepare(`
    SELECT t.*, COUNT(h.id) AS play_count, MAX(h.played_at) AS last_played_at
    FROM listen_history h
    JOIN tracks t ON t.id = h.track_id
    LEFT JOIN reactions r ON r.track_id = t.id
    WHERE COALESCE(r.reaction, '') <> 'dislike'
    GROUP BY t.id
    ORDER BY play_count DESC, last_played_at DESC
    LIMIT 12
  `).all());

  // Build artist affinity list from followed artists, liked tracks, and most played
  const likedArtists = db.prepare(`
    SELECT t.artist FROM reactions r JOIN tracks t ON t.id = r.track_id
    WHERE r.reaction = 'like' AND t.artist <> ''
  `).all().map((r) => r.artist.toLocaleLowerCase());
  const followedArtists = db.prepare(
    "SELECT artist_name FROM followed_artists"
  ).all().map((r) => r.artist_name.toLocaleLowerCase());
  const topArtists = mostPlayed.map((t) => (t.artist || "").toLocaleLowerCase()).filter(Boolean);
  const affinity = new Set([...followedArtists, ...likedArtists, ...topArtists]);

  const candidates = plainAll(db.prepare(`
    SELECT t.*, COALESCE(r.reaction, '') AS reaction
    FROM tracks t
    LEFT JOIN reactions r ON r.track_id = t.id
    WHERE COALESCE(r.reaction, '') <> 'dislike'
    ORDER BY t.created_at DESC
    LIMIT 120
  `).all());

  const recommended = candidates
    .filter((track) => !continueSeen.has(track.id))
    .map((track) => {
      const artistLower = (track.artist || "").toLocaleLowerCase();
      let score = 0;
      if (track.reaction === "like") score += 4;
      if (affinity.has(artistLower)) score += 3;
      for (const a of affinity) {
        if (a && a.length >= 3 && artistLower.includes(a)) score += 2;
      }
      if (track.source === "youtube" || track.source === "audius") score += 1;
      return { track, score };
    })
    .filter((item) => item.score > 0 || affinity.size === 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((item) => item.track);

  return { continueListening, recentlyPlayed, mostPlayed, recommended };
}

function getRelatedTracks(trackId, limit = 15) {
  const target = getTrackById(trackId);
  if (!target) return null;
  const db = getDb();
  const stopWords = new Set(["the", "and", "for", "with", "from", "song", "video", "official", "full", "audio", "music", "feat"]);
  const tokens = new Set(
    `${target.title} ${target.artist}`
      .toLocaleLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((w) => w.length >= 3 && !stopWords.has(w))
  );
  const targetArtist = (target.artist || "").toLocaleLowerCase();

  const rows = plainAll(db.prepare(`
    SELECT t.*, COALESCE(r.reaction, '') AS reaction,
           (SELECT COUNT(*) FROM listen_history h WHERE h.track_id = t.id) AS play_count
    FROM tracks t
    LEFT JOIN reactions r ON r.track_id = t.id
    WHERE t.id <> ? AND COALESCE(r.reaction, '') <> 'dislike'
    ORDER BY t.created_at DESC
    LIMIT 200
  `).all(trackId));

  const scored = rows.map((row) => {
    let score = 0;
    const rowArtist = (row.artist || "").toLocaleLowerCase();
    const rowTitle = (row.title || "").toLocaleLowerCase();
    if (targetArtist && rowArtist === targetArtist) score += 6;
    else if (targetArtist && rowArtist.includes(targetArtist)) score += 4;
    for (const word of tokens) {
      if (rowTitle.includes(word)) score += 2;
      if (rowArtist.includes(word)) score += 2;
    }
    if (row.reaction === "like") score += 3;
    if (row.play_count > 0) score += Math.min(3, row.play_count);
    if (row.source === target.source) score += 1;
    return { row, score };
  });

  scored.sort((a, b) => b.score - a.score || b.row.play_count - a.row.play_count);
  return {
    track: target,
    related: scored.slice(0, Math.min(30, Math.max(1, limit))).map((entry) => entry.row)
  };
}

function getRecentCatalogFallback(limit = 15) {
  return plainAll(getDb().prepare(`
    SELECT t.* FROM tracks t
    LEFT JOIN reactions r ON r.track_id = t.id
    WHERE COALESCE(r.reaction, '') <> 'dislike' AND t.source IN ('audius', 'youtube')
    ORDER BY t.created_at DESC
    LIMIT ?
  `).all(limit));
}

function exportAllData() {
  const db = getDb();
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    tracks: plainAll(db.prepare("SELECT * FROM tracks ORDER BY created_at DESC").all()),
    listen_history: plainAll(db.prepare("SELECT * FROM listen_history ORDER BY played_at DESC").all()),
    search_history: plainAll(db.prepare("SELECT * FROM search_history ORDER BY searched_at DESC").all()),
    reactions: plainAll(db.prepare("SELECT * FROM reactions ORDER BY updated_at DESC").all()),
    watch_later: plainAll(db.prepare("SELECT * FROM watch_later ORDER BY added_at DESC").all()),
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
