# Akilan Music World

**Akilan Music World • Developed by Akilan**

Akilan Music World is a mobile-first, Tamil-first full-stack music search & listening PWA featuring a vibrant coral-orange (`#F45D43`) and crisp white mobile theme with a split-panel Now Playing view. Powered by Node.js, Express, `node:sqlite`, plain HTML, CSS, and modular vanilla JavaScript, it combines iTunes (`country=IN`) 30s previews, Audius full tracks, optional server-side **YouTube Data API v3** full songs (official YouTube IFrame Player), **LRCLIB** synced lyrics, automatic related **Up Next** queues, **Share Lyric Card**, lock-screen `MediaSession` controls, and offline IndexedDB local audio.

> **Important:** Run the Express server (`npm run dev` or `npm start`) — opening via a static-only server like `npx serve` or VS Code Live Server will return `404` on `/api/*` requests.

---

## Run Locally (PC)

1. *(Optional)* Copy `.env.example` to `.env` to configure your YouTube Data API v3 key or custom port:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install dependencies (if `node_modules/` isn’t present yet):
   ```bash
   npm install
   ```
3. Start the server:
   - Development (auto-reload): `npm run dev`
   - Production-style: `npm start`
4. Open the URL printed in your terminal:
   - **Local (PC):** `http://localhost:3000`
   - **Mobile (Same Wi-Fi):** `http://<YOUR_LAN_IP>:3000`

---

## Open on Your Mobile Phone

### A) Same Wi-Fi (Instant LAN Preview)
1. Make sure your PC and phone are connected to the same Wi-Fi network.
2. Start the server (`npm start` or `npm run dev`). It listens on `0.0.0.0` and prints your phone URL (e.g., `http://192.168.1.12:3000`).
3. Open that URL in Chrome / Safari on your phone. *(If Windows Firewall prompts, allow Node.js on Private networks.)*

> Note: Full PWA install prompts and service workers require **HTTPS** (or `localhost`). Use Cloudflare Tunnel or Render below to test real home-screen installation on Android/iOS.

### B) Instant HTTPS Link via Cloudflare Tunnel (PWA Install Testing)
1. Install `cloudflared` (or download from [Cloudflare Downloads](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)).
2. With Akilan Music World running on port `3000`, open a second terminal and run:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
3. Open the printed `https://*.trycloudflare.com` URL in Chrome on your Android phone and tap **Install App** (or **⋮ → Install app / Add to Home screen**).

### C) Free 24/7 Hosting on Render (Node.js Web Service)
1. Push this repository to GitHub (keep `.env`, `node_modules/`, and `server/data/` git-ignored).
2. Sign in to [Render](https://render.com/) and click **New → Web Service**, then connect your GitHub repo.
3. Use these settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Add environment variables under **Environment**:
   - `NODE_ENV=production`
   - `YOUTUBE_API_KEY=<your_key>` *(optional)*
   - `CACHE_TTL_HOURS=24`
5. Click **Create Web Service**. Once live, open your `https://*.onrender.com` URL on your phone and install **Akilan Music World** as a standalone portrait app!

*(Note: on Render's free tier, local SQLite disk storage resets on redeploys/restarts; attach a persistent disk or swap `server/db.js` to Postgres when you want permanent cloud history.)*

---

## Optional: YouTube Data API v3 Key

No API key is hardcoded in this repo. You can paste any `youtube.com/watch?v=...` or `youtu.be/...` link with zero key, or add your own free server key:

1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Library** → enable **YouTube Data API v3**.
2. Go to **Credentials → Create credentials → API key** and restrict it to **YouTube Data API v3**.
3. Set `YOUTUBE_API_KEY=<your_key>` in `.env` (or Render Environment Variables) and restart the server.
4. Successful YouTube searches are cached in SQLite (`api_cache`) for `CACHE_TTL_HOURS` (default `24h`) to save daily quota.

---

## PWA Icons & Attribution

Crisp **`192×192`** and **`512×512`** coral-and-white PNG icons are included under `assets/icons/` (`icon-192.png`, `icon-512.png`, plus `icon.svg`) and wired into `manifest.json` and `sw.js` (`akilan-music-world-v1`).

**Akilan Music World • Developed by Akilan**
