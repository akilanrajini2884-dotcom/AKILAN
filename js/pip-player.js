import { state } from "./store.js";
import { formatTime, safeHttpsUrl, showToast } from "./utils.js";
import { togglePlay, playNext, playPrevious } from "./player.js";

const CANVAS_W = 480;
const CANVAS_H = 270;
const DRAW_INTERVAL_MS = 500; // ~2fps while PiP is active

let docPipWin = null;
let docPipRefs = null;
let canvasEl = null;
let videoEl = null;
let canvasStream = null;
let drawTimer = 0;
let loadedArtUrl = "";
let loadedArtImg = null;
let fallbackArtImg = null;

function isYoutubeTrack(track) {
  return Boolean(track && track.source === "youtube");
}

function getFallbackArt() {
  if (fallbackArtImg) return fallbackArtImg;
  const img = new Image();
  img.src = "./assets/icons/icon-512.png";
  fallbackArtImg = img;
  return img;
}

function ensureArtworkLoaded(rawUrl) {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) {
    loadedArtUrl = "";
    loadedArtImg = null;
    return;
  }
  if (safe === loadedArtUrl) return;
  loadedArtUrl = safe;
  loadedArtImg = null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.referrerPolicy = "no-referrer";
  img.onload = () => {
    if (loadedArtUrl === safe) {
      loadedArtImg = img;
      if (isCanvasPipOpen()) drawCanvasFrame();
    }
  };
  img.onerror = () => {
    if (loadedArtUrl === safe) {
      loadedArtImg = null;
    }
  };
  img.src = safe;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitTextSingleLine(ctx, text, maxWidth) {
  const raw = String(text || "");
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  let trimmed = raw;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function drawCanvasFrame() {
  if (!canvasEl) return;
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return;

  const track = state.currentTrack;
  const title = track ? track.title : "Akilan Music World";
  const artist = track ? track.artist : "Ready to play";
  const cur = Math.max(0, Number(state.currentTime) || 0);
  const dur = Math.max(0, Number(state.duration) || (track ? Number(track.duration) || 0 : 0));
  const pct = dur > 0 ? Math.min(1, cur / dur) : 0;

  ensureArtworkLoaded(track ? track.artwork : "");

  // Coral-Orange gradient upper card
  const grad = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H - 58);
  grad.addColorStop(0, "#F45D43");
  grad.addColorStop(1, "#C21842");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Crisp White lower strip housing progress bar + status
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, CANVAS_H - 58, CANVAS_W, 58);

  // Square rounded artwork (safe CORS fallback to icon-512.png)
  const artX = 24;
  const artY = 26;
  const artSize = 152;
  ctx.save();
  drawRoundedRect(ctx, artX, artY, artSize, artSize, 18);
  ctx.clip();
  const img = loadedArtImg && loadedArtImg.complete && loadedArtImg.naturalWidth > 0
    ? loadedArtImg
    : getFallbackArt();
  if (img && img.complete && img.naturalWidth > 0) {
    try {
      ctx.drawImage(img, artX, artY, artSize, artSize);
    } catch {
      ctx.fillStyle = "#DF4A30";
      ctx.fillRect(artX, artY, artSize, artSize);
    }
  } else {
    ctx.fillStyle = "#DF4A30";
    ctx.fillRect(artX, artY, artSize, artSize);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 56px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("♫", artX + artSize / 2, artY + artSize / 2);
  }
  ctx.restore();

  // Artwork border
  ctx.save();
  drawRoundedRect(ctx, artX, artY, artSize, artSize, 18);
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // Text column
  const textX = artX + artSize + 22;
  const maxTextW = CANVAS_W - textX - 24;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  ctx.fillText("AKILAN MUSIC WORLD", textX, 34);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 24px system-ui, -apple-system, sans-serif";
  ctx.fillText(fitTextSingleLine(ctx, title, maxTextW), textX, 62);

  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = "600 17px system-ui, -apple-system, sans-serif";
  ctx.fillText(fitTextSingleLine(ctx, artist, maxTextW), textX, 98);

  // Play / Pause pill badge
  const badgeText = state.isPlaying ? "▶  PLAYING" : "❚❚  PAUSED";
  ctx.save();
  drawRoundedRect(ctx, textX, 138, 122, 30, 15);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(badgeText, textX + 16, 153);
  ctx.restore();

  // Lower white strip: progress bar + time labels
  const barX = 24;
  const barY = CANVAS_H - 34;
  const barW = CANVAS_W - 48;
  const barH = 7;

  ctx.save();
  drawRoundedRect(ctx, barX, barY, barW, barH, 4);
  ctx.fillStyle = "rgba(61,35,60,0.22)";
  ctx.fill();
  if (pct > 0) {
    drawRoundedRect(ctx, barX, barY, Math.max(8, barW * pct), barH, 4);
    ctx.fillStyle = "#F45D43";
    ctx.fill();
  }
  ctx.restore();

  ctx.fillStyle = "#3D233C";
  ctx.font = "700 12px system-ui, -apple-system, sans-serif";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(formatTime(cur), barX, barY + 12);
  ctx.textAlign = "right";
  ctx.fillText(formatTime(dur), barX + barW, barY + 12);
}

function stopCanvasPipResources() {
  if (drawTimer) {
    window.clearInterval(drawTimer);
    drawTimer = 0;
  }
  if (canvasStream) {
    try {
      canvasStream.getTracks().forEach((t) => t.stop());
    } catch { /* ignore */ }
    canvasStream = null;
  }
  if (videoEl) {
    try { videoEl.pause(); } catch { /* ignore */ }
    videoEl.srcObject = null;
  }
}

function ensureHiddenMediaElements() {
  if (!canvasEl) {
    canvasEl = document.createElement("canvas");
    canvasEl.width = CANVAS_W;
    canvasEl.height = CANVAS_H;
  }
  if (!videoEl) {
    videoEl = document.createElement("video");
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.playsInline = true;
    videoEl.setAttribute("playsinline", "");
    videoEl.setAttribute("muted", "");
    videoEl.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;left:0;";
    videoEl.addEventListener("leavepictureinpicture", () => {
      stopCanvasPipResources();
    });
    document.body.append(videoEl);
  }
}

function isCanvasPipOpen() {
  return Boolean(videoEl && document.pictureInPictureElement === videoEl);
}

export function isPipOpen() {
  return Boolean((docPipWin && !docPipWin.closed) || isCanvasPipOpen());
}

function syncDocPipUI() {
  if (!docPipWin || docPipWin.closed || !docPipRefs) return;
  const track = state.currentTrack;
  const cur = Math.max(0, Number(state.currentTime) || 0);
  const dur = Math.max(0, Number(state.duration) || (track ? Number(track.duration) || 0 : 0));
  const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

  docPipRefs.title.textContent = track ? track.title : "Nothing playing";
  docPipRefs.artist.textContent = track ? track.artist : "Akilan Music World";
  const nextArt = safeHttpsUrl(track ? track.artwork : "") || "./assets/icons/icon-512.png";
  if (docPipRefs.art.getAttribute("src") !== nextArt) {
    docPipRefs.art.src = nextArt;
  }
  docPipRefs.playBtn.textContent = state.isPlaying ? "❚❚" : "▶";
  docPipRefs.playBtn.setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
  docPipRefs.fill.style.width = `${pct}%`;
  docPipRefs.timeCur.textContent = formatTime(cur);
  docPipRefs.timeDur.textContent = formatTime(dur);
}

export function syncPipUI() {
  if (docPipWin && !docPipWin.closed) {
    syncDocPipUI();
  } else if (isCanvasPipOpen()) {
    drawCanvasFrame();
  }
}

async function openDocumentPip() {
  const pipWin = await window.documentPictureInPicture.requestWindow({ width: 356, height: 152 });
  docPipWin = pipWin;
  const doc = pipWin.document;
  doc.title = "Akilan Music World";

  const style = doc.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; margin: 0; font-family: system-ui, -apple-system, sans-serif; }
    body { height: 100vh; display: flex; flex-direction: column; background: #FFFFFF; color: #1E1B24; overflow: hidden; }
    .top { flex: 1; display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: linear-gradient(135deg, #F45D43, #C21842); color: #FFFFFF; }
    .art { width: 58px; height: 58px; border-radius: 12px; object-fit: cover; flex: 0 0 auto; background: #DF4A30; border: 2px solid rgba(255,255,255,0.35); }
    .meta { flex: 1; min-width: 0; }
    .title { font-size: 14px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .artist { font-size: 12px; opacity: 0.9; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .controls { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
    .btn { width: 36px; height: 36px; border: 0; border-radius: 50%; background: rgba(255,255,255,0.2); color: #FFFFFF; font-size: 14px; font-weight: 800; cursor: pointer; display: grid; place-items: center; }
    .btn:hover { background: rgba(255,255,255,0.32); }
    .btn-play { width: 42px; height: 42px; background: #FFFFFF; color: #F45D43; font-size: 15px; }
    .bottom { padding: 8px 14px 10px; background: #FFFFFF; }
    .bar { height: 5px; border-radius: 99px; background: rgba(61,35,60,0.2); overflow: hidden; }
    .fill { height: 100%; width: 0%; background: #F45D43; border-radius: 99px; }
    .times { display: flex; justify-content: space-between; margin-top: 4px; font-size: 11px; font-weight: 700; color: #3D233C; font-variant-numeric: tabular-nums; }
  `;
  doc.head.append(style);

  const top = doc.createElement("div");
  top.className = "top";
  const art = doc.createElement("img");
  art.className = "art";
  art.alt = "";
  art.referrerPolicy = "no-referrer";
  art.addEventListener("error", () => { art.src = "./assets/icons/icon-512.png"; }, { once: true });

  const meta = doc.createElement("div");
  meta.className = "meta";
  const title = doc.createElement("div");
  title.className = "title";
  const artist = doc.createElement("div");
  artist.className = "artist";
  meta.append(title, artist);

  const controls = doc.createElement("div");
  controls.className = "controls";
  const prevBtn = doc.createElement("button");
  prevBtn.className = "btn";
  prevBtn.type = "button";
  prevBtn.textContent = "⏮";
  prevBtn.setAttribute("aria-label", "Previous track");
  prevBtn.addEventListener("click", () => playPrevious());

  const playBtn = doc.createElement("button");
  playBtn.className = "btn btn-play";
  playBtn.type = "button";
  playBtn.addEventListener("click", () => togglePlay());

  const nextBtn = doc.createElement("button");
  nextBtn.className = "btn";
  nextBtn.type = "button";
  nextBtn.textContent = "⏭";
  nextBtn.setAttribute("aria-label", "Next track");
  nextBtn.addEventListener("click", () => playNext());

  controls.append(prevBtn, playBtn, nextBtn);
  top.append(art, meta, controls);

  const bottom = doc.createElement("div");
  bottom.className = "bottom";
  const bar = doc.createElement("div");
  bar.className = "bar";
  const fill = doc.createElement("div");
  fill.className = "fill";
  bar.append(fill);
  const times = doc.createElement("div");
  times.className = "times";
  const timeCur = doc.createElement("span");
  const timeDur = doc.createElement("span");
  times.append(timeCur, timeDur);
  bottom.append(bar, times);

  doc.body.append(top, bottom);
  docPipRefs = { art, title, artist, playBtn, fill, timeCur, timeDur };
  syncDocPipUI();

  pipWin.addEventListener("pagehide", () => {
    docPipWin = null;
    docPipRefs = null;
  });
}

async function openCanvasVideoPip() {
  ensureHiddenMediaElements();
  if (typeof canvasEl.captureStream !== "function" || typeof videoEl.requestPictureInPicture !== "function") {
    throw new Error("Picture-in-Picture is not supported on this browser.");
  }

  stopCanvasPipResources();
  drawCanvasFrame();

  canvasStream = canvasEl.captureStream(5);
  videoEl.srcObject = canvasStream;
  await videoEl.play();
  await videoEl.requestPictureInPicture();

  drawTimer = window.setInterval(() => {
    if (!isCanvasPipOpen()) {
      stopCanvasPipResources();
      return;
    }
    drawCanvasFrame();
  }, DRAW_INTERVAL_MS);
}

export async function closePopupPip() {
  if (docPipWin && !docPipWin.closed) {
    try { docPipWin.close(); } catch { /* ignore */ }
    docPipWin = null;
    docPipRefs = null;
  }
  if (isCanvasPipOpen()) {
    try { await document.exitPictureInPicture(); } catch { /* ignore */ }
  }
  stopCanvasPipResources();
}

export async function openPopupPip({ onYoutubeInfo } = {}) {
  const track = state.currentTrack;
  if (!track) {
    showToast("Play a song first to open the Pop-up player.", "info", 2400);
    return false;
  }
  if (isYoutubeTrack(track)) {
    if (typeof onYoutubeInfo === "function") onYoutubeInfo();
    return false;
  }
  if (isPipOpen()) {
    await closePopupPip();
    return false;
  }

  // Prefer Document PiP (interactive Coral/White mini-player on Chromium desktop)
  if (typeof window !== "undefined" && "documentPictureInPicture" in window &&
      typeof window.documentPictureInPicture.requestWindow === "function") {
    try {
      await openDocumentPip();
      showToast("Floating Pop-up player opened", "success", 1800);
      return true;
    } catch {
      // Fall through to Canvas-to-Video PiP fallback
    }
  }

  // Fallback: Canvas-to-Video PiP (Android Chrome / browsers without Document PiP)
  try {
    await openCanvasVideoPip();
    showToast("Floating Pop-up player opened", "success", 1800);
    return true;
  } catch {
    showToast("Pop-up PiP isn’t supported here — try Recent Apps → app icon → Open in pop-up view.", "info", 4800);
    return false;
  }
}
