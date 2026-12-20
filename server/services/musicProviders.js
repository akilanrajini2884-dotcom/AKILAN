const { CACHE_TTL_MS, YOUTUBE_API_KEY } = require("../config");
const db = require("../db");

const APP_NAME = "AkilanMusicWorld";
const YT_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const MEMORY_CACHE_MAX = 240;
const memoryCache = new Map();

const TAMIL_UNICODE_PATTERN = /[\u0B80-\u0BFF]/;
const TAMIL_KEYWORD_PATTERN = /\b(?:tamil|tamizh|kollywood|chennai|sun\s*pictures|sony\s*music\s*south|think\s*music|saregama\s*tamil|lahari\s*tamil|wonderbar|lyca)\b/i;
const TAMIL_ARTIST_KEYWORDS = [
  "anirudh", "a.r. rahman", "a. r. rahman", "ar rahman", "a r rahman", "rahman",
  "yuvan", "yuvan shankar raja", "ilaiyaraaja", "ilayaraja", "harris jayaraj",
  "santhosh narayanan", "g.v. prakash", "gv prakash", "vidyasagar", "sid sriram",
  "havoc brothers", "hiphop tamizha", "d. imman", "imman", "deva", "shreya ghoshal",
  "spb", "balasubrahmanyam", "janaki", "chithra", "haricharan", "vijay yesudas",
  "pradeep kumar", "dhanush", "thaman", "sai abhyankkar", "shankar mahadevan",
  "karthik", "naresh iyer", "andrea jeremiah", "chinmayi", "jonita gandhi",
  "shakthisree", "vijay antony", "yogi b", "arivu", "dhee", "benny dayal", "tippu",
  "hariharan", "sujatha", "swarnalatha", "mano", "sp charan", "anthony daasan"
];
const EXPLICIT_OTHER_LANG_PATTERN = /\b(?:english|hindi|bollywood|malayalam|mollywood|telugu|tollywood|kannada|sandalwood|korean|k-?pop|punjabi|spanish|french|japanese|j-?pop|arabic|marathi|bengali|gujarati|urdu|western|billboard)\b/i;
const BROAD_QUERY_PATTERN = /\b(?:love|sad|melody|melodies|mass|party|new|latest|hit|hits|top|trending|dj|remix|feel\s*good|romantic|breakup|chill|lofi|lo-fi|workout|gym|bgm|theme|vibe|vibes|songs?|music|dance|night|rain|kuthu|folk|devotional|beats?|mix|old|90s|2k)\b/i;

const TAMIL_TRENDING_SEEDS = [
  "latest tamil hit songs",
  "anirudh tamil songs",
  "yuvan tamil songs",
  "tamil melody hits",
  "ar rahman tamil"
];

function safeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function asText(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function decodeHtmlEntities(value) {
  if (typeof value !== "string" || !value) return "";
  const named = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&#x27;": "'",
    "&apos;": "'",
    "&nbsp;": " "
  };
  return value.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x27|#\d+|#x[0-9a-fA-F]+);/g, (entity) => {
    if (Object.prototype.hasOwnProperty.call(named, entity)) return named[entity];
    try {
      const isHex = entity.startsWith("&#x") || entity.startsWith("&#X");
      const codePoint = Number.parseInt(entity.slice(isHex ? 3 : 2, -1), isHex ? 16 : 10);
      if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
    } catch {
      return entity;
    }
    return entity;
  });
}

function scoreTamilRelevance(track) {
  if (!track) return 0;
  const title = String(track.title || "");
  const artist = String(track.artist || "");
  const album = String(track.album || "");
  const combined = `${title} ${artist} ${album}`;
  const lower = combined.toLocaleLowerCase();
  let score = 0;

  if (TAMIL_UNICODE_PATTERN.test(combined)) score += 10;
  if (TAMIL_KEYWORD_PATTERN.test(combined)) score += 6;
  for (const name of TAMIL_ARTIST_KEYWORDS) {
    if (lower.includes(name)) {
      score += 5;
      break;
    }
  }
  return score;
}

function hasExplicitOtherLanguage(text) {
  const s = String(text || "");
  if (!s) return false;
  if (/\btamil\b|\btamizh\b/i.test(s) || TAMIL_UNICODE_PATTERN.test(s)) return false;
  return EXPLICIT_OTHER_LANG_PATTERN.test(s);
}

function shouldBiasQueryToTamil(query) {
  const q = String(query || "").trim();
  if (!q) return false;
  if (/\btamil\b|\btamizh\b/i.test(q) || TAMIL_UNICODE_PATTERN.test(q)) return false;
  if (hasExplicitOtherLanguage(q)) return false;
  return BROAD_QUERY_PATTERN.test(q);
}

function buildEffectiveSearchQuery(query) {
  return shouldBiasQueryToTamil(query) ? `${query} tamil` : query;
}

function sortByTamilPriority(tracks, allowBoost = true) {
  if (!allowBoost) return tracks;
  const sourceRank = { youtube: 3, audius: 2, itunes: 1, local: 0 };
  return tracks
    .map((track, idx) => ({
      track,
      idx,
      tamilScore: scoreTamilRelevance(track),
      srcRank: sourceRank[track.source] || 0
    }))
    .sort((a, b) =>
      b.tamilScore - a.tamilScore ||
      b.srcRank - a.srcRank ||
      a.idx - b.idx
    )
    .map((entry) => entry.track);
}

function readCache(cacheKey) {
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAt > Date.now()) return mem.data;
    memoryCache.delete(cacheKey);
  }
  const persisted = db.getApiCache(cacheKey);
  if (!persisted) return null;
  memoryCache.set(cacheKey, { data: persisted.data, expiresAt: persisted.expiresAt });
  if (memoryCache.size > MEMORY_CACHE_MAX) {
    memoryCache.delete(memoryCache.keys().next().value);
  }
  return persisted.data;
}

function writeCache(cacheKey, provider, data, ttlMs = CACHE_TTL_MS) {
  const expiresAt = Date.now() + ttlMs;
  memoryCache.set(cacheKey, { data, expiresAt });
  if (memoryCache.size > MEMORY_CACHE_MAX) {
    memoryCache.delete(memoryCache.keys().next().value);
  }
  try {
    db.setApiCache(cacheKey, provider, data, ttlMs);
  } catch (error) {
    console.warn("Could not persist api_cache entry:", error.message);
  }
}

async function fetchJsonWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { response, body };
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error("Upstream request timed out.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function cleanYoutubeTitleForLyrics(rawTitle, rawChannel) {
  const junkBracketPattern = /[\(\[\{][^)\]\}]*(?:official|music\s*video|video\s*song|lyrical?|audio|visuali[sz]er|full\s*(?:video|song|audio)|4k|8k|hd|hq|uhd|remaster(?:ed)?|promo|teaser|trailer|motion\s*poster|jukebox|whatsapp|status|dolby|atmos|stereo|video|song|mv)[^)\]\}]*[\)\]\}]/gi;
  const trailingNoisePattern = /\s*[-–—]?\s*\b(?:full\s+video\s+song|full\s+video|full\s+song|full\s+audio|official\s+music\s+video|official\s+video|official\s+audio|official\s+lyric(?:al)?\s+video|lyric(?:al)?\s+video|lyrical|4k\s*(?:video)?|hd\s*(?:video)?|uhd|hq)\b\s*$/gi;

  let cleaned = decodeHtmlEntities(String(rawTitle || ""))
    .replace(junkBracketPattern, " ")
    .replace(/\s+/g, " ")
    .trim();

  const segments = cleaned.split(/\s*(?:\||｜|•|\/\/)\s*/).map((part) => part.trim()).filter(Boolean);
  cleaned = segments[0] || cleaned;

  let previous = "";
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned.replace(trailingNoisePattern, "").replace(/[\s\-–—:]+$/, "").trim();
  }

  cleaned = cleaned.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();

  let artist = decodeHtmlEntities(String(rawChannel || ""))
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .replace(/\s+Official$/i, "")
    .trim();

  const dashParts = cleaned.split(/\s+[-–—]\s+/);
  let title = cleaned;
  if (dashParts.length >= 2 && dashParts[0].length > 1 && dashParts[1].length > 1) {
    const maybeArtist = dashParts[0].trim();
    const maybeTitle = dashParts.slice(1).join(" - ").trim();
    if (maybeTitle) {
      artist = maybeArtist;
      title = maybeTitle;
    }
  }

  return {
    title: title || asText(rawTitle, ""),
    artist
  };
}

function normalizeItunesItem(item) {
  if (!item || typeof item !== "object") return null;
  const previewUrl = safeHttpsUrl(item.previewUrl);
  if (!previewUrl) return null;
  const artworkRaw = safeHttpsUrl(item.artworkUrl100 || item.artworkUrl60);
  const artworkUrl = artworkRaw ? artworkRaw.replace(/\d+x\d+bb(?=\.)/, "600x600bb") : "";
  const externalId = String(item.trackId ?? "").trim();
  if (!externalId) return null;
  return {
    id: `itunes-${externalId}`,
    source: "itunes",
    external_id: externalId,
    title: asText(item.trackName, "Untitled"),
    artist: asText(item.artistName, "Unknown artist"),
    album: asText(item.collectionName, ""),
    artwork_url: artworkUrl,
    duration_sec: Number.isFinite(item.trackTimeMillis) && item.trackTimeMillis > 0 ? item.trackTimeMillis / 1000 : 30,
    stream_url: previewUrl,
    external_url: safeHttpsUrl(item.trackViewUrl)
  };
}

function normalizeAudiusItem(item) {
  if (!item || typeof item !== "object" || !item.id) return null;
  if (item.is_delete === true || item.is_unlisted === true) return null;
  if (item.is_streamable === false) return null;
  if (item.access && item.access.stream === false) return null;
  if (item.stream && item.stream.is_available === false) return null;
  if (!Number.isFinite(item.duration) || item.duration <= 0) return null;
  const externalId = String(item.id);
  const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(externalId)}/stream?app_name=${APP_NAME}`;
  const artRaw = item.artwork && (item.artwork["1000x1000"] || item.artwork["480x480"] || item.artwork["150x150"]);
  const artworkSafe = safeHttpsUrl(artRaw);
  return {
    id: `audius-${externalId}`,
    source: "audius",
    external_id: externalId,
    title: asText(item.title, "Untitled"),
    artist: asText(item.user && item.user.name, "Unknown artist"),
    album: asText(item.album, ""),
    artwork_url: artworkSafe ? artworkSafe.replace(/\/\d+x\d+(?=\.)/, "/1000x1000") : "",
    duration_sec: Number(item.duration),
    stream_url: streamUrl,
    external_url: safeHttpsUrl(item.permalink)
  };
}

function normalizeYoutubeItem(item) {
  if (!item || typeof item !== "object") return null;
  const videoId = item.id && typeof item.id.videoId === "string" ? item.id.videoId : "";
  if (!YT_VIDEO_ID_PATTERN.test(videoId)) return null;
  const snippet = item.snippet && typeof item.snippet === "object" ? item.snippet : {};
  const thumbs = snippet.thumbnails && typeof snippet.thumbnails === "object" ? snippet.thumbnails : {};
  const thumbUrl = (thumbs.high && thumbs.high.url) ||
    (thumbs.medium && thumbs.medium.url) ||
    (thumbs.default && thumbs.default.url) || "";
  return {
    id: `youtube-${videoId}`,
    source: "youtube",
    external_id: videoId,
    title: decodeHtmlEntities(asText(snippet.title, "YouTube Track")),
    artist: decodeHtmlEntities(asText(snippet.channelTitle, "YouTube")),
    album: "",
    artwork_url: safeHttpsUrl(thumbUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration_sec: 0,
    stream_url: "",
    external_url: `https://www.youtube.com/watch?v=${videoId}`
  };
}

function parseYoutubeError(status, body) {
  const err = body && body.error ? body.error : null;
  const message = err && typeof err.message === "string" ? err.message : "";
  const reason = err && Array.isArray(err.errors) && err.errors[0] && typeof err.errors[0].reason === "string"
    ? err.errors[0].reason
    : "";
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded" || /quota/i.test(message)) {
    return "YouTube daily search quota exceeded.";
  }
  if (reason === "keyInvalid" || /api key not valid/i.test(message) || (status === 400 && /key/i.test(message))) {
    return "Server YOUTUBE_API_KEY is invalid.";
  }
  if (reason === "accessNotConfigured" || /disabled|not been used/i.test(message)) {
    return "YouTube Data API v3 is not enabled for the server key.";
  }
  if (reason === "ipRefererBlocked" || /referer|referrer/i.test(message)) {
    return "YouTube API key referrer restriction blocked the server request.";
  }
  return `YouTube search failed (HTTP ${status}).`;
}

async function searchItunes(query) {
  const norm = db.normalizeQuery(query);
  const cacheKey = `search:itunes:IN:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) return { tracks: cached, cached: true };

  // country=IN prioritizes Indian & Tamil catalogs reliably
  const params = new URLSearchParams({ term: query, country: "IN", entity: "song", limit: "15" });
  const { response, body } = await fetchJsonWithTimeout(`https://itunes.apple.com/search?${params}`, 3800);
  if (!response.ok) throw new Error(`iTunes search failed (HTTP ${response.status}).`);
  const tracks = (body && Array.isArray(body.results) ? body.results : [])
    .map(normalizeItunesItem)
    .filter(Boolean);
  writeCache(cacheKey, "itunes", tracks, CACHE_TTL_MS);
  return { tracks, cached: false };
}

async function searchAudius(query) {
  const norm = db.normalizeQuery(query);
  const cacheKey = `search:audius:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) return { tracks: cached, cached: true };

  const params = new URLSearchParams({ query, app_name: APP_NAME });
  const { response, body } = await fetchJsonWithTimeout(`https://api.audius.co/v1/tracks/search?${params}`, 3800);
  if (!response.ok) throw new Error(`Audius search failed (HTTP ${response.status}).`);
  const tracks = (body && Array.isArray(body.data) ? body.data : [])
    .map(normalizeAudiusItem)
    .filter(Boolean);
  writeCache(cacheKey, "audius", tracks, Math.min(CACHE_TTL_MS, 6 * 60 * 60 * 1000));
  return { tracks, cached: false };
}

async function searchYoutube(query, maxResults = 10) {
  if (!YOUTUBE_API_KEY) {
    return { disabled: true, tracks: [], cached: false, error: "YOUTUBE_API_KEY is not configured on the server." };
  }
  const norm = db.normalizeQuery(query);
  const cacheKey = `search:youtube:${maxResults}:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) return { disabled: false, tracks: cached, cached: true, error: null };

  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    maxResults: String(maxResults),
    q: query,
    key: YOUTUBE_API_KEY
  });
  const { response, body } = await fetchJsonWithTimeout(`https://www.googleapis.com/youtube/v3/search?${params}`, 3800);
  if (!response.ok) throw new Error(parseYoutubeError(response.status, body));
  const tracks = (body && Array.isArray(body.items) ? body.items : [])
    .map(normalizeYoutubeItem)
    .filter(Boolean);
  writeCache(cacheKey, "youtube", tracks, CACHE_TTL_MS);
  return { disabled: false, tracks, cached: false, error: null };
}

async function unifiedSearch(query, source = "all") {
  const runYoutube = source === "all" || source === "youtube";
  const runAudius = source === "all" || source === "audius";
  const runItunes = source === "all" || source === "itunes";

  const tamilBiased = shouldBiasQueryToTamil(query);
  const effectiveQuery = buildEffectiveSearchQuery(query);
  const allowTamilSort = !hasExplicitOtherLanguage(query);

  const tasks = [
    runYoutube ? searchYoutube(effectiveQuery, 10) : Promise.resolve({ skipped: true, tracks: [], cached: false }),
    runAudius ? searchAudius(effectiveQuery) : Promise.resolve({ skipped: true, tracks: [], cached: false }),
    runItunes ? searchItunes(effectiveQuery) : Promise.resolve({ skipped: true, tracks: [], cached: false })
  ];

  const [ytRes, audiusRes, itunesRes] = await Promise.allSettled(tasks);
  const providers = {};
  const ytTracks = [];
  const audiusTracks = [];
  const itunesTracks = [];

  if (!runYoutube) {
    providers.youtube = { status: "skipped", count: 0, cached: false, error: null };
  } else if (ytRes.status === "fulfilled") {
    if (ytRes.value.disabled) {
      providers.youtube = { status: "disabled", count: 0, cached: false, error: ytRes.value.error };
    } else {
      ytTracks.push(...ytRes.value.tracks);
      providers.youtube = {
        status: ytRes.value.cached ? "cached" : "ok",
        count: ytTracks.length,
        cached: ytRes.value.cached,
        error: null
      };
    }
  } else {
    providers.youtube = {
      status: "error",
      count: 0,
      cached: false,
      error: ytRes.reason ? ytRes.reason.message : "YouTube search failed."
    };
  }

  if (!runAudius) {
    providers.audius = { status: "skipped", count: 0, cached: false, error: null };
  } else if (audiusRes.status === "fulfilled") {
    audiusTracks.push(...audiusRes.value.tracks);
    providers.audius = {
      status: audiusRes.value.cached ? "cached" : "ok",
      count: audiusTracks.length,
      cached: audiusRes.value.cached,
      error: null
    };
  } else {
    providers.audius = {
      status: "error",
      count: 0,
      cached: false,
      error: audiusRes.reason ? audiusRes.reason.message : "Audius search failed."
    };
  }

  if (!runItunes) {
    providers.itunes = { status: "skipped", count: 0, cached: false, error: null };
  } else if (itunesRes.status === "fulfilled") {
    itunesTracks.push(...itunesRes.value.tracks);
    providers.itunes = {
      status: itunesRes.value.cached ? "cached" : "ok",
      count: itunesTracks.length,
      cached: itunesRes.value.cached,
      error: null
    };
  } else {
    providers.itunes = {
      status: "error",
      count: 0,
      cached: false,
      error: itunesRes.reason ? itunesRes.reason.message : "iTunes search failed."
    };
  }

  const combined = sortByTamilPriority([...ytTracks, ...audiusTracks, ...itunesTracks], allowTamilSort);
  if (combined.length) {
    try { db.upsertTracks(combined); } catch (error) { console.warn("Could not persist searched tracks:", error.message); }
  }

  return {
    query,
    effectiveQuery,
    tamilBoosted: tamilBiased,
    source,
    tracks: combined,
    counts: {
      total: combined.length,
      youtube: ytTracks.length,
      audius: audiusTracks.length,
      itunes: itunesTracks.length
    },
    providers
  };
}

async function getTrendingTracks() {
  // Rotate Tamil seed queries by hour bucket so the Home/Explore showcase stays fresh & quota-safe
  const seedIndex = Math.floor(Date.now() / (2 * 60 * 60 * 1000)) % TAMIL_TRENDING_SEEDS.length;
  const seedQuery = TAMIL_TRENDING_SEEDS[seedIndex];
  const cacheKey = `trending:tamil:v2:${seedIndex}`;
  const cached = readCache(cacheKey);
  if (cached) {
    return { tracks: cached, seedQuery, source: "tamil_curated", cached: true, warning: null };
  }

  const [ytRes, itunesRes, audiusRes] = await Promise.allSettled([
    YOUTUBE_API_KEY ? searchYoutube(seedQuery, 10) : Promise.resolve({ disabled: true, tracks: [] }),
    searchItunes(seedQuery),
    searchAudius(seedQuery)
  ]);

  const ytTracks = ytRes.status === "fulfilled" && !ytRes.value.disabled ? ytRes.value.tracks : [];
  const itunesTracks = itunesRes.status === "fulfilled" ? itunesRes.value.tracks : [];
  const audiusTracks = audiusRes.status === "fulfilled" ? audiusRes.value.tracks : [];

  const merged = sortByTamilPriority([...ytTracks, ...audiusTracks, ...itunesTracks], true);
  const deduped = [];
  const seen = new Set();
  for (const t of merged) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    deduped.push(t);
  }

  if (deduped.length) {
    const topTracks = deduped.slice(0, 20);
    writeCache(cacheKey, "tamil_trending", topTracks, Math.min(CACHE_TTL_MS, 2 * 60 * 60 * 1000));
    try { db.upsertTracks(topTracks); } catch { /* ignore */ }
    return { tracks: topTracks, seedQuery, source: "tamil_curated", cached: false, warning: null };
  }

  // Fallback to general Audius trending or cached catalog
  try {
    const params = new URLSearchParams({ app_name: APP_NAME, limit: "20" });
    const { response, body } = await fetchJsonWithTimeout(`https://api.audius.co/v1/tracks/trending?${params}`, 3800);
    if (response.ok) {
      const tracks = sortByTamilPriority(
        (body && Array.isArray(body.data) ? body.data : []).map(normalizeAudiusItem).filter(Boolean),
        true
      );
      if (tracks.length) {
        writeCache(cacheKey, "audius", tracks, Math.min(CACHE_TTL_MS, 2 * 60 * 60 * 1000));
        try { db.upsertTracks(tracks); } catch { /* ignore */ }
        return { tracks, seedQuery: "audius trending", source: "audius", cached: false, warning: null };
      }
    }
  } catch { /* fallback below */ }

  const fallback = db.getRecentCatalogFallback(15);
  return {
    tracks: fallback,
    seedQuery,
    source: fallback.length ? "catalog_fallback" : "none",
    cached: false,
    warning: fallback.length ? null : "Trending feed is temporarily unavailable."
  };
}

function buildRelatedSearchQuery(target) {
  const cleaned = cleanYoutubeTitleForLyrics(target.title, target.artist);
  const artist = cleaned.artist && !/^(youtube|unknown artist|local audio)$/i.test(cleaned.artist)
    ? cleaned.artist
    : "";
  const explicitOther = hasExplicitOtherLanguage(`${target.title} ${target.artist} ${target.album || ""}`);
  const keywordPart = cleaned.title
    .split(/[\s\-–—]+/)
    .filter((w) => w.length >= 3)
    .slice(0, 2)
    .join(" ");

  let q = artist || keywordPart || target.title;
  if (!explicitOther && !/\btamil\b/i.test(q) && !TAMIL_UNICODE_PATTERN.test(q)) {
    q = `${q} tamil`;
  }
  return q.trim().slice(0, 100);
}

async function getRelatedWithFallback({ trackId, title = "", artist = "", source = "", limit = 12 }) {
  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 12));
  const disliked = db.getDislikedTrackIds();
  let local = db.getRelatedTracks(trackId, safeLimit);

  const targetTrack = (local && local.track) || (title ? {
    id: trackId,
    source: source || "youtube",
    title,
    artist,
    album: ""
  } : null);

  if (!targetTrack) return null;

  const existingIds = new Set([trackId]);
  const combined = [];
  if (local && Array.isArray(local.related)) {
    for (const item of local.related) {
      if (existingIds.has(item.id) || disliked.has(item.id)) continue;
      existingIds.add(item.id);
      combined.push(item);
    }
  }

  // If fewer than 10 local related songs exist, run a lightweight cached upstream search
  if (combined.length < 10 && targetTrack.source !== "local") {
    const relatedQuery = buildRelatedSearchQuery(targetTrack);
    const cacheKey = `related:${db.normalizeQuery(relatedQuery)}`;
    let upstreamTracks = readCache(cacheKey);
    if (!upstreamTracks) {
      const [ytRes, itunesRes, audiusRes] = await Promise.allSettled([
        YOUTUBE_API_KEY ? searchYoutube(relatedQuery, 8) : Promise.resolve({ disabled: true, tracks: [] }),
        searchItunes(relatedQuery),
        searchAudius(relatedQuery)
      ]);
      const yt = ytRes.status === "fulfilled" && !ytRes.value.disabled ? ytRes.value.tracks : [];
      const it = itunesRes.status === "fulfilled" ? itunesRes.value.tracks : [];
      const au = audiusRes.status === "fulfilled" ? audiusRes.value.tracks : [];
      upstreamTracks = sortByTamilPriority([...yt, ...au, ...it], !hasExplicitOtherLanguage(relatedQuery));
      if (upstreamTracks.length) {
        writeCache(cacheKey, "related", upstreamTracks, Math.min(CACHE_TTL_MS, 12 * 60 * 60 * 1000));
        try { db.upsertTracks(upstreamTracks); } catch { /* ignore */ }
      }
    }
    for (const item of upstreamTracks || []) {
      if (existingIds.has(item.id) || disliked.has(item.id)) continue;
      existingIds.add(item.id);
      combined.push(item);
      if (combined.length >= safeLimit) break;
    }
  }

  return {
    track: targetTrack,
    related: combined.slice(0, safeLimit)
  };
}

async function fetchLyrics({ title, artist = "", album = "", duration = 0, source = "" }) {
  const cleaned = cleanYoutubeTitleForLyrics(title, artist);
  const cleanedTitle = cleaned.title;
  const cleanedArtist = cleaned.artist;
  const normKey = `lyrics:${db.normalizeQuery(cleanedTitle)}|${db.normalizeQuery(cleanedArtist)}`;
  const cached = readCache(normKey);
  if (cached) {
    return { ...cached, title, artist, cleanedTitle, cleanedArtist, cached: true };
  }

  const params = new URLSearchParams({ track_name: cleanedTitle });
  if (cleanedArtist) params.set("artist_name", cleanedArtist);
  if (album && source !== "youtube") params.set("album_name", album);
  if (Number.isFinite(duration) && duration > 0) params.set("duration", String(Math.round(duration)));

  try {
    const { response, body } = await fetchJsonWithTimeout(`https://lrclib.net/api/get?${params}`, 3800);
    if (response.ok && body && (body.plainLyrics || body.syncedLyrics)) {
      const value = {
        plainLyrics: typeof body.plainLyrics === "string" ? body.plainLyrics : "",
        syncedLyrics: typeof body.syncedLyrics === "string" ? body.syncedLyrics : ""
      };
      writeCache(normKey, "lrclib", value, CACHE_TTL_MS);
      return { ...value, title, artist, cleanedTitle, cleanedArtist, cached: false };
    }
  } catch {
    // Fall through to LRCLIB search
  }

  const searchQuery = source === "youtube" ? cleanedTitle : `${cleanedTitle} ${cleanedArtist}`.trim();
  const searchParams = new URLSearchParams({ q: searchQuery });
  const { response, body } = await fetchJsonWithTimeout(`https://lrclib.net/api/search?${searchParams}`, 3800);
  if (!response.ok) throw new Error(`LRCLIB search failed (HTTP ${response.status}).`);

  const candidates = Array.isArray(body) ? body : [];
  const normTitle = cleanedTitle.toLocaleLowerCase();
  const normArtist = cleanedArtist.toLocaleLowerCase();
  const match = candidates.find((c) =>
    c && typeof c.trackName === "string" && c.trackName.toLocaleLowerCase() === normTitle &&
    normArtist && typeof c.artistName === "string" && c.artistName.toLocaleLowerCase() === normArtist
  ) || candidates.find((c) =>
    c && typeof c.trackName === "string" && c.trackName.toLocaleLowerCase() === normTitle
  ) || (normTitle.length >= 3
    ? candidates.find((c) => {
      if (!c || typeof c.trackName !== "string") return false;
      const cand = c.trackName.toLocaleLowerCase();
      return cand.length >= 3 && (cand.includes(normTitle) || normTitle.includes(cand)) &&
        Boolean(c.syncedLyrics || c.plainLyrics);
    })
    : null);

  const value = match
    ? {
      plainLyrics: typeof match.plainLyrics === "string" ? match.plainLyrics : "",
      syncedLyrics: typeof match.syncedLyrics === "string" ? match.syncedLyrics : ""
    }
    : { plainLyrics: "", syncedLyrics: "" };
  writeCache(normKey, "lrclib", value, value.plainLyrics || value.syncedLyrics ? CACHE_TTL_MS : 60 * 60 * 1000);
  return { ...value, title, artist, cleanedTitle, cleanedArtist, cached: false };
}

async function getArtistTracks(artistName) {
  const cleanName = String(artistName || "").trim().slice(0, 120);
  const norm = db.normalizeQuery(cleanName);
  const cacheKey = `artist:v1:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const allowTamilSort = !hasExplicitOtherLanguage(cleanName);
  const effectiveQuery = allowTamilSort && !/\btamil\b|\btamizh\b/i.test(cleanName)
    ? `${cleanName} tamil songs`
    : `${cleanName} songs`;

  const [ytRes, audiusRes, itunesRes] = await Promise.allSettled([
    YOUTUBE_API_KEY ? searchYoutube(effectiveQuery, 12) : Promise.resolve({ disabled: true, tracks: [] }),
    searchAudius(cleanName),
    searchItunes(cleanName)
  ]);

  const ytTracks = ytRes.status === "fulfilled" && !ytRes.value.disabled ? ytRes.value.tracks : [];
  const audiusTracks = audiusRes.status === "fulfilled" ? audiusRes.value.tracks : [];
  const itunesTracks = itunesRes.status === "fulfilled" ? itunesRes.value.tracks : [];

  const tokens = cleanName.toLocaleLowerCase().split(/[\s.,]+/).filter((w) => w.length >= 2);
  const matchArtistScore = (track) => {
    const tArtist = String(track.artist || "").toLocaleLowerCase();
    const tTitle = String(track.title || "").toLocaleLowerCase();
    const lowerName = cleanName.toLocaleLowerCase();
    let s = 0;
    if (tArtist === lowerName) s += 20;
    else if (tArtist.includes(lowerName)) s += 14;
    else {
      const matched = tokens.filter((tok) => tArtist.includes(tok)).length;
      if (matched === tokens.length && tokens.length > 0) s += 12;
      else s += matched * 4;
    }
    if (tTitle.includes(lowerName)) s += 6;
    return s;
  };

  const seen = new Set();
  const deduped = [];
  for (const t of [...ytTracks, ...audiusTracks, ...itunesTracks]) {
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    deduped.push(t);
  }

  const ranked = deduped
    .map((track, idx) => ({
      track,
      idx,
      artistScore: matchArtistScore(track),
      tamilScore: allowTamilSort ? scoreTamilRelevance(track) : 0
    }))
    .sort((a, b) =>
      b.artistScore - a.artistScore ||
      b.tamilScore - a.tamilScore ||
      a.idx - b.idx
    )
    .map((entry) => entry.track);

  const artwork = (ranked.find((t) => t.artwork_url) || {}).artwork_url || "";
  const payload = {
    artist: cleanName,
    artwork_url: artwork,
    tracks: ranked,
    counts: {
      total: ranked.length,
      youtube: ranked.filter((t) => t.source === "youtube").length,
      audius: ranked.filter((t) => t.source === "audius").length,
      itunes: ranked.filter((t) => t.source === "itunes").length
    },
    providers: {
      youtube: ytRes.status === "fulfilled"
        ? (ytRes.value.disabled ? { status: "disabled", error: ytRes.value.error } : { status: "ok", count: ytTracks.length })
        : { status: "error", error: ytRes.reason ? ytRes.reason.message : "YouTube failed." },
      audius: audiusRes.status === "fulfilled"
        ? { status: "ok", count: audiusTracks.length }
        : { status: "error", error: audiusRes.reason ? audiusRes.reason.message : "Audius failed." },
      itunes: itunesRes.status === "fulfilled"
        ? { status: "ok", count: itunesTracks.length }
        : { status: "error", error: itunesRes.reason ? itunesRes.reason.message : "iTunes failed." }
    }
  };

  if (ranked.length) {
    writeCache(cacheKey, "artist", payload, Math.min(CACHE_TTL_MS, 12 * 60 * 60 * 1000));
    try { db.upsertTracks(ranked); } catch { /* ignore */ }
  }
  return { ...payload, cached: false };
}

module.exports = Object.freeze({
  unifiedSearch,
  getTrendingTracks,
  getArtistTracks,
  getRelatedWithFallback,
  fetchLyrics,
  cleanYoutubeTitleForLyrics,
  scoreTamilRelevance,
  shouldBiasQueryToTamil
});
