const CACHE_VERSION = "v6";
const CACHE_NAME = `akilan-music-world-${CACHE_VERSION}`;
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./js/utils.js",
  "./js/api-config.js",
  "./js/nativeAudioBridge.js",
  "./js/artists-data.js",
  "./js/local-store.js",
  "./js/api-client.js",
  "./js/store.js",
  "./js/player.js",
  "./js/pip-player.js",
  "./js/ui/cards.js",
  "./js/ui/search.js",
  "./js/ui/views.js",
  "./js/ui/nowPlaying.js",
  "./js/local-library.js",
  "./js/lyric-card.js",
  "./js/main.js",
  "./assets/icons/icon.svg",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png"
];
const BYPASS_HOSTS = [
  "googleapis.com",
  "youtube.com",
  "youtube-nocookie.com",
  "ytimg.com"
];

function isBypassedHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return BYPASS_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function shouldBypassCache(request) {
  if (request.method !== "GET") return true;
  if (request.headers && request.headers.has("range")) return true;
  if (request.destination === "audio" || request.destination === "video") return true;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return true;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;
  if (isBypassedHost(url.hostname)) return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return true;
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        APP_SHELL.map((asset) => cache.add(new Request(asset, { cache: "reload" })))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) =>
            key.startsWith("pulse-music-shell-") ||
            key.startsWith("jhony-music-world-") ||
            (key.startsWith("akilan-music-world-") && key !== CACHE_NAME)
          )
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (shouldBypassCache(request)) return;

  // Cache-First with silent background revalidation (stale-while-revalidate) for instant mobile shell loads
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.status === 200 && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, clone))
              .catch(() => {});
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }

      return networkFetch.then((response) => {
        if (response) return response;
        if (request.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      });
    })
  );
});
