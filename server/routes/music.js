const express = require("express");
const rateLimit = require("express-rate-limit");
const config = require("../config");
const db = require("../db");
const providers = require("../services/musicProviders");

const router = express.Router();
const ALLOWED_SOURCES = new Set(["all", "youtube", "audius", "itunes"]);
const EDGE_CACHE_HEADER = "public, s-maxage=300, stale-while-revalidate=900";

function setPublicEdgeCache(res) {
  res.setHeader("Cache-Control", EDGE_CACHE_HEADER);
}

const upstreamLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many search requests. Please wait a moment and try again." }
});

router.get("/search", upstreamLimiter, async (req, res, next) => {
  try {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!rawQuery) {
      res.status(400).json({ error: "Query parameter 'q' is required." });
      return;
    }
    if (rawQuery.length > 200) {
      res.status(400).json({ error: "Query parameter 'q' must be 200 characters or fewer." });
      return;
    }

    const source = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "all";
    if (!ALLOWED_SOURCES.has(source)) {
      res.status(400).json({ error: "Query parameter 'source' must be one of: all, youtube, audius, itunes." });
      return;
    }

    const result = await providers.unifiedSearch(rawQuery, source);

    const shouldTrack = req.query.track !== "false";
    const historyPaused = Boolean(db.getSetting("history_paused"));
    if (shouldTrack && !historyPaused) {
      try { db.recordSearch(rawQuery); } catch { /* ignore history write failures */ }
    }

    setPublicEdgeCache(res);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/artist", upstreamLimiter, async (req, res, next) => {
  try {
    const rawName = typeof req.query.name === "string" ? req.query.name.trim() : "";
    if (!rawName) {
      res.status(400).json({ error: "Query parameter 'name' is required." });
      return;
    }
    if (rawName.length > 120) {
      res.status(400).json({ error: "Artist name must be 120 characters or fewer." });
      return;
    }
    const result = await providers.getArtistTracks(rawName);
    setPublicEdgeCache(res);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/lyrics", upstreamLimiter, async (req, res, next) => {
  try {
    const title = typeof req.query.title === "string" ? req.query.title.trim() : "";
    if (!title) {
      res.status(400).json({ error: "Query parameter 'title' is required." });
      return;
    }
    if (title.length > 240) {
      res.status(400).json({ error: "Query parameter 'title' is too long." });
      return;
    }
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 200) : "";
    const album = typeof req.query.album === "string" ? req.query.album.trim().slice(0, 200) : "";
    const source = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "";
    const rawDuration = Number(req.query.duration);
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(rawDuration, 86400) : 0;

    const lyrics = await providers.fetchLyrics({ title, artist, album, duration, source });
    setPublicEdgeCache(res);
    res.json(lyrics);
  } catch (error) {
    res.status(502).json({
      error: error && error.message ? error.message : "Lyrics service is temporarily unavailable.",
      plainLyrics: "",
      syncedLyrics: ""
    });
  }
});

router.get("/trending", upstreamLimiter, async (req, res, next) => {
  try {
    const category = typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "all";
    const trending = await providers.getTrendingTracks(category);
    const disliked = db.getDislikedTrackIds();
    const filterDisliked = (list) => (Array.isArray(list) ? list.filter((track) => track && !disliked.has(track.id)) : []);
    res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=3600");
    res.json({
      ...trending,
      tracks: filterDisliked(trending.tracks),
      chartTracks: filterDisliked(trending.chartTracks),
      bgPlayTracks: filterDisliked(trending.bgPlayTracks),
      quickPicks: filterDisliked(trending.quickPicks)
    });
  } catch (error) {
    next(error);
  }
});

router.get("/suggest", async (req, res, next) => {
  try {
    const prefix = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
    const payload = await providers.getLiveSuggestions(prefix, 10);
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1800");
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/home", async (req, res, next) => {
  try {
    const category = typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "all";
    const feed = db.getHomeFeedData();
    const trending = await providers.getTrendingTracks(category);
    const disliked = db.getDislikedTrackIds();
    const filterDisliked = (list) => (Array.isArray(list) ? list.filter((t) => t && !disliked.has(t.id)) : []);
    if (config.IS_SERVERLESS) {
      res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=3600");
    } else {
      res.setHeader("Cache-Control", "no-store");
    }
    res.json({
      category: trending.category || category,
      continueListening: feed.continueListening,
      recentlyPlayed: feed.recentlyPlayed,
      mostPlayed: feed.mostPlayed,
      recommended: feed.recommended,
      trending: filterDisliked(trending.tracks),
      chartTracks: filterDisliked(trending.chartTracks),
      bgPlayTrending: filterDisliked(trending.bgPlayTracks),
      quickPicks: filterDisliked(trending.quickPicks),
      trendingMeta: {
        source: trending.source,
        cached: trending.cached,
        warning: trending.warning
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get("/related", async (req, res, next) => {
  try {
    const trackId = typeof req.query.trackId === "string" ? req.query.trackId.trim() : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 240) : "";
    if (!trackId && !title) {
      res.status(400).json({ error: "Provide 'trackId' or 'title'." });
      return;
    }
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 200) : "";
    const album = typeof req.query.album === "string" ? req.query.album.trim().slice(0, 200) : "";
    const source = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "";
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim().slice(0, 40) : "";
    const excludeRaw = typeof req.query.excludeIds === "string" ? req.query.excludeIds : "";
    const excludeIds = excludeRaw ? excludeRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 60) : [];
    const rawLimit = Number.parseInt(String(req.query.limit || "15"), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(30, Math.max(1, rawLimit)) : 15;
    const result = await providers.getRelatedWithFallback({ trackId, title, artist, album, source, videoId, excludeIds, limit });
    if (!result) {
      res.status(404).json({ error: "Track not found in library cache." });
      return;
    }
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1800");
    res.json(result);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
