const path = require("node:path");
const dotenv = require("dotenv");

const ROOT_DIR = path.resolve(__dirname, "..");
const IS_SERVERLESS = Boolean(process.env.VERCEL);
if (!IS_SERVERLESS) {
  dotenv.config({ path: path.join(ROOT_DIR, ".env"), quiet: true });
}

function parsePositiveInt(value, fallback, min, max) {
  const num = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

const PORT = parsePositiveInt(process.env.PORT, 3000, 1, 65535);
const CACHE_TTL_HOURS = parsePositiveInt(process.env.CACHE_TTL_HOURS, 24, 1, 168);
const CACHE_TTL_MS = CACHE_TTL_HOURS * 60 * 60 * 1000;
const rawYoutubeKey = typeof process.env.YOUTUBE_API_KEY === "string" ? process.env.YOUTUBE_API_KEY.trim() : "";
const YOUTUBE_API_KEY = rawYoutubeKey && rawYoutubeKey !== "your_key_here" ? rawYoutubeKey : "";
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "pulse-music.db");
const DB_MODE = IS_SERVERLESS ? "memory" : "node:sqlite";

module.exports = Object.freeze({
  ROOT_DIR,
  DATA_DIR,
  DB_PATH,
  DB_MODE,
  IS_SERVERLESS,
  PORT,
  CACHE_TTL_HOURS,
  CACHE_TTL_MS,
  YOUTUBE_API_KEY,
  NODE_ENV: process.env.NODE_ENV || "development"
});
