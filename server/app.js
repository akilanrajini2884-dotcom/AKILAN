const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const config = require("./config");
const db = require("./db");
const musicRoutes = require("./routes/music");
const libraryRoutes = require("./routes/library");

const app = express();
app.disable("x-powered-by");
// Trust reverse proxy headers on Vercel, Render, Cloudflare Tunnel, Railway, etc.
app.set("trust proxy", 1);

// Allow Capacitor WebView origins to call /api/*
const ALLOWED_CORS_ORIGINS = new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost"
]);
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === "string" && ALLOWED_CORS_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
  }
  next();
});

// Initialize database schema & seed default settings (no-op pure memory on Vercel)
db.initDb();

// Security headers + CSP compatible with YouTube IFrame API, iTunes, Audius, LRCLIB & local blob URLs
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://www.youtube.com", "https://s.ytimg.com"],
      frameSrc: ["'self'", "https://www.youtube.com", "https://www.youtube-nocookie.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      mediaSrc: ["'self'", "blob:", "https:"],
      connectSrc: [
        "'self'",
        "https://itunes.apple.com",
        "https://api.audius.co",
        "https://*.audius.co",
        "https://lrclib.net",
        "https://www.googleapis.com",
        "https://www.youtube.com",
        "https://*.ytimg.com",
        "https:"
      ],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      workerSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      upgradeInsecureRequests: null
    }
  }
}));

// Cap JSON payload size
app.use(express.json({ limit: "1mb" }));

// Handle malformed JSON request bodies cleanly
app.use((err, req, res, next) => {
  if (err && err.type === "entity.parse.failed") {
    res.status(400).json({ error: "Invalid JSON payload." });
    return;
  }
  if (err && err.type === "entity.too.large") {
    res.status(413).json({ error: "Request body exceeds the 1MB limit." });
    return;
  }
  next(err);
});

// Rate limiting on /api/*
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many API requests. Please slow down and try again." }
});
app.use("/api", apiLimiter);

// Mount REST API routers
app.use("/api", musicRoutes);
app.use("/api", libraryRoutes);

// 404 handler for unknown API routes
app.use("/api", (req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

// Explicitly block sensitive directories & files before static serving
const BLOCKED_PATH_PATTERN = /^\/(?:server|node_modules|\.git|\.vscode|\.vercel|\.env(?:[./]|$)|package(?:-lock)?\.json|vercel\.json|pulse-music|readme\.md)(?:\/|$)|\.(?:db|db-wal|db-shm|sqlite3?|log)$/i;
app.use((req, res, next) => {
  let decoded = req.path;
  try {
    decoded = decodeURIComponent(req.path);
  } catch {
    res.status(400).json({ error: "Malformed URL path." });
    return;
  }
  const normalized = path.posix.normalize(decoded.replace(/\\/g, "/"));
  if (normalized.includes("..") || BLOCKED_PATH_PATTERN.test(normalized)) {
    res.status(404).send("Not found");
    return;
  }
  next();
});

// Allow-listed static frontend assets from the workspace root (local server mode)
const staticOptions = { dotfiles: "deny", index: false, maxAge: 0 };
app.use("/css", express.static(path.join(config.ROOT_DIR, "css"), staticOptions));
app.use("/js", express.static(path.join(config.ROOT_DIR, "js"), staticOptions));
app.use("/assets", express.static(path.join(config.ROOT_DIR, "assets"), staticOptions));

const rootFiles = new Set(["/index.html", "/manifest.json", "/sw.js"]);
app.get(Array.from(rootFiles), (req, res) => {
  const fileName = req.path.slice(1);
  if (fileName === "sw.js") {
    res.setHeader("Cache-Control", "no-cache");
  }
  res.sendFile(path.join(config.ROOT_DIR, fileName));
});

app.get("/", (req, res) => {
  res.sendFile(path.join(config.ROOT_DIR, "index.html"));
});

// Fallback 404 for unknown non-API paths
app.use((req, res) => {
  res.status(404).send("Not found");
});

// Central error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("[Akilan Music World Server Error]", err && err.message ? err.message : err);
  if (res.headersSent) return;
  const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600
    ? err.status
    : 500;
  res.status(status).json({
    error: status >= 500 ? "Internal server error." : (err.message || "Request failed.")
  });
});

module.exports = app;
