const YT_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const SVG_NS = "http://www.w3.org/2000/svg";

export function safeHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

export function safeContentUri(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.startsWith("content://") ? trimmed : "";
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(mins).padStart(2, "0")}:${secs}` : `${mins}:${secs}`;
}

export function el(tag, className = "", text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function svgIcon(paths, size = 20, extraAttrs = {}) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", extraAttrs.fill || "none");
  svg.setAttribute("stroke", extraAttrs.stroke || "currentColor");
  svg.setAttribute("stroke-width", String(extraAttrs.strokeWidth ?? 1.9));
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const def of paths) {
    if (typeof def === "string") {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", def);
      svg.append(p);
    } else if (def && def.tag) {
      const shape = document.createElementNS(SVG_NS, def.tag);
      for (const [k, v] of Object.entries(def)) {
        if (k !== "tag") shape.setAttribute(k, String(v));
      }
      svg.append(shape);
    }
  }
  return svg;
}

export const ICONS = {
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  home: ["M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1z"],
  explore: [{ tag: "circle", cx: 12, cy: 12, r: 9 }, "m15.5 8.5-2.2 5-5 2.2 2.2-5z"],
  search: [{ tag: "circle", cx: 11, cy: 11, r: 7 }, "m20 20-3.8-3.8"],
  history: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3.5 2"],
  library: ["M4 6v12", "M9 4v16", "M14 8l6 2v8l-6-2z"],
  like: ["M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z", "M7 11l4.2-6.8a1.6 1.6 0 0 1 2.9.9L13.5 10h5.3a2 2 0 0 1 1.9 2.5l-1.4 5.5a2 2 0 0 1-1.9 1.5H7"],
  dislike: ["M17 13V4h3a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1z", "M17 13l-4.2 6.8a1.6 1.6 0 0 1-2.9-.9l.6-4.9H5.2a2 2 0 0 1-1.9-2.5l1.4-5.5A2 2 0 0 1 6.6 4H17"],
  clock: [{ tag: "circle", cx: 12, cy: 12, r: 9 }, "M12 7v5l3 2"],
  playlist: ["M3 6h12", "M3 11h12", "M3 16h8", "M18 11v7", "M15 15h6"],
  artists: [{ tag: "circle", cx: 9.5, cy: 8.5, r: 3.5 }, "M3 19.5c0-3 2.9-5 6.5-5s6.5 2 6.5 5", { tag: "circle", cx: 17.5, cy: 9.5, r: 2.3 }, "M16 14.5c2.7.2 5 1.8 5 4.5"],
  music: ["M9 18V5l12-2v13", { tag: "circle", cx: 6, cy: 18, r: 3 }, { tag: "circle", cx: 18, cy: 16, r: 3 }],
  settings: [{ tag: "circle", cx: 12, cy: 12, r: 3 }, "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 .92 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51.92H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51.92z"],
  more: [{ tag: "circle", cx: 12, cy: 5, r: 1.4, fill: "currentColor", stroke: "none" }, { tag: "circle", cx: 12, cy: 12, r: 1.4, fill: "currentColor", stroke: "none" }, { tag: "circle", cx: 12, cy: 19, r: 1.4, fill: "currentColor", stroke: "none" }],
  play: [{ tag: "polygon", points: "6,4 20,12 6,20", fill: "currentColor", stroke: "none" }],
  pause: [{ tag: "rect", x: 6, y: 4, width: 4, height: 16, rx: 1, fill: "currentColor", stroke: "none" }, { tag: "rect", x: 14, y: 4, width: 4, height: 16, rx: 1, fill: "currentColor", stroke: "none" }],
  prev: [{ tag: "rect", x: 5, y: 5, width: 2.5, height: 14, rx: 1, fill: "currentColor", stroke: "none" }, { tag: "polygon", points: "19,5 9,12 19,19", fill: "currentColor", stroke: "none" }],
  next: [{ tag: "rect", x: 16.5, y: 5, width: 2.5, height: 14, rx: 1, fill: "currentColor", stroke: "none" }, { tag: "polygon", points: "5,5 15,12 5,19", fill: "currentColor", stroke: "none" }],
  shuffle: ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "M15 15l6 6", "M4 4l5 5"],
  repeat: ["m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3"],
  volume: ["M11 5 6 9H2v6h4l5 4z", "M15.5 8.5a5 5 0 0 1 0 7", "M19 5a9.5 9.5 0 0 1 0 14"],
  mute: ["M11 5 6 9H2v6h4l5 4z", "m23 9-6 6", "m17 9 6 6"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  chevronDown: ["m6 9 6 6 6-6"],
  chevronUp: ["m18 15-6-6-6 6"],
  trash: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"],
  share: ["M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7", "m16 6-4-4-4 4", "M12 2v13"],
  queue: ["M3 6h13", "M3 12h13", "M3 18h9", "m17 15 4 2.5L17 20z"],
  radio: [{ tag: "circle", cx: 12, cy: 12, r: 2 }, "M16.24 7.76a6 6 0 0 1 0 8.49", "M7.76 16.24a6 6 0 0 1 0-8.49", "M19.07 4.93a10 10 0 0 1 0 14.14", "M4.93 19.07a10 10 0 0 1 0-14.14"],
  fillArrow: ["M17 17 7 7", "M7 16V7h9"]
};

export function parseYoutubeVideoId(input) {
  if (typeof input !== "string") return "";
  let trimmed = input.trim();
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return "";
    }
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  const host = url.hostname.toLowerCase();
  let candidate = "";
  if (host === "youtu.be" || host === "www.youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] || "";
  } else if (
    host === "youtube.com" || host === "www.youtube.com" ||
    host === "m.youtube.com" || host === "music.youtube.com" ||
    host === "youtube-nocookie.com" || host === "www.youtube-nocookie.com"
  ) {
    if (url.pathname === "/watch") {
      candidate = url.searchParams.get("v") || "";
    } else {
      const match = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      candidate = match ? match[1] : "";
    }
  }
  return YT_VIDEO_ID_PATTERN.test(candidate) ? candidate : "";
}

export function createYoutubeTrackFromUrl(urlInput) {
  const videoId = parseYoutubeVideoId(urlInput);
  if (!videoId) return null;
  return {
    id: `youtube-${videoId}`,
    source: "youtube",
    externalId: videoId,
    videoId,
    audiusId: "",
    localId: "",
    title: "YouTube Track",
    artist: "YouTube",
    album: "",
    artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: 0,
    streamUrl: "",
    webUrl: `https://www.youtube.com/watch?v=${videoId}`,
    kind: "full",
    persisted: true,
    progressSec: 0,
    completed: false
  };
}

export function normalizeTrack(raw) {
  if (!raw || typeof raw !== "object") return null;
  const source = typeof raw.source === "string" ? raw.source.trim().toLowerCase() : "";
  if (!["youtube", "audius", "itunes", "local"].includes(source)) return null;

  let externalId = typeof raw.external_id === "string"
    ? raw.external_id.trim()
    : typeof raw.externalId === "string"
      ? raw.externalId.trim()
      : "";

  if (!externalId) {
    if (source === "youtube" && typeof raw.videoId === "string") externalId = raw.videoId.trim();
    else if (source === "audius" && typeof raw.audiusId === "string") externalId = raw.audiusId.trim();
    else if (source === "local" && typeof raw.localId === "string") externalId = raw.localId.trim();
    else if (typeof raw.track_id === "string" && raw.track_id.startsWith(`${source}-`)) {
      externalId = raw.track_id.slice(source.length + 1);
    } else if (typeof raw.id === "string" && raw.id.startsWith(`${source}-`)) {
      externalId = raw.id.slice(source.length + 1);
    }
  }

  if (source === "youtube" && !YT_VIDEO_ID_PATTERN.test(externalId)) {
    const parsedFromUrl = parseYoutubeVideoId(raw.external_url || raw.webUrl || "");
    if (!parsedFromUrl) return null;
    externalId = parsedFromUrl;
  }

  const id = typeof raw.track_id === "string" && raw.track_id.trim()
    ? raw.track_id.trim()
    : typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : externalId ? `${source}-${externalId}` : "";
  if (!id) return null;

  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "Untitled";
  const artist = typeof raw.artist === "string" ? raw.artist.trim() : "";
  const album = typeof raw.album === "string" ? raw.album.trim() : "";
  const artworkRaw = raw.artwork_url || raw.artworkUrl || raw.artwork || "";
  const artwork = source === "youtube"
    ? (safeHttpsUrl(artworkRaw) || `https://i.ytimg.com/vi/${externalId}/hqdefault.jpg`)
    : safeHttpsUrl(artworkRaw);

  const durationNum = Number(raw.duration_sec ?? raw.durationSec ?? raw.history_duration_sec ?? raw.duration ?? 0);
  const duration = Number.isFinite(durationNum) && durationNum > 0 ? durationNum : 0;

  let streamUrl = "";
  if (source === "audius") {
    streamUrl = safeHttpsUrl(raw.stream_url || raw.streamUrl || raw.audioUrl || "") ||
      (externalId ? `https://api.audius.co/v1/tracks/${encodeURIComponent(externalId)}/stream?app_name=AkilanMusicWorld` : "");
  } else if (source === "itunes") {
    streamUrl = safeHttpsUrl(raw.stream_url || raw.streamUrl || raw.previewUrl || raw.audioUrl || "");
    if (!streamUrl) return null;
  } else if (source === "local") {
    streamUrl = safeContentUri(raw.stream_url || raw.streamUrl || "");
  }

  const webUrl = source === "youtube"
    ? `https://www.youtube.com/watch?v=${externalId}`
    : safeHttpsUrl(raw.external_url || raw.externalUrl || raw.webUrl || "");

  const progressRaw = Number(raw.progress_sec ?? raw.progressSec ?? 0);
  const progressSec = Number.isFinite(progressRaw) && progressRaw > 0 ? progressRaw : 0;

  const viewCountRaw = Number(raw.view_count ?? raw.viewCount ?? 0);
  const viewCount = Number.isFinite(viewCountRaw) && viewCountRaw > 0 ? viewCountRaw : 0;
  const viewCountLabel = typeof raw.view_count_label === "string" && raw.view_count_label
    ? raw.view_count_label
    : (typeof raw.viewCountLabel === "string" && raw.viewCountLabel ? raw.viewCountLabel : formatViewCount(viewCount));
  const durationLabel = typeof raw.duration_label === "string" && raw.duration_label
    ? raw.duration_label
    : (typeof raw.durationLabel === "string" && raw.durationLabel ? raw.durationLabel : (duration > 0 ? formatTime(duration) : ""));
  const rankNum = Number.parseInt(String(raw.rank ?? 0), 10);
  const rank = Number.isInteger(rankNum) && rankNum > 0 ? rankNum : 0;

  return {
    id,
    source,
    externalId,
    videoId: source === "youtube" ? externalId : "",
    audiusId: source === "audius" ? externalId : "",
    localId: source === "local" ? externalId : "",
    title,
    artist: artist || (source === "local" ? "Local audio" : source === "youtube" ? "YouTube" : "Unknown artist"),
    album,
    artwork,
    duration,
    durationLabel,
    viewCount,
    viewCountLabel,
    rank,
    streamUrl,
    isNativeUri: Boolean(source === "local" && streamUrl.startsWith("content://")),
    webUrl,
    kind: source === "itunes" ? "preview" : "full",
    persisted: raw.persisted !== false,
    progressSec,
    completed: Boolean(raw.completed === 1 || raw.completed === true),
    historyId: Number.isInteger(raw.history_id) ? raw.history_id : (Number.isInteger(raw.id) ? raw.id : null),
    playedAt: typeof raw.played_at === "string" ? raw.played_at : "",
    playCount: Number.isFinite(Number(raw.play_count)) ? Number(raw.play_count) : 0
  };
}

export function formatViewCount(rawCount) {
  const num = Number(rawCount);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(num >= 10_000_000_000 ? 0 : 1).replace(/\.0$/, "")}B views`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M views`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(num >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K views`;
  return `${Math.floor(num)} views`;
}

export function toBackendTrack(track) {
  const norm = normalizeTrack(track);
  if (!norm) return null;
  return {
    id: norm.id,
    source: norm.source,
    external_id: norm.externalId,
    title: norm.title,
    artist: norm.artist,
    album: norm.album,
    artwork_url: norm.artwork,
    duration_sec: norm.duration,
    stream_url: norm.source === "youtube" || norm.source === "local" ? "" : norm.streamUrl,
    external_url: norm.webUrl
  };
}

export function parseLrc(value) {
  const lines = [];
  const timestampPattern = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const sourceLine of String(value || "").split(/\r?\n/)) {
    const timestamps = [];
    let match;
    while ((match = timestampPattern.exec(sourceLine)) !== null) {
      const fraction = match[3] || "0";
      const milliseconds = Number(fraction.padEnd(3, "0").slice(0, 3));
      timestamps.push(Number(match[1]) * 60 + Number(match[2]) + milliseconds / 1000);
    }
    const text = sourceLine.replace(timestampPattern, "").trim();
    if (text) timestamps.forEach((time) => lines.push({ time, text }));
    timestampPattern.lastIndex = 0;
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function debounce(fn, waitMs = 300) {
  let timer = 0;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), waitMs);
  };
}

export function setArtwork(container, artworkUrl) {
  container.replaceChildren();
  const safe = safeHttpsUrl(artworkUrl);
  if (!safe) {
    container.append(el("span", "art-fallback-note", "♫"));
    return;
  }
  const img = document.createElement("img");
  img.src = safe;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", () => {
    if (img.parentElement === container) {
      img.replaceWith(el("span", "art-fallback-note", "♫"));
    }
  }, { once: true });
  container.append(img);
}

export function sourceBadgeInfo(track) {
  if (track.source === "youtube") return { text: "YouTube", className: "badge-youtube", title: "Full song • plays while app is open or in Android Pop-up View" };
  if (track.source === "local" || track.source === "audius") return { text: "BG Full", className: "badge-full badge-bg-play", title: "Full song • supports background, lock screen, and floating pop-up" };
  return { text: "30s Preview", className: "badge-preview", title: "30-second preview" };
}

export function isBackgroundSafeTrack(track) {
  return Boolean(track && (track.source === "audius" || track.source === "local" || track.source === "itunes"));
}

let toastTimer = 0;
export function showToast(message, tone = "info", durationMs = 3400) {
  const host = document.querySelector("#toast-host");
  if (!host || !message) return;
  window.clearTimeout(toastTimer);
  const toast = el("div", `toast toast-${tone}`, message);
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  host.replaceChildren(toast);
  window.requestAnimationFrame(() => toast.classList.add("is-visible"));
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
    window.setTimeout(() => {
      if (toast.parentElement === host) toast.remove();
    }, 220);
  }, durationMs);
}

let activeConfirmResolve = null;
export function openConfirmModal({ title, message, confirmLabel = "Confirm", danger = true }) {
  const modal = document.querySelector("#confirm-modal");
  const titleEl = document.querySelector("#confirm-title");
  const msgEl = document.querySelector("#confirm-message");
  const okBtn = document.querySelector("#confirm-ok-btn");
  const cancelBtn = document.querySelector("#confirm-cancel-btn");
  if (!modal) return Promise.resolve(window.confirm(message));

  if (activeConfirmResolve) {
    activeConfirmResolve(false);
    activeConfirmResolve = null;
  }

  titleEl.textContent = title || "Are you sure?";
  msgEl.textContent = message || "";
  okBtn.textContent = confirmLabel;
  okBtn.classList.toggle("button-danger", danger);
  okBtn.classList.toggle("button-primary", !danger);

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modal.hidden = false;
  cancelBtn.focus();

  return new Promise((resolve) => {
    const finish = (value) => {
      modal.hidden = true;
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      activeConfirmResolve = null;
      if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
      resolve(value);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (event) => {
      if (event.target === modal) finish(false);
    };
    activeConfirmResolve = finish;
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
  });
}

export function closeConfirmModal() {
  if (activeConfirmResolve) {
    activeConfirmResolve(false);
    return true;
  }
  return false;
}

export function isInteractiveTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(
    'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable=""], [role="button"], [role="textbox"], [role="radio"], [role="checkbox"], [role="slider"]'
  ));
}

export function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(
    'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'
  ));
}
