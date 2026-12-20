const express = require("express");
const config = require("../config");
const db = require("../db");

const router = express.Router();

// Never edge-cache per-user library/history/settings/health responses
router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function parsePositiveId(value) {
  const num = Number.parseInt(String(value || ""), 10);
  return Number.isInteger(num) && num > 0 && String(num) === String(value).trim() ? num : null;
}

function resolveTrackIdFromBody(body) {
  if (!body || typeof body !== "object") return { error: "Request body is required." };
  if (body.track && typeof body.track === "object") {
    const saved = db.upsertTrack(body.track);
    if (!saved) return { error: "Invalid track metadata." };
    return { trackId: saved.id, track: saved };
  }
  const trackId = typeof body.trackId === "string"
    ? body.trackId.trim()
    : typeof body.track_id === "string"
      ? body.track_id.trim()
      : "";
  if (!trackId) return { error: "Provide either 'trackId' or a valid 'track' object." };
  const existing = db.getTrackById(trackId);
  if (!existing) return { error: "Track not found. Provide 'track' metadata to save it.", notFound: true };
  return { trackId: existing.id, track: existing };
}

function dateBucketLabel(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toISOString().slice(0, 10);
}

// --- Health ---
router.get("/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    app: "Akilan Music World",
    status: "ok",
    uptimeSec: Math.round(process.uptime()),
    db: config.DB_MODE,
    serverless: config.IS_SERVERLESS,
    youtubeConfigured: Boolean(config.YOUTUBE_API_KEY),
    cacheTtlHours: config.CACHE_TTL_HOURS,
    timestamp: new Date().toISOString()
  });
});

// --- Bootstrap (single fast hydration call) ---
router.get("/bootstrap", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({
      serverless: config.IS_SERVERLESS,
      youtubeConfigured: Boolean(config.YOUTUBE_API_KEY),
      likedTracks: db.listLikedTracks(),
      reactions: db.listReactions(),
      watchLater: db.listWatchLater(),
      playlists: db.listPlaylists(),
      followedArtists: db.listFollowedArtists(),
      searchHistory: db.listSearchHistory({ limit: 40 }),
      settings: db.getSettings()
    });
  } catch (error) {
    next(error);
  }
});

// --- Listen History ---
router.get("/history", (req, res, next) => {
  try {
    const page = Number.parseInt(String(req.query.page || "1"), 10) || 1;
    const limit = Number.parseInt(String(req.query.limit || "25"), 10) || 25;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
    const result = db.listListenHistory({ page, limit, q });

    if (req.query.grouped === "true") {
      const groupedMap = new Map();
      for (const item of result.items) {
        const label = dateBucketLabel(item.played_at);
        if (!groupedMap.has(label)) groupedMap.set(label, []);
        groupedMap.get(label).push(item);
      }
      result.groups = Array.from(groupedMap.entries()).map(([label, items]) => ({ label, items }));
    }

    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/history", (req, res, next) => {
  try {
    if (db.getSetting("history_paused") && (!req.body || req.body.force !== true)) {
      res.status(200).json({ paused: true, entry: null });
      return;
    }
    const resolved = resolveTrackIdFromBody(req.body);
    if (resolved.error) {
      res.status(resolved.notFound ? 404 : 400).json({ error: resolved.error });
      return;
    }
    const progressRaw = Number(req.body.progress_sec ?? req.body.progressSec ?? 0);
    const durationRaw = Number(req.body.duration_sec ?? req.body.durationSec ?? resolved.track.duration_sec ?? 0);
    const completed = req.body.completed === true || req.body.completed === 1;
    const updateIdRaw = req.body.id;
    const updateId = updateIdRaw !== undefined && updateIdRaw !== null ? parsePositiveId(updateIdRaw) : null;

    const entry = db.logListen({
      trackId: resolved.trackId,
      progressSec: Number.isFinite(progressRaw) && progressRaw >= 0 ? progressRaw : 0,
      durationSec: Number.isFinite(durationRaw) && durationRaw >= 0 ? durationRaw : 0,
      completed,
      updateId
    });
    res.status(201).json({ paused: false, entry });
  } catch (error) {
    next(error);
  }
});

router.delete("/history/:id", (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "History entry id must be a positive integer." });
      return;
    }
    if (!db.deleteListenHistoryItem(id)) {
      res.status(404).json({ error: "History entry not found." });
      return;
    }
    res.json({ deleted: true, id });
  } catch (error) {
    next(error);
  }
});

router.delete("/history", (req, res, next) => {
  try {
    const deletedCount = db.clearListenHistory();
    res.json({ deleted: true, deletedCount });
  } catch (error) {
    next(error);
  }
});

// --- Search History ---
router.get("/search-history", (req, res, next) => {
  try {
    const limit = Number.parseInt(String(req.query.limit || "50"), 10) || 50;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
    res.json({ items: db.listSearchHistory({ limit, q }) });
  } catch (error) {
    next(error);
  }
});

router.delete("/search-history/:id", (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Search history id must be a positive integer." });
      return;
    }
    if (!db.deleteSearchHistoryItem(id)) {
      res.status(404).json({ error: "Search history entry not found." });
      return;
    }
    res.json({ deleted: true, id });
  } catch (error) {
    next(error);
  }
});

router.delete("/search-history", (req, res, next) => {
  try {
    const deletedCount = db.clearSearchHistory();
    res.json({ deleted: true, deletedCount });
  } catch (error) {
    next(error);
  }
});

// --- Reactions ---
router.get("/reactions", (req, res, next) => {
  try {
    res.json({
      items: db.listReactions(),
      likedTracks: db.listLikedTracks()
    });
  } catch (error) {
    next(error);
  }
});

router.put("/tracks/:id/reaction", (req, res, next) => {
  try {
    const trackId = String(req.params.id || "").trim();
    const reaction = req.body && typeof req.body.reaction === "string" ? req.body.reaction.trim().toLowerCase() : "";
    if (!trackId || !["like", "dislike"].includes(reaction)) {
      res.status(400).json({ error: "Body must include reaction: 'like' or 'dislike'." });
      return;
    }
    if (req.body.track && typeof req.body.track === "object") {
      db.upsertTrack({ ...req.body.track, id: trackId });
    }
    if (!db.getTrackById(trackId)) {
      res.status(404).json({ error: "Track not found. Provide 'track' metadata to save it first." });
      return;
    }
    const saved = db.setReaction(trackId, reaction);
    res.json(saved);
  } catch (error) {
    next(error);
  }
});

router.delete("/tracks/:id/reaction", (req, res, next) => {
  try {
    const trackId = String(req.params.id || "").trim();
    if (!trackId) {
      res.status(400).json({ error: "Track id is required." });
      return;
    }
    db.deleteReaction(trackId);
    res.json({ deleted: true, track_id: trackId });
  } catch (error) {
    next(error);
  }
});

// --- Watch Later ---
router.get("/watch-later", (req, res, next) => {
  try {
    res.json({ items: db.listWatchLater() });
  } catch (error) {
    next(error);
  }
});

router.post("/watch-later", (req, res, next) => {
  try {
    const resolved = resolveTrackIdFromBody(req.body);
    if (resolved.error) {
      res.status(resolved.notFound ? 404 : 400).json({ error: resolved.error });
      return;
    }
    const saved = db.addWatchLater(resolved.trackId);
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
});

router.delete("/watch-later/:trackId", (req, res, next) => {
  try {
    const trackId = String(req.params.trackId || "").trim();
    if (!trackId) {
      res.status(400).json({ error: "trackId is required." });
      return;
    }
    if (!db.removeWatchLater(trackId)) {
      res.status(404).json({ error: "Track not found in Listen Later." });
      return;
    }
    res.json({ deleted: true, track_id: trackId });
  } catch (error) {
    next(error);
  }
});

// --- Playlists ---
router.get("/playlists", (req, res, next) => {
  try {
    res.json({ playlists: db.listPlaylists() });
  } catch (error) {
    next(error);
  }
});

router.get("/playlists/:id", (req, res, next) => {
  try {
    const playlist = db.getPlaylistById(String(req.params.id || "").trim());
    if (!playlist) {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    res.json(playlist);
  } catch (error) {
    next(error);
  }
});

router.post("/playlists", (req, res, next) => {
  try {
    const name = req.body && typeof req.body.name === "string" ? req.body.name.trim().slice(0, 80) : "";
    const description = req.body && typeof req.body.description === "string" ? req.body.description.trim().slice(0, 400) : "";
    if (!name) {
      res.status(400).json({ error: "Playlist 'name' is required." });
      return;
    }
    res.status(201).json(db.createPlaylist({ name, description }));
  } catch (error) {
    next(error);
  }
});

router.patch("/playlists/:id", (req, res, next) => {
  try {
    const playlistId = String(req.params.id || "").trim();
    const updates = {};
    if (req.body && req.body.name !== undefined) {
      if (typeof req.body.name !== "string" || !req.body.name.trim()) {
        res.status(400).json({ error: "Playlist 'name' must be a non-empty string." });
        return;
      }
      updates.name = req.body.name.trim().slice(0, 80);
    }
    if (req.body && req.body.description !== undefined) {
      if (typeof req.body.description !== "string") {
        res.status(400).json({ error: "Playlist 'description' must be a string." });
        return;
      }
      updates.description = req.body.description.trim().slice(0, 400);
    }
    const updated = db.updatePlaylist(playlistId, updates);
    if (!updated) {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.delete("/playlists/:id", (req, res, next) => {
  try {
    const playlistId = String(req.params.id || "").trim();
    if (!db.deletePlaylist(playlistId)) {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    res.json({ deleted: true, id: playlistId });
  } catch (error) {
    next(error);
  }
});

router.post("/playlists/:id/items", (req, res, next) => {
  try {
    const playlistId = String(req.params.id || "").trim();
    const resolved = resolveTrackIdFromBody(req.body);
    if (resolved.error) {
      res.status(resolved.notFound ? 404 : 400).json({ error: resolved.error });
      return;
    }
    const result = db.addPlaylistItem(playlistId, resolved.trackId);
    if (result.error === "playlist_not_found") {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    if (result.error === "duplicate") {
      res.status(409).json({ error: "Track is already in this playlist.", playlist: result.playlist });
      return;
    }
    res.status(201).json(result.playlist);
  } catch (error) {
    next(error);
  }
});

router.delete("/playlists/:id/items/:trackId", (req, res, next) => {
  try {
    const playlistId = String(req.params.id || "").trim();
    const trackId = String(req.params.trackId || "").trim();
    const result = db.removePlaylistItem(playlistId, trackId);
    if (result.error === "playlist_not_found") {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    if (result.error === "item_not_found") {
      res.status(404).json({ error: "Track not found in playlist." });
      return;
    }
    res.json(result.playlist);
  } catch (error) {
    next(error);
  }
});

router.put("/playlists/:id/reorder", (req, res, next) => {
  try {
    const playlistId = String(req.params.id || "").trim();
    const trackIds = req.body && Array.isArray(req.body.trackIds)
      ? req.body.trackIds.map((id) => (typeof id === "string" ? id.trim() : "")).filter(Boolean)
      : null;
    if (!trackIds || trackIds.length !== (req.body.trackIds || []).length) {
      res.status(400).json({ error: "Body must include a 'trackIds' array of strings." });
      return;
    }
    const result = db.reorderPlaylistItems(playlistId, trackIds);
    if (result.error === "playlist_not_found") {
      res.status(404).json({ error: "Playlist not found." });
      return;
    }
    if (result.error === "invalid_order") {
      res.status(400).json({ error: "'trackIds' must match the exact set of tracks currently in this playlist." });
      return;
    }
    res.json(result.playlist);
  } catch (error) {
    next(error);
  }
});

// --- Followed Artists ---
router.get("/artists/followed", (req, res, next) => {
  try {
    res.json({ artists: db.listFollowedArtists() });
  } catch (error) {
    next(error);
  }
});

router.post("/artists/follow", (req, res, next) => {
  try {
    const body = req.body || {};
    const artistName = typeof body.artist_name === "string"
      ? body.artist_name
      : typeof body.artistName === "string"
        ? body.artistName
        : "";
    if (!artistName.trim()) {
      res.status(400).json({ error: "'artist_name' is required." });
      return;
    }
    const saved = db.followArtist({
      artistName,
      source: typeof body.source === "string" ? body.source : "general",
      artworkUrl: typeof body.artwork_url === "string" ? body.artwork_url : (typeof body.artworkUrl === "string" ? body.artworkUrl : "")
    });
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
});

router.delete("/artists/follow/:id", (req, res, next) => {
  try {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ error: "Artist follow id is required." });
      return;
    }
    if (!db.unfollowArtist(id)) {
      res.status(404).json({ error: "Followed artist not found." });
      return;
    }
    res.json({ deleted: true, id });
  } catch (error) {
    next(error);
  }
});

// --- Settings ---
router.get("/settings", (req, res, next) => {
  try {
    res.json(db.getSettings());
  } catch (error) {
    next(error);
  }
});

router.patch("/settings", (req, res, next) => {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "Request body must be a JSON object." });
      return;
    }
    const updates = {};
    if (Object.prototype.hasOwnProperty.call(body, "history_paused")) {
      if (typeof body.history_paused !== "boolean") {
        res.status(400).json({ error: "'history_paused' must be a boolean." });
        return;
      }
      updates.history_paused = body.history_paused ? "true" : "false";
    }
    if (Object.prototype.hasOwnProperty.call(body, "autoplay_enabled")) {
      if (typeof body.autoplay_enabled !== "boolean") {
        res.status(400).json({ error: "'autoplay_enabled' must be a boolean." });
        return;
      }
      updates.autoplay_enabled = body.autoplay_enabled ? "true" : "false";
    }
    if (Object.prototype.hasOwnProperty.call(body, "default_speed")) {
      const speed = Number(body.default_speed);
      if (!Number.isFinite(speed) || speed < 0.25 || speed > 3) {
        res.status(400).json({ error: "'default_speed' must be a number between 0.25 and 3." });
        return;
      }
      updates.default_speed = String(speed);
    }
    if (!Object.keys(updates).length) {
      res.status(400).json({ error: "No valid settings provided (allowed: history_paused, autoplay_enabled, default_speed)." });
      return;
    }
    res.json(db.updateSettings(updates));
  } catch (error) {
    next(error);
  }
});

// --- Backup Export ---
router.get("/export", (req, res, next) => {
  try {
    const data = db.exportAllData();
    res.setHeader("Content-Disposition", 'attachment; filename="akilan-music-world-backup.json"');
    res.json(data);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
