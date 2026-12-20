import { toBackendTrack, showToast } from "./utils.js";
import { apiUrl } from "./api-config.js";
import * as localStore from "./local-store.js";

let isServerlessBackend = false;

async function apiRequest(path, { method = "GET", body, signal, keepalive = false } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const resolvedUrl = apiUrl(path);
  const response = await fetch(resolvedUrl, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
    keepalive
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { json = null; }
  }
  if (!response.ok) {
    const isStaticMissingApi = response.status === 404 &&
      path.startsWith("/api/") &&
      (!json || typeof json.error !== "string");
    const message = isStaticMissingApi
      ? "Backend API not found (404). Start the server with `npm run dev` and open http://localhost:3000."
      : ((json && json.error) || `Request failed (${response.status})`);
    const err = new Error(message);
    err.status = response.status;
    err.payload = json;
    err.isBackendMissing = isStaticMissingApi;
    throw err;
  }
  return json;
}

// Best-effort sync to local SQLite backend (no-op on Vercel serverless where phone localStorage is primary)
function mirrorToLocalBackend(path, opts) {
  if (isServerlessBackend) return;
  apiRequest(path, opts).catch(() => {});
}

export const api = {
  async bootstrap() {
    const serverPayload = await apiRequest("/api/bootstrap");
    isServerlessBackend = Boolean(serverPayload && serverPayload.serverless);
    if (!isServerlessBackend) {
      let histItems = [];
      try {
        const hist = await apiRequest("/api/history?page=1&limit=100&grouped=false");
        histItems = Array.isArray(hist && hist.items) ? hist.items : [];
      } catch { /* ignore */ }
      localStore.seedFromLocalServerBootstrap(serverPayload, histItems);
    }
    return localStore.getBootstrapPayload({
      serverless: isServerlessBackend,
      youtubeConfigured: Boolean(serverPayload && serverPayload.youtubeConfigured)
    });
  },

  health() {
    return apiRequest("/api/health");
  },

  async search(query, { source = "all", track = true, signal } = {}) {
    const paused = localStore.getSettings().history_paused;
    const shouldTrack = Boolean(track && !paused);
    if (shouldTrack) localStore.recordSearch(query);
    const params = new URLSearchParams({
      q: query,
      source,
      track: shouldTrack && !isServerlessBackend ? "true" : "false"
    });
    return apiRequest(`/api/search?${params}`, { signal });
  },

  async suggest(query, { signal } = {}) {
    const localItems = localStore.getLocalSuggestions(query, 8);
    try {
      const params = new URLSearchParams({ q: query });
      const remote = await apiRequest(`/api/suggest?${params}`, { signal });
      const merged = [];
      const seen = new Set();
      for (const item of [...localItems, ...((remote && remote.suggestions) || [])]) {
        const key = `${item.type}:${String(item.text || "").toLocaleLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
        if (merged.length >= 10) break;
      }
      return { query, suggestions: merged };
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      return { query, suggestions: localItems };
    }
  },

  async home() {
    const feed = localStore.getHomeFeed();
    const disliked = localStore.getDislikedIdSet();
    let trending = [];
    let trendingMeta = null;
    try {
      const res = await apiRequest("/api/trending");
      trending = ((res && res.tracks) || []).filter((t) => t && !disliked.has(t.id));
      trendingMeta = { source: res.source, cached: res.cached, warning: res.warning };
      if (trending.length) localStore.setSwrTrending(res.tracks || [], trendingMeta);
    } catch {
      const cached = localStore.getSwrTrending();
      trending = cached ? cached.tracks.filter((t) => t && !disliked.has(t.id)) : [];
      trendingMeta = cached ? cached.meta : { warning: "Trending songs are temporarily unavailable." };
    }
    const payload = { ...feed, trending, trendingMeta };
    localStore.setSwrHome(payload);
    return payload;
  },

  async trending() {
    const disliked = localStore.getDislikedIdSet();
    const res = await apiRequest("/api/trending");
    if (res && Array.isArray(res.tracks) && res.tracks.length) {
      localStore.setSwrTrending(res.tracks, { source: res.source, cached: res.cached, warning: res.warning });
    }
    return {
      ...res,
      tracks: ((res && res.tracks) || []).filter((t) => t && !disliked.has(t.id))
    };
  },

  async artist(artistName, { signal } = {}) {
    const params = new URLSearchParams({ name: String(artistName || "").trim() });
    const res = await apiRequest(`/api/artist?${params}`, { signal });
    if (res && Array.isArray(res.tracks) && res.tracks.length) {
      localStore.setSwrArtist(artistName, res);
    }
    return res;
  },

  getCachedHome() {
    const cached = localStore.getSwrHome();
    const feed = localStore.getHomeFeed();
    const disliked = localStore.getDislikedIdSet();
    const trendingCached = localStore.getSwrTrending();
    const trending = ((cached?.data?.trending || trendingCached?.tracks) || []).filter((t) => t && !disliked.has(t.id));
    if (!cached && !trending.length && !feed.continueListening.length && !feed.recentlyPlayed.length) return null;
    return {
      ...feed,
      trending,
      trendingMeta: cached?.data?.trendingMeta || trendingCached?.meta || null
    };
  },

  getCachedTrending() {
    const cached = localStore.getSwrTrending();
    if (!cached) return null;
    const disliked = localStore.getDislikedIdSet();
    return {
      tracks: cached.tracks.filter((t) => t && !disliked.has(t.id)),
      warning: cached.meta?.warning || ""
    };
  },

  getCachedArtist(artistName) {
    const cached = localStore.getSwrArtist(artistName);
    return cached ? cached.data : null;
  },

  async related(trackOrId, limit = 12) {
    const disliked = localStore.getDislikedIdSet();
    const isObj = trackOrId && typeof trackOrId === "object";
    const trackId = isObj ? trackOrId.id : trackOrId;
    const params = new URLSearchParams({ trackId: String(trackId || ""), limit: String(limit) });
    if (isObj) {
      if (trackOrId.title) params.set("title", trackOrId.title);
      if (trackOrId.artist) params.set("artist", trackOrId.artist);
      if (trackOrId.source) params.set("source", trackOrId.source);
    }
    const res = await apiRequest(`/api/related?${params}`);
    return {
      ...res,
      related: ((res && res.related) || []).filter((t) => t && !disliked.has(t.id))
    };
  },

  lyrics(track, { signal } = {}) {
    const params = new URLSearchParams({ title: track.title });
    if (track.artist) params.set("artist", track.artist);
    if (track.album && track.source !== "youtube") params.set("album", track.album);
    if (track.source) params.set("source", track.source);
    if (Number.isFinite(track.duration) && track.duration > 0) {
      params.set("duration", String(Math.round(track.duration)));
    }
    return apiRequest(`/api/lyrics?${params}`, { signal });
  },

  async getHistory(opts = {}) {
    return localStore.getHistory(opts);
  },

  async logHistory({ track, progressSec = 0, durationSec = 0, completed = false, force = false, keepalive = false }) {
    const result = localStore.logHistory({ track, progressSec, durationSec, completed, force });
    const backendTrack = toBackendTrack(track);
    if (backendTrack && !isServerlessBackend && (!result.paused || force)) {
      mirrorToLocalBackend("/api/history", {
        method: "POST",
        body: {
          track: backendTrack,
          progress_sec: Math.max(0, Number(progressSec) || 0),
          duration_sec: Math.max(0, Number(durationSec) || 0),
          completed: Boolean(completed),
          force
        },
        keepalive
      });
    }
    return result;
  },

  beaconHistory({ track, progressSec = 0, durationSec = 0, completed = false }) {
    // Always persist synchronously to localStorage first (survives mobile tab kills & Vercel cold starts)
    localStore.logHistory({ track, progressSec, durationSec, completed });
    if (isServerlessBackend) return;
    const backendTrack = toBackendTrack(track);
    if (!backendTrack) return;
    const payload = JSON.stringify({
      track: backendTrack,
      progress_sec: Math.max(0, Number(progressSec) || 0),
      duration_sec: Math.max(0, Number(durationSec) || 0),
      completed: Boolean(completed)
    });
    const targetUrl = apiUrl("/api/history");
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        const blob = new Blob([payload], { type: "application/json" });
        if (navigator.sendBeacon(targetUrl, blob)) return;
      } catch {
        // Fallback to keepalive fetch
      }
    }
    fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true
    }).catch(() => {});
  },

  async deleteHistoryItem(id) {
    localStore.deleteHistoryItem(id);
    mirrorToLocalBackend(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
    return { deleted: true, id };
  },

  async clearHistory() {
    localStore.clearHistory();
    mirrorToLocalBackend("/api/history", { method: "DELETE" });
    return { deleted: true };
  },

  async getSearchHistory(limit = 30) {
    return { items: localStore.listSearchHistory(limit) };
  },

  async deleteSearchHistoryItem(id) {
    localStore.deleteSearchHistoryItem(id);
    mirrorToLocalBackend(`/api/search-history/${encodeURIComponent(id)}`, { method: "DELETE" });
    return { deleted: true, id };
  },

  async clearSearchHistory() {
    localStore.clearSearchHistory();
    mirrorToLocalBackend("/api/search-history", { method: "DELETE" });
    return { deleted: true };
  },

  async setReaction(track, reaction) {
    const saved = localStore.setReaction(track, reaction);
    mirrorToLocalBackend(`/api/tracks/${encodeURIComponent(track.id)}/reaction`, {
      method: "PUT",
      body: { reaction, track: toBackendTrack(track) }
    });
    return saved;
  },

  async deleteReaction(trackId) {
    const res = localStore.deleteReaction(trackId);
    mirrorToLocalBackend(`/api/tracks/${encodeURIComponent(trackId)}/reaction`, { method: "DELETE" });
    return res;
  },

  async getWatchLater() {
    return { items: localStore.listWatchLater() };
  },

  async addWatchLater(track) {
    const saved = localStore.addWatchLater(track);
    mirrorToLocalBackend("/api/watch-later", {
      method: "POST",
      body: { track: toBackendTrack(track) }
    });
    return saved;
  },

  async removeWatchLater(trackId) {
    const res = localStore.removeWatchLater(trackId);
    mirrorToLocalBackend(`/api/watch-later/${encodeURIComponent(trackId)}`, { method: "DELETE" });
    return res;
  },

  async getPlaylists() {
    return { playlists: localStore.listPlaylists() };
  },

  async createPlaylist(name, description = "") {
    const created = localStore.createPlaylist(name, description);
    mirrorToLocalBackend("/api/playlists", { method: "POST", body: { name, description } });
    return created;
  },

  async updatePlaylist(id, updates) {
    const updated = localStore.updatePlaylist(id, updates);
    mirrorToLocalBackend(`/api/playlists/${encodeURIComponent(id)}`, { method: "PATCH", body: updates });
    return updated;
  },

  async deletePlaylist(id) {
    const res = localStore.deletePlaylist(id);
    mirrorToLocalBackend(`/api/playlists/${encodeURIComponent(id)}`, { method: "DELETE" });
    return res;
  },

  async addPlaylistItem(playlistId, track) {
    const updated = localStore.addPlaylistItem(playlistId, track);
    mirrorToLocalBackend(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: "POST",
      body: { track: toBackendTrack(track) }
    });
    return updated;
  },

  async removePlaylistItem(playlistId, trackId) {
    const updated = localStore.removePlaylistItem(playlistId, trackId);
    mirrorToLocalBackend(`/api/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(trackId)}`, {
      method: "DELETE"
    });
    return updated;
  },

  async reorderPlaylist(playlistId, trackIds) {
    const updated = localStore.reorderPlaylist(playlistId, trackIds);
    mirrorToLocalBackend(`/api/playlists/${encodeURIComponent(playlistId)}/reorder`, {
      method: "PUT",
      body: { trackIds }
    });
    return updated;
  },

  async getFollowedArtists() {
    return { artists: localStore.listFollowedArtists() };
  },

  async followArtist({ artistName, source = "general", artworkUrl = "" }) {
    const saved = localStore.followArtist({ artistName, source, artworkUrl });
    mirrorToLocalBackend("/api/artists/follow", {
      method: "POST",
      body: { artist_name: artistName, source, artwork_url: artworkUrl }
    });
    return saved;
  },

  async unfollowArtist(id) {
    const res = localStore.unfollowArtist(id);
    mirrorToLocalBackend(`/api/artists/follow/${encodeURIComponent(id)}`, { method: "DELETE" });
    return res;
  },

  async getSettings() {
    return localStore.getSettings();
  },

  async updateSettings(updates) {
    const saved = localStore.updateSettings(updates);
    mirrorToLocalBackend("/api/settings", { method: "PATCH", body: updates });
    return saved;
  },

  exportBackupJson() {
    return localStore.exportAllData();
  }
};

export async function migrateLegacyLocalStorage() {
  const migrated = localStore.migrateLegacyKeys();
  if (migrated) {
    const parts = [];
    if (migrated.favCount) parts.push(`${migrated.favCount} ${migrated.favCount === 1 ? "like" : "likes"}`);
    if (migrated.recentCount) parts.push(`${migrated.recentCount} recent`);
    if (migrated.playlistCount) parts.push(`${migrated.playlistCount} ${migrated.playlistCount === 1 ? "playlist" : "playlists"}`);
    if (parts.length) {
      showToast(`Migrated ${parts.join(", ")} into your Akilan Music World library.`, "success", 4500);
    }
  }
  return migrated;
}
