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

// Curated Tamil music autocomplete dictionary (zero YouTube quota used while typing)
const TAMIL_SUGGEST_DICTIONARY = [
  "Anirudh Ravichander hits",
  "A.R. Rahman Tamil classics",
  "Yuvan Shankar Raja melody",
  "Harris Jayaraj love songs",
  "G.V. Prakash Tamil hits",
  "Santhosh Narayanan beats",
  "Ilaiyaraaja 80s 90s hits",
  "Sid Sriram Tamil songs",
  "Hiphop Tamizha mass songs",
  "Vijay Antony Tamil hits",
  "D. Imman melody songs",
  "Shreya Ghoshal Tamil hits",
  "S.P. Balasubrahmanyam evergreen",
  "Havoc Brothers Tamil songs",
  "Sai Abhyankkar hits",
  "Latest Tamil hit songs",
  "Tamil melody love songs",
  "Tamil mass kuthu songs",
  "Tamil BGM instrumental",
  "Tamil sad breakup songs",
  "Tamil feel good songs",
  "Tamil 90s evergreen melody",
  "Tamil 2k kids vibe songs",
  "Tamil lofi chill beats",
  "Tamil gym workout mass",
  "Munbe Vaa",
  "Why This Kolaveri Di",
  "Vaathi Coming",
  "Arabic Kuthu",
  "Hukum Tiger Ka Hukum",
  "Naa Ready Leo",
  "Katchi Sera",
  "Aasa Kooda",
  "Rowdy Baby",
  "Kaathalae Kaathalae",
  "Vaseegara",
  "Uyire Uyire",
  "Kanmani Anbodu",
  "Ennodu Nee Irundhaal",
  "Neeyum Naanum Anbe",
  "Hosanna Vinnaithaandi Varuvaayaa",
  "Kannathil Muthamittal",
  "Pachai Nirame",
  "Vennilave Vennilave",
  "Poongatrile",
  "Kadhal Sadugudu",
  "Mukkala Mukkabla",
  "Thalli Pogathey",
  "Maruvaarthai Pesathey",
  "High On Love Pyaar Prema Kaadhal",
  "Enjoy Enjaami",
  "Kanne Kalaimaane",
  "Nenjukkul Peidhidum",
  "Manasilaayo",
  "Hunter Vantaar",
  "Golden Sparrow",
  "Matta GOAT",
  "Whistle Podu"
];

const TRENDING_SEARCH_CHIPS = [
  "Anirudh hits",
  "A.R. Rahman",
  "Tamil melody",
  "Yuvan songs",
  "Tamil BGM",
  "Latest Tamil",
  "Mass kuthu",
  "Sid Sriram"
];

const TRENDING_CATEGORY_SEEDS = Object.freeze({
  tamil: "latest tamil hit songs",
  new: "new tamil songs 2025 2026",
  melody: "tamil melody hit songs",
  love: "tamil love romantic songs",
  mass: "tamil mass kuthu dance songs",
  bgm: "tamil movie bgm instrumental theme"
});

function parseIsoDurationSec(iso) {
  if (typeof iso !== "string" || !iso) return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  const hours = Number(m[1] || 0);
  const mins = Number(m[2] || 0);
  const secs = Number(m[3] || 0);
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total > 0 ? total : 0;
}

function formatDurationLabel(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function formatViewCount(rawCount) {
  const num = Number(rawCount);
  if (!Number.isFinite(num) || num < 0) return "";
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(num >= 10_000_000_000 ? 0 : 1).replace(/\.0$/, "")}B views`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M views`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(num >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K views`;
  return `${Math.floor(num)} views`;
}

function normalizeTitleFingerprint(title) {
  return decodeHtmlEntities(String(title || ""))
    .replace(/[\(\[\{][^)\]\}]*[\)\]\}]/g, " ")
    .replace(/\b(?:official|video|audio|lyrical?|full\s*song|full\s*video|hd|4k|8k|hq|uhd|mv|remix|version|song|tamil|movie)\b/gi, " ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, " ");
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

function normalizeYoutubeItem(item, rank = 0) {
  if (!item || typeof item !== "object") return null;
  const videoId = typeof item.id === "string"
    ? item.id
    : (item.id && typeof item.id.videoId === "string" ? item.id.videoId : "");
  if (!YT_VIDEO_ID_PATTERN.test(videoId)) return null;
  const snippet = item.snippet && typeof item.snippet === "object" ? item.snippet : {};
  const thumbs = snippet.thumbnails && typeof snippet.thumbnails === "object" ? snippet.thumbnails : {};
  const thumbUrl = (thumbs.maxres && thumbs.maxres.url) ||
    (thumbs.high && thumbs.high.url) ||
    (thumbs.medium && thumbs.medium.url) ||
    (thumbs.default && thumbs.default.url) || "";
  const durationSec = item.contentDetails && item.contentDetails.duration
    ? parseIsoDurationSec(item.contentDetails.duration)
    : 0;
  const viewCountRaw = item.statistics && item.statistics.viewCount !== undefined
    ? Number(item.statistics.viewCount)
    : 0;
  const viewCount = Number.isFinite(viewCountRaw) && viewCountRaw >= 0 ? viewCountRaw : 0;
  return {
    id: `youtube-${videoId}`,
    source: "youtube",
    external_id: videoId,
    title: decodeHtmlEntities(asText(snippet.title, "YouTube Track")),
    artist: decodeHtmlEntities(asText(snippet.channelTitle, "YouTube")),
    album: "",
    artwork_url: safeHttpsUrl(thumbUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration_sec: durationSec,
    duration_label: formatDurationLabel(durationSec),
    view_count: viewCount,
    view_count_label: viewCount > 0 ? formatViewCount(viewCount) : "",
    rank: rank > 0 ? rank : 0,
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

async function searchItunes(query, { limit = 15, timeoutMs = 3800 } = {}) {
  const norm = db.normalizeQuery(query);
  const cacheKey = `search:itunes:IN:${limit}:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) return { tracks: cached, cached: true };

  // country=IN prioritizes Indian & Tamil catalogs reliably
  const params = new URLSearchParams({ term: query, country: "IN", media: "music", entity: "song", limit: String(limit) });
  const { response, body } = await fetchJsonWithTimeout(`https://itunes.apple.com/search?${params}`, timeoutMs);
  if (!response.ok) throw new Error(`iTunes search failed (HTTP ${response.status}).`);
  const tracks = (body && Array.isArray(body.results) ? body.results : [])
    .map(normalizeItunesItem)
    .filter(Boolean);
  writeCache(cacheKey, "itunes", tracks, CACHE_TTL_MS);
  return { tracks, cached: false };
}

async function searchAudius(query, { timeoutMs = 3800 } = {}) {
  const norm = db.normalizeQuery(query);
  const cacheKey = `search:audius:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) return { tracks: cached, cached: true };

  const params = new URLSearchParams({ query, app_name: APP_NAME });
  const { response, body } = await fetchJsonWithTimeout(`https://api.audius.co/v1/tracks/search?${params}`, timeoutMs);
  if (!response.ok) throw new Error(`Audius search failed (HTTP ${response.status}).`);
  const tracks = (body && Array.isArray(body.data) ? body.data : [])
    .map(normalizeAudiusItem)
    .filter(Boolean);
  writeCache(cacheKey, "audius", tracks, Math.min(CACHE_TTL_MS, 6 * 60 * 60 * 1000));
  return { tracks, cached: false };
}

// Quota-efficient real YouTube India Music Trending chart (videos.list costs 1 unit vs 100 for search.list)
async function fetchYoutubeIndiaMusicChart(maxResults = 25) {
  if (!YOUTUBE_API_KEY) {
    return { disabled: true, tracks: [], cached: false, error: "YOUTUBE_API_KEY is not configured." };
  }
  const cacheKey = `yt:chart:IN:10:${maxResults}`;
  const cached = readCache(cacheKey);
  if (cached) return { disabled: false, tracks: cached, cached: true, error: null };

  const params = new URLSearchParams({
    part: "snippet,contentDetails,statistics",
    chart: "mostPopular",
    videoCategoryId: "10",
    regionCode: "IN",
    maxResults: String(maxResults),
    key: YOUTUBE_API_KEY
  });
  const { response, body } = await fetchJsonWithTimeout(`https://www.googleapis.com/youtube/v3/videos?${params}`, 3800);
  if (!response.ok) throw new Error(parseYoutubeError(response.status, body));
  const tracks = (body && Array.isArray(body.items) ? body.items : [])
    .map((item, idx) => normalizeYoutubeItem(item, idx + 1))
    .filter(Boolean);
  if (tracks.length) {
    writeCache(cacheKey, "youtube_chart", tracks, Math.min(CACHE_TTL_MS, 60 * 60 * 1000));
    try { db.upsertTracks(tracks); } catch { /* ignore */ }
  }
  return { disabled: false, tracks, cached: false, error: null };
}

async function fetchAudiusTrending(limit = 20) {
  const cacheKey = `audius:trending:${limit}`;
  const cached = readCache(cacheKey);
  if (cached) return { tracks: cached, cached: true };

  const params = new URLSearchParams({ app_name: APP_NAME, limit: String(limit) });
  const { response, body } = await fetchJsonWithTimeout(`https://api.audius.co/v1/tracks/trending?${params}`, 3500);
  if (!response.ok) throw new Error(`Audius trending failed (HTTP ${response.status}).`);
  const tracks = (body && Array.isArray(body.data) ? body.data : [])
    .map(normalizeAudiusItem)
    .filter(Boolean);
  if (tracks.length) {
    writeCache(cacheKey, "audius_trending", tracks, Math.min(CACHE_TTL_MS, 60 * 60 * 1000));
    try { db.upsertTracks(tracks); } catch { /* ignore */ }
  }
  return { tracks, cached: false };
}

// Live YouTube-style suggestions (NEVER calls YouTube Data API search quota!)
async function getLiveSuggestions(prefix = "", limit = 10) {
  const raw = String(prefix || "").trim().slice(0, 120);
  const norm = db.normalizeQuery(raw);
  const localDbSuggestions = db.getSuggestions(raw, 6);

  if (!norm) {
    return {
      query: raw,
      trendingQueries: TRENDING_SEARCH_CHIPS,
      suggestions: localDbSuggestions.slice(0, limit)
    };
  }

  const cacheKey = `suggest:v2:${norm}`;
  const cached = readCache(cacheKey);
  if (cached) {
    // Merge fresh local history hits in front of cached public live suggestions
    const seen = new Set();
    const merged = [];
    for (const item of [...localDbSuggestions, ...cached]) {
      const k = `${item.type === "history" ? "h" : "q"}:${db.normalizeQuery(item.text)}`;
      if (!item.text || seen.has(k)) continue;
      seen.add(k);
      merged.push(item);
      if (merged.length >= limit) break;
    }
    return { query: raw, trendingQueries: TRENDING_SEARCH_CHIPS, suggestions: merged };
  }

  const scorePhrase = (phrase) => {
    const h = db.normalizeQuery(phrase);
    if (!h) return 0;
    if (h.startsWith(norm)) return 4;
    const words = h.split(/[\s\-–—_.,()[\]{}|/]+/).filter(Boolean);
    if (words.some((w) => w.startsWith(norm))) return 3;
    if (h.includes(norm)) return 2;
    // Light fuzzy match: all query tokens (len >= 2) appear somewhere
    const qTokens = norm.split(/\s+/).filter((t) => t.length >= 2);
    if (qTokens.length > 1 && qTokens.every((t) => h.includes(t))) return 1;
    return 0;
  };

  const dictMatches = TAMIL_SUGGEST_DICTIONARY
    .map((text, idx) => ({ text, score: scorePhrase(text), idx }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, 6)
    .map((entry) => ({ type: "query", text: entry.text }));

  let liveItems = [];
  if (norm.length >= 2) {
    const [itunesRes, audiusRes] = await Promise.allSettled([
      searchItunes(raw, { limit: 6, timeoutMs: 2500 }),
      searchAudius(raw, { timeoutMs: 2500 })
    ]);
    const itTracks = itunesRes.status === "fulfilled" ? itunesRes.value.tracks.slice(0, 5) : [];
    const auTracks = audiusRes.status === "fulfilled" ? audiusRes.value.tracks.slice(0, 3) : [];
    for (const t of [...itTracks, ...auTracks]) {
      liveItems.push({
        type: "track",
        text: t.title,
        artist: t.artist,
        trackId: t.id,
        source: t.source
      });
    }
  }

  const publicSuggestions = [];
  const seenPublic = new Set();
  for (const item of [...dictMatches, ...liveItems]) {
    const k = db.normalizeQuery(item.text);
    if (!k || seenPublic.has(k)) continue;
    seenPublic.add(k);
    publicSuggestions.push(item);
    if (publicSuggestions.length >= 10) break;
  }

  if (publicSuggestions.length) {
    writeCache(cacheKey, "suggest", publicSuggestions, 10 * 60 * 1000);
  }

  const merged = [];
  const seen = new Set();
  for (const item of [...localDbSuggestions, ...publicSuggestions]) {
    const k = `${item.type === "history" ? "h" : "q"}:${db.normalizeQuery(item.text)}`;
    if (!item.text || seen.has(k)) continue;
    seen.add(k);
    merged.push(item);
    if (merged.length >= limit) break;
  }

  return {
    query: raw,
    trendingQueries: TRENDING_SEARCH_CHIPS,
    suggestions: merged
  };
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

function dedupeNearDuplicateTracks(tracks, excludedIds = new Set(), excludedTitleFps = new Set()) {
  const seenIds = new Set(excludedIds);
  const seenFps = new Set(excludedTitleFps);
  const out = [];
  for (const t of tracks) {
    if (!t || !t.id || seenIds.has(t.id)) continue;
    const fp = normalizeTitleFingerprint(t.title);
    if (fp && fp.length >= 4 && seenFps.has(fp)) continue;
    seenIds.add(t.id);
    if (fp && fp.length >= 4) seenFps.add(fp);
    out.push(t);
  }
  return out;
}

async function getTrendingTracks(rawCategory = "all") {
  const category = String(rawCategory || "all").trim().toLocaleLowerCase();
  const safeCategory = ["all", "tamil", "india", "new", "melody", "love", "mass", "bgm", "bgplay"].includes(category)
    ? category
    : "all";

  // Dedicated BG Play Trending (Audius)
  if (safeCategory === "bgplay") {
    const cacheKey = "trending:cat:bgplay:v3";
    const cached = readCache(cacheKey);
    if (cached) {
      return {
        category: safeCategory,
        tracks: cached,
        chartTracks: [],
        bgPlayTracks: cached,
        quickPicks: cached.slice(0, 10),
        seedQuery: "audius trending",
        source: "audius_trending",
        cached: true,
        warning: null
      };
    }
    const [auTrendRes, auTamilRes] = await Promise.allSettled([
      fetchAudiusTrending(20),
      searchAudius("tamil")
    ]);
    const auTrend = auTrendRes.status === "fulfilled" ? auTrendRes.value.tracks : [];
    const auTamil = auTamilRes.status === "fulfilled" ? auTamilRes.value.tracks : [];
    const merged = dedupeNearDuplicateTracks(sortByTamilPriority([...auTamil, ...auTrend], true)).slice(0, 24);
    if (merged.length) {
      writeCache(cacheKey, "audius_trending", merged, Math.min(CACHE_TTL_MS, 60 * 60 * 1000));
    }
    return {
      category: safeCategory,
      tracks: merged,
      chartTracks: [],
      bgPlayTracks: merged,
      quickPicks: merged.slice(0, 10),
      seedQuery: "tamil bg play",
      source: merged.length ? "audius_trending" : "none",
      cached: false,
      warning: merged.length ? null : "BG Play trending tracks are temporarily unavailable."
    };
  }

  // Category-specific curated moods (new, melody, love, mass, bgm, tamil)
  if (safeCategory !== "all" && safeCategory !== "india") {
    const seedQuery = TRENDING_CATEGORY_SEEDS[safeCategory] || TAMIL_TRENDING_SEEDS[0];
    const cacheKey = `trending:cat:${safeCategory}:v3`;
    const cached = readCache(cacheKey);
    if (cached) {
      return {
        category: safeCategory,
        tracks: cached.tracks,
        chartTracks: cached.chartTracks || [],
        bgPlayTracks: cached.bgPlayTracks || [],
        quickPicks: cached.tracks.slice(0, 10),
        seedQuery,
        source: `category_${safeCategory}`,
        cached: true,
        warning: null
      };
    }

    const [ytRes, itunesRes, audiusRes, chartRes] = await Promise.allSettled([
      YOUTUBE_API_KEY ? searchYoutube(seedQuery, 12) : Promise.resolve({ disabled: true, tracks: [] }),
      searchItunes(seedQuery),
      searchAudius(seedQuery),
      safeCategory === "tamil" ? fetchYoutubeIndiaMusicChart(25) : Promise.resolve({ disabled: true, tracks: [] })
    ]);

    const chartAll = chartRes.status === "fulfilled" && !chartRes.value.disabled ? chartRes.value.tracks : [];
    const tamilChart = chartAll.filter((t) => scoreTamilRelevance(t) > 0);
    const ytTracks = ytRes.status === "fulfilled" && !ytRes.value.disabled ? ytRes.value.tracks : [];
    const audiusTracks = audiusRes.status === "fulfilled" ? audiusRes.value.tracks : [];
    const itunesTracks = itunesRes.status === "fulfilled" ? itunesRes.value.tracks : [];

    const ranked = dedupeNearDuplicateTracks(
      sortByTamilPriority([...tamilChart, ...ytTracks, ...audiusTracks, ...itunesTracks], true)
    ).slice(0, 24);
    const bgPlayTracks = dedupeNearDuplicateTracks([...audiusTracks, ...itunesTracks]).slice(0, 14);

    if (ranked.length) {
      const bundle = { tracks: ranked, chartTracks: tamilChart.slice(0, 12), bgPlayTracks };
      writeCache(cacheKey, `category_${safeCategory}`, bundle, Math.min(CACHE_TTL_MS, 2 * 60 * 60 * 1000));
      try { db.upsertTracks(ranked); } catch { /* ignore */ }
      return {
        category: safeCategory,
        tracks: ranked,
        chartTracks: bundle.chartTracks,
        bgPlayTracks,
        quickPicks: ranked.slice(0, 10),
        seedQuery,
        source: `category_${safeCategory}`,
        cached: false,
        warning: null
      };
    }
  }

  // "all" or "india": Real YouTube India Music Trending Chart + Tamil Hits + BG Play Trending (Audius)
  const seedIndex = Math.floor(Date.now() / (2 * 60 * 60 * 1000)) % TAMIL_TRENDING_SEEDS.length;
  const seedQuery = TAMIL_TRENDING_SEEDS[seedIndex];
  const cacheKey = `trending:chart:${safeCategory}:v3:${seedIndex}`;
  const cached = readCache(cacheKey);
  if (cached) {
    return {
      category: safeCategory,
      tracks: cached.tracks,
      chartTracks: cached.chartTracks || [],
      bgPlayTracks: cached.bgPlayTracks || [],
      quickPicks: cached.quickPicks || cached.tracks.slice(0, 10),
      seedQuery,
      source: cached.source || "youtube_chart_and_tamil",
      cached: true,
      warning: null
    };
  }

  const [chartRes, itunesRes, audiusRes, auTrendRes] = await Promise.allSettled([
    fetchYoutubeIndiaMusicChart(25),
    searchItunes(seedQuery),
    searchAudius(seedQuery),
    fetchAudiusTrending(16)
  ]);

  const chartTracksRaw = chartRes.status === "fulfilled" && !chartRes.value.disabled ? chartRes.value.tracks : [];
  const itunesTracks = itunesRes.status === "fulfilled" ? itunesRes.value.tracks : [];
  const audiusSearch = audiusRes.status === "fulfilled" ? audiusRes.value.tracks : [];
  const audiusTrend = auTrendRes.status === "fulfilled" ? auTrendRes.value.tracks : [];

  const chartTracks = safeCategory === "india"
    ? chartTracksRaw.slice(0, 20)
    : sortByTamilPriority(chartTracksRaw, true).map((t, i) => ({ ...t, rank: i + 1 })).slice(0, 18);

  const bgPlayTracks = dedupeNearDuplicateTracks(
    sortByTamilPriority([...audiusSearch, ...audiusTrend], true)
  ).slice(0, 14);

  const combined = dedupeNearDuplicateTracks(
    safeCategory === "india"
      ? [...chartTracks, ...audiusSearch, ...itunesTracks]
      : sortByTamilPriority([...chartTracks, ...audiusSearch, ...itunesTracks, ...audiusTrend], true)
  ).slice(0, 25);

  // Quick Picks: balanced mix of BG Play (Audius), iTunes, and YouTube chart hits
  const quickPicks = dedupeNearDuplicateTracks([
    ...audiusSearch.slice(0, 3),
    ...itunesTracks.slice(0, 4),
    ...chartTracks.slice(0, 4),
    ...audiusTrend.slice(0, 3)
  ]).slice(0, 10);

  if (combined.length) {
    const source = chartTracks.length ? "youtube_chart_and_tamil" : "tamil_curated";
    const bundle = { tracks: combined, chartTracks, bgPlayTracks, quickPicks, source };
    writeCache(cacheKey, source, bundle, Math.min(CACHE_TTL_MS, 60 * 60 * 1000));
    try { db.upsertTracks(combined); } catch { /* ignore */ }
    return {
      category: safeCategory,
      tracks: combined,
      chartTracks,
      bgPlayTracks,
      quickPicks,
      seedQuery,
      source,
      cached: false,
      warning: null
    };
  }

  const fallback = db.getRecentCatalogFallback(15);
  return {
    category: safeCategory,
    tracks: fallback,
    chartTracks: [],
    bgPlayTracks: fallback.filter((t) => t.source === "audius"),
    quickPicks: fallback.slice(0, 10),
    seedQuery,
    source: fallback.length ? "catalog_fallback" : "none",
    cached: false,
    warning: fallback.length ? null : "Trending feed is temporarily unavailable."
  };
}

function buildRelatedSearchQueries(target) {
  const cleaned = cleanYoutubeTitleForLyrics(target.title, target.artist);
  const artist = cleaned.artist && !/^(youtube|unknown artist|local audio|various artists)$/i.test(cleaned.artist)
    ? cleaned.artist
    : "";
  const album = target.album && !/^(single|original motion picture|soundtrack|youtube)$/i.test(target.album)
    ? String(target.album).replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim()
    : "";
  const explicitOther = hasExplicitOtherLanguage(`${target.title} ${target.artist} ${target.album || ""}`);
  const langSuffix = explicitOther ? "" : " tamil";

  const keywordPart = cleaned.title
    .split(/[\s\-–—]+/)
    .filter((w) => w.length >= 3)
    .slice(0, 2)
    .join(" ");

  const primaryBase = artist || album || keywordPart || target.title;
  let primaryQuery = primaryBase;
  if (!explicitOther && !/\btamil\b/i.test(primaryQuery) && !TAMIL_UNICODE_PATTERN.test(primaryQuery)) {
    primaryQuery = `${primaryQuery}${langSuffix}`;
  }
  primaryQuery = primaryQuery.trim().slice(0, 100);

  let secondaryQuery = "";
  if (album && artist && !album.toLocaleLowerCase().includes(artist.toLocaleLowerCase())) {
    secondaryQuery = `${album}${!explicitOther && !/\btamil\b/i.test(album) ? " tamil" : ""}`.trim().slice(0, 100);
  } else if (!explicitOther) {
    secondaryQuery = "tamil melody hit songs";
  }

  return {
    primaryQuery,
    secondaryQuery: secondaryQuery && secondaryQuery.toLocaleLowerCase() !== primaryQuery.toLocaleLowerCase() ? secondaryQuery : "",
    cleanedTitle: cleaned.title,
    cleanedArtist: artist,
    album,
    explicitOther
  };
}

async function getRelatedWithFallback({ trackId, title = "", artist = "", album = "", source = "", videoId = "", excludeIds = [], limit = 15 }) {
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 15));
  const disliked = db.getDislikedTrackIds();
  const excludedSet = new Set([trackId, ...(videoId ? [`youtube-${videoId}`] : []), ...(Array.isArray(excludeIds) ? excludeIds : [])].filter(Boolean));
  const excludedTitleFps = new Set();
  const seedFp = normalizeTitleFingerprint(title);
  if (seedFp && seedFp.length >= 4) excludedTitleFps.add(seedFp);

  let local = trackId ? db.getRelatedTracks(trackId, safeLimit) : null;
  const targetTrack = (local && local.track) || (title ? {
    id: trackId || `seed-${db.normalizeQuery(title).slice(0, 24)}`,
    source: source || "youtube",
    title,
    artist,
    album
  } : null);

  if (!targetTrack) return null;
  const targetFp = normalizeTitleFingerprint(targetTrack.title);
  if (targetFp && targetFp.length >= 4) excludedTitleFps.add(targetFp);

  const info = buildRelatedSearchQueries(targetTrack);
  const rankRelated = (candidates) => {
    const artistLower = info.cleanedArtist.toLocaleLowerCase();
    const albumLower = info.album.toLocaleLowerCase();
    return candidates
      .map((item, idx) => {
        const iArtist = String(item.artist || "").toLocaleLowerCase();
        const iTitle = String(item.title || "").toLocaleLowerCase();
        const iAlbum = String(item.album || "").toLocaleLowerCase();
        let score = 0;
        if (artistLower && (iArtist === artistLower || iArtist.includes(artistLower))) score += 12;
        if (albumLower && albumLower.length >= 3 && (iAlbum.includes(albumLower) || iTitle.includes(albumLower))) score += 10;
        if (!info.explicitOther) score += scoreTamilRelevance(item);
        if (item.source === "audius") score += 2; // slight boost for lock-screen/BG-safe playback
        return { item, idx, score };
      })
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .map((e) => e.item);
  };

  let pool = [];
  if (local && Array.isArray(local.related)) {
    pool.push(...local.related);
  }

  if (targetTrack.source !== "local") {
    const cacheKey = `related:v3:${db.normalizeQuery(info.primaryQuery)}|${db.normalizeQuery(info.secondaryQuery)}`;
    let upstreamTracks = readCache(cacheKey);
    if (!upstreamTracks) {
      const tasks = [
        YOUTUBE_API_KEY ? searchYoutube(info.primaryQuery, 10) : Promise.resolve({ disabled: true, tracks: [] }),
        searchItunes(info.primaryQuery, { limit: 12 }),
        searchAudius(info.primaryQuery)
      ];
      if (info.secondaryQuery) {
        tasks.push(searchItunes(info.secondaryQuery, { limit: 8 }));
        tasks.push(searchAudius(info.secondaryQuery));
      }
      const results = await Promise.allSettled(tasks);
      const gathered = [];
      for (const r of results) {
        if (r.status === "fulfilled" && !r.value.disabled && Array.isArray(r.value.tracks)) {
          gathered.push(...r.value.tracks);
        }
      }
      upstreamTracks = dedupeNearDuplicateTracks(rankRelated(gathered));
      if (upstreamTracks.length) {
        writeCache(cacheKey, "related", upstreamTracks, Math.min(CACHE_TTL_MS, 12 * 60 * 60 * 1000));
        try { db.upsertTracks(upstreamTracks); } catch { /* ignore */ }
      }
    }
    if (Array.isArray(upstreamTracks)) {
      pool.push(...upstreamTracks);
    }
  }

  const filtered = pool.filter((item) => item && item.id && !disliked.has(item.id));
  const rankedFinal = dedupeNearDuplicateTracks(rankRelated(filtered), excludedSet, excludedTitleFps);

  return {
    track: targetTrack,
    related: rankedFinal.slice(0, safeLimit)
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
  getLiveSuggestions,
  getTrendingTracks,
  getArtistTracks,
  getRelatedWithFallback,
  fetchLyrics,
  cleanYoutubeTitleForLyrics,
  scoreTamilRelevance,
  shouldBiasQueryToTamil,
  parseIsoDurationSec,
  formatViewCount,
  TRENDING_SEARCH_CHIPS
});
