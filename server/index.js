const os = require("node:os");
const config = require("./config");
const db = require("./db");
const app = require("./app");

function getLocalLanUrls(port) {
  const urls = [];
  try {
    const interfaces = os.networkInterfaces();
    for (const entries of Object.values(interfaces)) {
      if (!Array.isArray(entries)) continue;
      for (const info of entries) {
        if (info && info.family === "IPv4" && !info.internal && info.address) {
          urls.push(`http://${info.address}:${port}`);
        }
      }
    }
  } catch { /* ignore */ }
  return Array.from(new Set(urls));
}

if (require.main === module && !process.env.VERCEL) {
  const HOST = (process.env.HOST || "0.0.0.0").trim() || "0.0.0.0";
  const server = app.listen(config.PORT, HOST, () => {
    const lanUrls = getLocalLanUrls(config.PORT);
    console.log("Akilan Music World server is running:");
    console.log(`  Local (PC):        http://localhost:${config.PORT}`);
    if (lanUrls.length) {
      lanUrls.forEach((url) => console.log(`  Mobile (Same Wi-Fi): ${url}`));
    } else {
      console.log("  Mobile (Same Wi-Fi): unavailable (no active IPv4 LAN interface detected)");
    }
    console.log(`  YouTube API key:   ${config.YOUTUBE_API_KEY ? "configured" : "not set (iTunes, Audius & link playback active)"}`);
    console.log(`  Cache TTL:         ${config.CACHE_TTL_HOURS}h | DB: ${config.DB_MODE}${config.IS_SERVERLESS ? "" : ` (${config.DB_PATH})`}`);
  });

  server.on("error", (err) => {
    if (err && err.code === "EADDRINUSE") {
      console.error(`Port ${config.PORT} is already in use. Stop the other server (e.g. npx serve) or set a different PORT in .env.`);
      db.closeDb();
      process.exit(1);
    }
    throw err;
  });

  const shutdown = () => {
    console.log("\nShutting down Akilan Music World server...");
    server.close(() => {
      db.closeDb();
      process.exit(0);
    });
    setTimeout(() => {
      db.closeDb();
      process.exit(0);
    }, 3000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = app;
