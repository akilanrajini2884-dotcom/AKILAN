import { state, emit, getReaction, isWatchLater, findFollowedArtist } from "../store.js";
import { api } from "../api-client.js";
import {
  el, svgIcon, ICONS, setArtwork, formatTime, showToast,
  openConfirmModal, createYoutubeTrackFromUrl, sourceBadgeInfo
} from "../utils.js";
import {
  configurePlayer, playTrack, togglePlay, playNext, playPrevious,
  seekTo, seekBy, setVolume, toggleMute, setPlaybackRate, setTempSpeedActive,
  setSleepTimer, toggleShuffle, cycleRepeat, moveQueueItem, removeFromQueue,
  clearUpcomingQueue, getLyricCardPayload, syncWakeLock, releaseWakeLock,
  playBgSafeFromQueueOrFallback, startSongRadio, loadRelatedForCurrentTrack
} from "../player.js";
import { openPopupPip, syncPipUI } from "../pip-player.js";
import { isNativeAndroid } from "../api-config.js";
import { nativeCheckPermissions, nativeRequestPermissions } from "../nativeAudioBridge.js";
import {
  toggleReaction, toggleWatchLater, toggleFollowArtist, openPlaylistPickerModal
} from "./cards.js";

let refs = {};
let ytControlsHideTimer = 0;
let lastTapAt = 0;
let lastTapSide = "";
let seekRippleTimer = 0;
let holdSpeedTimer = 0;
let holdSpeedActive = false;

export function closeOptionSheet() {
  if (!refs.optionSheetModal || refs.optionSheetModal.hidden) return false;
  refs.optionSheetModal.hidden = true;
  if (refs.optionSheetDialog) refs.optionSheetDialog.style.transform = "";
  return true;
}

export function closeYtPipSheet() {
  if (!refs.ytPipSheetModal || refs.ytPipSheetModal.hidden) return false;
  refs.ytPipSheetModal.hidden = true;
  if (refs.ytPipGuide) refs.ytPipGuide.hidden = true;
  return true;
}

function openYtPipSheet() {
  if (!refs.ytPipSheetModal) return;
  if (refs.ytPipGuide) refs.ytPipGuide.hidden = true;
  refs.ytPipSheetModal.hidden = false;
  refs.ytPipAndroidBtn?.focus();
}

function openOptionSheet({ title, options, currentValue, onSelect }) {
  if (!refs.optionSheetModal || !refs.optionSheetList) return;
  refs.optionSheetTitle.textContent = title;
  refs.optionSheetList.replaceChildren();
  options.forEach((opt) => {
    const selected = String(opt.value) === String(currentValue);
    const btn = el("button", `option-sheet-item${selected ? " is-selected" : ""}`);
    btn.type = "button";
    const labelSpan = el("span", "option-sheet-label", opt.label);
    btn.append(labelSpan);
    if (selected) {
      btn.append(el("span", "option-sheet-check", "✓"));
    }
    btn.addEventListener("click", () => {
      closeOptionSheet();
      onSelect(opt.value);
    });
    refs.optionSheetList.append(btn);
  });
  refs.optionSheetModal.hidden = false;
  const first = refs.optionSheetList.querySelector("button.is-selected, button");
  if (first) first.focus();
}

function clearYtControlsHideTimer() {
  if (ytControlsHideTimer) {
    window.clearTimeout(ytControlsHideTimer);
    ytControlsHideTimer = 0;
  }
}

function isLandscapeCompact() {
  return Boolean(window.matchMedia && window.matchMedia("(orientation: landscape) and (max-height: 540px)").matches);
}

function scheduleYtControlsAutoHide() {
  clearYtControlsHideTimer();
  const isYt = Boolean(state.currentTrack && state.currentTrack.source === "youtube");
  if (!isYt || !state.isPlaying || !state.nowPlayingOpen || !isLandscapeCompact()) {
    refs.dialog?.classList.remove("yt-controls-hidden");
    return;
  }
  ytControlsHideTimer = window.setTimeout(() => {
    if (state.isPlaying && state.nowPlayingOpen && isLandscapeCompact()) {
      refs.dialog?.classList.add("yt-controls-hidden");
    }
  }, 3500);
}

async function toggleFullscreenRotate() {
  const dialog = refs.dialog;
  if (!dialog) return;
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (!fsEl) {
      if (typeof dialog.requestFullscreen === "function") {
        await dialog.requestFullscreen();
      } else if (typeof dialog.webkitRequestFullscreen === "function") {
        await dialog.webkitRequestFullscreen();
      } else {
        dialog.classList.toggle("is-landscape-fs");
      }
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        try { await screen.orientation.lock("landscape"); } catch { /* ignore NotSupportedError */ }
      }
    } else {
      if (typeof document.exitFullscreen === "function") {
        await document.exitFullscreen();
      } else if (typeof document.webkitExitFullscreen === "function") {
        await document.webkitExitFullscreen();
      }
      if (screen.orientation && typeof screen.orientation.unlock === "function") {
        try { screen.orientation.unlock(); } catch { /* ignore */ }
      }
    }
  } catch {
    dialog.classList.toggle("is-landscape-fs");
  }
  syncFullscreenUI();
}

function syncFullscreenUI() {
  const active = Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    refs.dialog?.classList.contains("is-landscape-fs")
  );
  if (refs.rotateBtn) {
    refs.rotateBtn.classList.toggle("is-active", active);
    refs.rotateBtn.setAttribute("aria-pressed", String(active));
    refs.rotateBtn.setAttribute("aria-label", active ? "Exit fullscreen" : "Toggle fullscreen / landscape");
    refs.rotateBtn.title = active ? "Exit fullscreen" : "Fullscreen / Rotate";
  }
}

export function openNowPlaying(tab = state.nowPlayingTab || "player") {
  state.nowPlayingOpen = true;
  state.nowPlayingTab = tab;
  refs.modal.hidden = false;
  refs.dialog?.classList.remove("yt-controls-hidden");
  syncNowPlayingTab();
  renderLyricsPanel();
  renderQueuePanel();
  syncWakeLock();
  scheduleYtControlsAutoHide();
  refs.closeBtn.focus();
}

export function closeNowPlaying() {
  if (!state.nowPlayingOpen) return false;
  clearYtControlsHideTimer();
  endHoldSpeed();
  state.nowPlayingOpen = false;
  refs.dialog.style.transform = "";
  refs.dialog.classList.remove("yt-controls-hidden", "is-landscape-fs");
  refs.modal.hidden = true;
  releaseWakeLock();
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    try {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      if (screen.orientation && typeof screen.orientation.unlock === "function") {
        screen.orientation.unlock();
      }
    } catch { /* ignore */ }
  }
  refs.miniExpandBtn.focus();
  return true;
}

export function openSettingsModal() {
  refs.settingsModal.hidden = false;
  syncSettingsUI();
  refs.settingsCloseBtn.focus();
}

export function closeSettingsModal() {
  if (refs.settingsModal.hidden) return false;
  refs.settingsModal.hidden = true;
  document.querySelector("#open-settings-btn")?.focus();
  return true;
}

function syncNowPlayingTab() {
  const tab = state.nowPlayingTab;
  refs.tabButtons.forEach((btn) => {
    const active = btn.dataset.npTab === tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  refs.playerPane.hidden = tab !== "player";
  refs.queuePane.hidden = tab !== "queue";
  if (refs.relatedPane) refs.relatedPane.hidden = tab !== "related";
  refs.lyricsPane.hidden = tab !== "lyrics";
  if (tab === "related" && state.currentTrack && (!state.relatedTracks.length || state.relatedForTrackId !== state.currentTrack.id)) {
    loadRelatedForCurrentTrack(false);
  }
  if (tab === "lyrics" && state.activeLyricIndex >= 0) {
    window.requestAnimationFrame(() => scrollActiveLyric());
  }
}

function scrollActiveLyric() {
  const active = refs.lyricsList.querySelector(".lyric-line.is-active");
  if (active && state.nowPlayingOpen && state.nowPlayingTab === "lyrics") {
    active.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function syncTrackUI() {
  const t = state.currentTrack;
  const isYt = Boolean(t && t.source === "youtube");

  // Mini player
  refs.miniTitle.textContent = t ? t.title : "Nothing playing yet";
  refs.miniArtist.textContent = t ? t.artist : "Pick a track to start listening";
  setArtwork(refs.miniArt, t ? t.artwork : "");
  refs.miniPlayBtn.disabled = !t;
  refs.miniPrevBtn.disabled = !t;
  refs.miniNextBtn.disabled = !t;
  if (refs.miniPipBtn) refs.miniPipBtn.disabled = !t;

  // Now Playing
  refs.npTitle.textContent = t ? t.title : "Nothing playing yet";
  refs.npArtist.textContent = t ? t.artist : "Pick a track to start listening";
  refs.npArtist.disabled = !t || !t.artist || t.artist === "Local audio" || t.artist === "Unknown artist" || t.artist === "YouTube";
  if (refs.npSourceBadge) {
    if (t) {
      const badge = sourceBadgeInfo(t);
      refs.npSourceBadge.textContent = badge.text;
      refs.npSourceBadge.title = badge.title || badge.text;
      refs.npSourceBadge.className = `track-badge np-source-badge ${badge.className}`;
      refs.npSourceBadge.hidden = false;
    } else {
      refs.npSourceBadge.hidden = true;
    }
  }
  setArtwork(refs.npArt, t ? t.artwork : "");
  if (refs.vinylDisc) refs.vinylDisc.hidden = isYt;
  refs.npArt.hidden = isYt;
  refs.ytWrap.hidden = !isYt;
  if (refs.ytFgNote) refs.ytFgNote.hidden = !isYt;
  if (refs.dialog) refs.dialog.classList.toggle("is-youtube", isYt);
  if (refs.ytControlsToggle) refs.ytControlsToggle.hidden = !isYt;
  if (!isYt) {
    clearYtControlsHideTimer();
    refs.dialog?.classList.remove("yt-controls-hidden");
  }
  syncWakeLock();

  refs.npPlayBtn.disabled = !t;
  refs.npPrevBtn.disabled = !t;
  refs.npNextBtn.disabled = !t;
  if (refs.npPipBtn) refs.npPipBtn.disabled = !t;
  refs.npLikeBtn.disabled = !t;
  refs.npDislikeBtn.disabled = !t;
  refs.npLaterBtn.disabled = !t;
  refs.npPlaylistBtn.disabled = !t;
  refs.npFollowBtn.disabled = !t || t.artist === "Local audio" || t.artist === "Unknown artist";
  if (refs.npRadioBtn) refs.npRadioBtn.disabled = !t || t.source === "local";
  if (refs.queueRadioBtn) refs.queueRadioBtn.disabled = !t || t.source === "local";
  if (refs.relatedRadioBtn) refs.relatedRadioBtn.disabled = !t || t.source === "local";

  syncActionStates();
}

function syncActionStates() {
  const t = state.currentTrack;
  const reaction = t ? getReaction(t.id) : "";
  refs.npLikeBtn.classList.toggle("is-active", reaction === "like");
  refs.npLikeBtn.setAttribute("aria-pressed", String(reaction === "like"));
  refs.npDislikeBtn.classList.toggle("is-active", reaction === "dislike");
  refs.npDislikeBtn.setAttribute("aria-pressed", String(reaction === "dislike"));

  const later = t ? isWatchLater(t.id) : false;
  refs.npLaterBtn.classList.toggle("is-active", later);
  refs.npLaterBtn.setAttribute("aria-pressed", String(later));

  const followed = t ? Boolean(findFollowedArtist(t.artist)) : false;
  refs.npFollowBtn.classList.toggle("is-active", followed);
  refs.npFollowBtn.textContent = followed ? "Following" : "Follow";

  refs.npShuffleBtn.classList.toggle("is-active", state.shuffle);
  refs.npShuffleBtn.setAttribute("aria-pressed", String(state.shuffle));

  refs.npRepeatBtn.classList.toggle("is-active", state.repeat !== "off");
  refs.npRepeatBtn.dataset.repeat = state.repeat;
  refs.npRepeatBtn.title = state.repeat === "off" ? "Repeat off" : state.repeat === "all" ? "Repeat all" : "Repeat one";
  refs.npRepeatBadge.textContent = state.repeat === "one" ? "1" : "";
}

function syncPlaybackUI() {
  const icon = state.isPlaying ? ICONS.pause : ICONS.play;
  const label = state.isPlaying ? "Pause" : "Play";
  refs.miniPlayBtn.replaceChildren(svgIcon(icon, 18));
  refs.miniPlayBtn.setAttribute("aria-label", label);
  refs.npPlayBtn.replaceChildren(svgIcon(icon, 30));
  refs.npPlayBtn.setAttribute("aria-label", label);
  refs.npStatus.textContent = state.playbackStatus || "";
  if (refs.dialog) refs.dialog.classList.toggle("is-playing", Boolean(state.isPlaying));
  syncWakeLock();
  scheduleYtControlsAutoHide();
}

function syncTimeUI() {
  const cur = state.currentTime || 0;
  const dur = state.duration || (state.currentTrack ? state.currentTrack.duration : 0) || 0;
  const pct = dur > 0 ? Math.min(1000, Math.max(0, (cur / dur) * 1000)) : 0;

  for (const slider of [refs.miniTimeline, refs.npTimeline]) {
    if (!slider.matches(":active")) slider.value = String(pct);
    slider.disabled = !state.currentTrack || dur <= 0 || state.ytHasError;
    slider.style.setProperty("--seek-progress", `${pct / 10}%`);
  }
  refs.npCurTime.textContent = formatTime(cur);
  refs.npDurTime.textContent = formatTime(dur);
  refs.miniCurTime.textContent = formatTime(cur);
  refs.miniDurTime.textContent = formatTime(dur);
}

function syncVolumeUI() {
  const isMuted = Boolean(state.muted || !Number.isFinite(state.volume) || state.volume <= 0);
  const effective = isMuted ? 0 : state.volume;
  const pct = Math.round(effective * 100);
  refs.volumeSlider.value = String(pct);
  refs.volumeSlider.style.setProperty("--seek-progress", `${pct}%`);
  if (refs.volumeReadout) refs.volumeReadout.textContent = String(pct);
  const icon = isMuted ? ICONS.mute : ICONS.volume;
  const label = isMuted ? "Unmute" : "Mute";
  refs.muteBtn.replaceChildren(svgIcon(icon, 20));
  refs.muteBtn.setAttribute("aria-label", label);
  refs.muteBtn.setAttribute("aria-pressed", String(isMuted));
  refs.muteBtn.title = label;
  refs.miniMuteBtn.replaceChildren(svgIcon(icon, 18));
  refs.miniMuteBtn.setAttribute("aria-label", label);
  refs.miniMuteBtn.setAttribute("aria-pressed", String(isMuted));
  refs.miniMuteBtn.title = label;
}

function syncSleepUI() {
  const mins = Number(state.sleepMinutes) || 0;
  if (refs.sleepLabel) refs.sleepLabel.textContent = mins > 0 ? `${mins}m` : "Off";
  if (!state.sleepEndsAt) {
    refs.sleepCountdown.textContent = "";
    return;
  }
  const secs = Math.max(0, Math.ceil((state.sleepEndsAt - Date.now()) / 1000));
  refs.sleepCountdown.textContent = secs > 0 ? `(${formatTime(secs)})` : "";
}

function syncSettingsUI() {
  if (refs.speedLabel) refs.speedLabel.textContent = `${state.playbackRate}x`;
  refs.autoplayQueueToggle.checked = Boolean(state.settings.autoplay_enabled);
  refs.settingsAutoplayToggle.checked = Boolean(state.settings.autoplay_enabled);
  refs.settingsHistoryToggle.checked = Boolean(state.settings.history_paused);
  refs.settingsSpeedSelect.value = String(state.settings.default_speed || 1);
  refs.settingsYtStatus.textContent = state.youtubeConfigured
    ? "Server status: YouTube Data API v3 key is configured on the backend."
    : "Server status: YOUTUBE_API_KEY is not set in server .env — add it to enable YouTube search, or paste any YouTube link below.";

  if (refs.settingsNativePermsSection) {
    const showNative = isNativeAndroid();
    refs.settingsNativePermsSection.hidden = !showNative;
    if (showNative && refs.settingsNativePermsStatus) {
      nativeCheckPermissions().then((perms) => {
        if (!perms) return;
        const notifText = perms.notifications ? "Notifications: Allowed" : "Notifications: Off";
        const overlayText = perms.overlay ? "Pop-up overlay: Allowed" : "Pop-up overlay: Off";
        refs.settingsNativePermsStatus.textContent = `${notifText} • ${overlayText}`;
      }).catch(() => {});
    }
  }
}

function renderLyricsPanel() {
  const shareBtn = refs.shareLyricCardBtn;
  const payload = getLyricCardPayload();
  shareBtn.disabled = !payload;
  shareBtn.title = payload ? "Create and share a 9:16 lyric card" : "Play a track with lyrics to share a lyric card";
  if (refs.quickLyricCardBtn) {
    refs.quickLyricCardBtn.disabled = !payload;
    refs.quickLyricCardBtn.title = shareBtn.title;
  }

  refs.lyricsList.replaceChildren();
  if (!state.currentTrack) {
    refs.lyricsList.append(el("p", "lyrics-placeholder", "Lyrics appear here when a song is playing."));
    return;
  }
  if (state.lyricsLoading) {
    refs.lyricsList.append(el("p", "lyrics-placeholder", "Loading lyrics…"));
    return;
  }
  if (state.currentTrack.source === "local") {
    refs.lyricsList.append(el("p", "lyrics-placeholder", "Lyrics aren’t fetched for offline local files."));
    return;
  }
  if (state.syncedLyricLines.length) {
    state.syncedLyricLines.forEach((line, idx) => {
      const p = el("p", `lyric-line${idx === state.activeLyricIndex ? " is-active" : ""}`, line.text);
      p.dataset.lyricIdx = String(idx);
      p.addEventListener("click", () => seekTo(line.time));
      refs.lyricsList.append(p);
    });
    if (state.activeLyricIndex >= 0) scrollActiveLyric();
    return;
  }
  const plainLines = String(state.lyrics.plainLyrics || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (plainLines.length) {
    plainLines.forEach((line) => refs.lyricsList.append(el("p", "lyric-line", line)));
    return;
  }
  refs.lyricsList.append(el("p", "lyrics-placeholder", "No lyrics found for this track."));
}

function updateActiveLyricClass() {
  const nodes = refs.lyricsList.querySelectorAll(".lyric-line[data-lyric-idx]");
  nodes.forEach((node) => {
    node.classList.toggle("is-active", Number(node.dataset.lyricIdx) === state.activeLyricIndex);
  });
  scrollActiveLyric();
}

function renderRelatedPanel() {
  if (!refs.relatedList) return;
  refs.relatedList.replaceChildren();
  const track = state.currentTrack;
  if (!track) {
    refs.relatedList.append(el("p", "lyrics-placeholder", "Play a song to discover similar tracks."));
    return;
  }
  if (track.source === "local") {
    refs.relatedList.append(el("p", "lyrics-placeholder", "Related suggestions are available for online tracks."));
    return;
  }
  if (state.relatedLoading && !state.relatedTracks.length) {
    refs.relatedList.append(el("p", "lyrics-placeholder", "Finding similar Tamil & vibe-matched songs…"));
    return;
  }
  if (!state.relatedTracks.length) {
    refs.relatedList.append(el("p", "lyrics-placeholder", "No related songs found right now."));
    return;
  }

  state.relatedTracks.forEach((rel) => {
    const row = el("div", "queue-row");
    const mainBtn = el("button", "queue-row-main");
    mainBtn.type = "button";
    const thumb = el("span", "queue-row-thumb");
    setArtwork(thumb, rel.artwork);
    const meta = el("span", "queue-row-meta");
    meta.append(el("span", "queue-row-title", rel.title));
    const parts = [sourceBadgeInfo(rel).text, rel.artist];
    if (rel.viewCountLabel) parts.push(rel.viewCountLabel);
    meta.append(el("span", "queue-row-artist", parts.join(" • ")));
    mainBtn.append(thumb, meta);
    mainBtn.addEventListener("click", () => playTrack(rel, [rel, ...state.relatedTracks.filter((x) => x.id !== rel.id)], { autoQueueRelated: true }));

    const radioBtn = el("button", "icon-button reorder-btn");
    radioBtn.type = "button";
    radioBtn.title = "Start Song Radio";
    radioBtn.setAttribute("aria-label", `Start radio for ${rel.title}`);
    radioBtn.append(svgIcon(ICONS.radio, 15));
    radioBtn.addEventListener("click", () => startSongRadio(rel));

    row.append(mainBtn, radioBtn);
    refs.relatedList.append(row);
  });
}

function renderQueuePanel() {
  refs.queueList.replaceChildren();
  refs.queueCount.textContent = `${state.queue.length} ${state.queue.length === 1 ? "track" : "tracks"}`;

  if (!state.queue.length) {
    refs.queueList.append(el("p", "lyrics-placeholder", "Your queue is empty. Play a song or add tracks to Up Next."));
    return;
  }

  let dragIdx = -1;
  state.queue.forEach((track, idx) => {
    const isCurrent = idx === state.queueIndex;
    const row = el("div", `queue-row${isCurrent ? " is-current" : ""}`);
    row.draggable = true;

    const mainBtn = el("button", "queue-row-main");
    mainBtn.type = "button";
    const thumb = el("span", "queue-row-thumb");
    setArtwork(thumb, track.artwork);
    const meta = el("span", "queue-row-meta");
    meta.append(el("span", "queue-row-title", track.title), el("span", "queue-row-artist", track.artist));
    mainBtn.append(thumb, meta);
    mainBtn.addEventListener("click", () => playTrack(track, state.queue));

    const controls = el("div", "queue-row-controls");
    const up = el("button", "icon-button reorder-btn");
    up.type = "button";
    up.disabled = idx === 0;
    up.setAttribute("aria-label", `Move ${track.title} up`);
    up.append(svgIcon(ICONS.chevronUp, 14));
    up.addEventListener("click", () => moveQueueItem(idx, idx - 1));

    const down = el("button", "icon-button reorder-btn");
    down.type = "button";
    down.disabled = idx === state.queue.length - 1;
    down.setAttribute("aria-label", `Move ${track.title} down`);
    down.append(svgIcon(ICONS.chevronDown, 14));
    down.addEventListener("click", () => moveQueueItem(idx, idx + 1));

    const remove = el("button", "icon-button reorder-btn");
    remove.type = "button";
    remove.disabled = isCurrent;
    remove.setAttribute("aria-label", `Remove ${track.title} from queue`);
    remove.append(svgIcon(ICONS.close, 14));
    remove.addEventListener("click", () => removeFromQueue(idx));

    controls.append(up, down, remove);
    row.append(mainBtn, controls);

    row.addEventListener("dragstart", () => { dragIdx = idx; row.classList.add("is-dragging"); });
    row.addEventListener("dragend", () => { row.classList.remove("is-dragging"); dragIdx = -1; });
    row.addEventListener("dragover", (ev) => ev.preventDefault());
    row.addEventListener("drop", (ev) => {
      ev.preventDefault();
      if (dragIdx >= 0 && dragIdx !== idx) moveQueueItem(dragIdx, idx);
    });

    refs.queueList.append(row);
  });
}

function showSeekRipple(side) {
  const node = side === "left" ? refs.seekRippleLeft : refs.seekRippleRight;
  if (!node) return;
  node.classList.remove("is-active");
  // Force reflow so rapid double-taps replay ripple smoothly
  void node.offsetWidth;
  node.classList.add("is-active");
  window.clearTimeout(seekRippleTimer);
  seekRippleTimer = window.setTimeout(() => {
    refs.seekRippleLeft?.classList.remove("is-active");
    refs.seekRippleRight?.classList.remove("is-active");
  }, 650);
}

function endHoldSpeed() {
  if (holdSpeedTimer) {
    window.clearTimeout(holdSpeedTimer);
    holdSpeedTimer = 0;
  }
  if (holdSpeedActive) {
    holdSpeedActive = false;
    setTempSpeedActive(false);
    refs.tempSpeedPill?.classList.remove("is-active");
  }
}

function wireGestures() {
  // 1. Double-tap to seek (-10s left / +10s right) + Press-and-hold (~400ms) for 2x speed
  const gestureZone = refs.mediaStage;
  if (gestureZone) {
    gestureZone.addEventListener("pointerdown", (ev) => {
      if (ev.button && ev.button !== 0) return;
      if (ev.target.closest("button, a, input, select")) return;
      if (!state.currentTrack) return;
      holdSpeedTimer = window.setTimeout(() => {
        holdSpeedTimer = 0;
        if (!state.currentTrack) return;
        holdSpeedActive = true;
        setTempSpeedActive(true);
        refs.tempSpeedPill?.classList.add("is-active");
      }, 400);
    });
    for (const evtName of ["pointerup", "pointercancel", "pointerleave"]) {
      gestureZone.addEventListener(evtName, () => {
        if (holdSpeedActive) {
          endHoldSpeed();
        } else if (holdSpeedTimer) {
          window.clearTimeout(holdSpeedTimer);
          holdSpeedTimer = 0;
        }
      });
    }
    gestureZone.addEventListener("click", (ev) => {
      if (ev.target.closest("button, a, input, select")) return;
      if (!state.currentTrack || holdSpeedActive) return;
      const rect = gestureZone.getBoundingClientRect();
      const side = ev.clientX - rect.left < rect.width / 2 ? "left" : "right";
      const now = Date.now();
      if (lastTapSide === side && now - lastTapAt < 340) {
        seekBy(side === "left" ? -10 : 10);
        showSeekRipple(side);
        lastTapAt = 0;
        lastTapSide = "";
      } else {
        lastTapAt = now;
        lastTapSide = side;
      }
    });
  }

  // 2. Also allow press-and-hold 2x speed on the coral panel area outside YouTube iframe/buttons
  if (refs.coralPanel) {
    refs.coralPanel.addEventListener("pointerdown", (ev) => {
      if (ev.button && ev.button !== 0) return;
      if (ev.target.closest("#np-media-stage, button, a, input, select")) return;
      if (!state.currentTrack) return;
      holdSpeedTimer = window.setTimeout(() => {
        holdSpeedTimer = 0;
        holdSpeedActive = true;
        setTempSpeedActive(true);
        refs.tempSpeedPill?.classList.add("is-active");
      }, 400);
    });
    for (const evtName of ["pointerup", "pointercancel", "pointerleave"]) {
      refs.coralPanel.addEventListener(evtName, endHoldSpeed);
    }
  }

  // 3. Swipe down on Now Playing header/drag-handle/coral panel to minimize
  const swipeMinimizeTargets = [refs.dragHandleWrap, refs.header, refs.coralPanel].filter(Boolean);
  for (const target of swipeMinimizeTargets) {
    let startX = 0;
    let startY = 0;
    let deltaY = 0;
    let tracking = false;
    let verticalLock = false;
    target.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1) return;
      if (ev.target.closest("button, a, input, select, iframe")) return;
      if (target === refs.coralPanel && target.scrollTop > 0) return;
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      deltaY = 0;
      tracking = true;
      verticalLock = false;
    }, { passive: true });
    target.addEventListener("touchmove", (ev) => {
      if (!tracking) return;
      const dx = ev.touches[0].clientX - startX;
      const dy = ev.touches[0].clientY - startY;
      if (Math.abs(dy) > 10 || Math.abs(dx) > 10) {
        if (holdSpeedTimer) {
          window.clearTimeout(holdSpeedTimer);
          holdSpeedTimer = 0;
        }
      }
      if (!verticalLock && dy > 12 && dy > Math.abs(dx) * 1.4) {
        verticalLock = true;
      }
      if (verticalLock && dy > 0) {
        deltaY = dy;
        refs.dialog.style.transition = "none";
        refs.dialog.style.transform = `translateY(${deltaY}px)`;
      }
    }, { passive: true });
    target.addEventListener("touchend", () => {
      if (!tracking) return;
      tracking = false;
      refs.dialog.style.transition = "";
      if (verticalLock && deltaY > 90) {
        closeNowPlaying();
      } else {
        refs.dialog.style.transform = "";
      }
      deltaY = 0;
      verticalLock = false;
    });
  }

  // 4. Mini-player horizontal swipe left/right to skip Next / Previous
  const miniBar = document.querySelector(".mini-player");
  if (miniBar) {
    let startX = 0;
    let startY = 0;
    let deltaX = 0;
    let horizontalLock = false;
    miniBar.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1 || !state.currentTrack) return;
      if (ev.target.closest("input[type='range']")) return;
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      deltaX = 0;
      horizontalLock = false;
    }, { passive: true });
    miniBar.addEventListener("touchmove", (ev) => {
      if (!startX) return;
      const dx = ev.touches[0].clientX - startX;
      const dy = ev.touches[0].clientY - startY;
      if (!horizontalLock && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        horizontalLock = true;
      }
      if (horizontalLock) {
        deltaX = dx;
        miniBar.style.transition = "none";
        miniBar.style.transform = `translateX(${Math.max(-96, Math.min(96, dx * 0.65))}px)`;
      }
    }, { passive: true });
    miniBar.addEventListener("touchend", () => {
      if (!startX) return;
      miniBar.style.transition = "";
      miniBar.style.transform = "";
      if (horizontalLock && Math.abs(deltaX) > 64) {
        if (deltaX < 0) playNext();
        else playPrevious();
      }
      startX = 0;
      deltaX = 0;
      horizontalLock = false;
    });
  }

  // 5. Swipe down on option sheet & playlist picker mobile sheets to dismiss
  for (const [dialogEl, closeFn] of [
    [refs.optionSheetDialog, closeOptionSheet],
    [document.querySelector("#playlist-picker-modal .picker-dialog"), () => {
      const m = document.querySelector("#playlist-picker-modal");
      if (m) m.hidden = true;
    }]
  ]) {
    if (!dialogEl) continue;
    let startY = 0;
    let deltaY = 0;
    dialogEl.addEventListener("touchstart", (ev) => {
      if (ev.target.closest("input, select, button, .option-sheet-list, .picker-list")) return;
      startY = ev.touches[0].clientY;
      deltaY = 0;
    }, { passive: true });
    dialogEl.addEventListener("touchmove", (ev) => {
      if (!startY) return;
      deltaY = Math.max(0, ev.touches[0].clientY - startY);
      if (deltaY > 8) dialogEl.style.transform = `translateY(${deltaY}px)`;
    }, { passive: true });
    dialogEl.addEventListener("touchend", () => {
      if (!startY) return;
      if (deltaY > 80) closeFn();
      dialogEl.style.transform = "";
      startY = 0;
      deltaY = 0;
    });
  }
}

export function initNowPlayingAndSettings() {
  refs = {
    modal: document.querySelector("#now-playing-modal"),
    dialog: document.querySelector("#now-playing-dialog"),
    dragHandleWrap: document.querySelector("#np-drag-handle-wrap"),
    header: document.querySelector("#np-header"),
    closeBtn: document.querySelector("#np-close-btn"),
    pipBtn: document.querySelector("#np-pip-btn"),
    npPipBtn: document.querySelector("#np-pip-btn"),
    rotateBtn: document.querySelector("#np-rotate-btn"),
    tabButtons: Array.from(document.querySelectorAll("[data-np-tab]")),
    playerPane: document.querySelector("#np-pane-player"),
    queuePane: document.querySelector("#np-pane-queue"),
    relatedPane: document.querySelector("#np-pane-related"),
    lyricsPane: document.querySelector("#np-pane-lyrics"),
    coralPanel: document.querySelector("#np-coral-panel"),
    mediaStage: document.querySelector("#np-media-stage"),
    vinylDisc: document.querySelector("#np-vinyl-disc"),
    npArt: document.querySelector("#np-album-art"),
    ytWrap: document.querySelector("#youtube-player-wrap"),
    ytHost: document.querySelector("#youtube-iframe-host"),
    ytErrorPanel: document.querySelector("#youtube-error-panel"),
    ytErrorText: document.querySelector("#youtube-error-text"),
    ytOpenLink: document.querySelector("#youtube-open-link"),
    ytFgNote: document.querySelector("#np-yt-fg-note"),
    ytControlsToggle: document.querySelector("#yt-controls-toggle"),
    seekRippleLeft: document.querySelector("#np-seek-ripple-left"),
    seekRippleRight: document.querySelector("#np-seek-ripple-right"),
    tempSpeedPill: document.querySelector("#np-temp-speed-pill"),
    npTitle: document.querySelector("#np-title"),
    npArtist: document.querySelector("#np-artist"),
    npSourceBadge: document.querySelector("#np-source-badge"),
    npStatus: document.querySelector("#np-status"),
    npTimeline: document.querySelector("#np-timeline"),
    npCurTime: document.querySelector("#np-current-time"),
    npDurTime: document.querySelector("#np-duration-time"),
    npShuffleBtn: document.querySelector("#np-shuffle-btn"),
    npPrevBtn: document.querySelector("#np-prev-btn"),
    npPlayBtn: document.querySelector("#np-play-btn"),
    npNextBtn: document.querySelector("#np-next-btn"),
    npRepeatBtn: document.querySelector("#np-repeat-btn"),
    npRepeatBadge: document.querySelector("#np-repeat-badge"),
    npLikeBtn: document.querySelector("#np-like-btn"),
    npDislikeBtn: document.querySelector("#np-dislike-btn"),
    npLaterBtn: document.querySelector("#np-later-btn"),
    npPlaylistBtn: document.querySelector("#np-playlist-btn"),
    npFollowBtn: document.querySelector("#np-follow-btn"),
    npRadioBtn: document.querySelector("#np-radio-btn"),
    queueRadioBtn: document.querySelector("#np-queue-radio-btn"),
    relatedRadioBtn: document.querySelector("#np-related-radio-btn"),
    relatedList: document.querySelector("#np-related-list"),
    speedBtn: document.querySelector("#np-speed-btn"),
    speedLabel: document.querySelector("#np-speed-label"),
    sleepBtn: document.querySelector("#np-sleep-btn"),
    sleepLabel: document.querySelector("#np-sleep-label"),
    sleepCountdown: document.querySelector("#np-sleep-countdown"),
    optionSheetModal: document.querySelector("#option-sheet-modal"),
    optionSheetDialog: document.querySelector("#option-sheet-dialog"),
    optionSheetTitle: document.querySelector("#option-sheet-title"),
    optionSheetList: document.querySelector("#option-sheet-list"),
    optionSheetCloseBtn: document.querySelector("#option-sheet-close-btn"),
    muteBtn: document.querySelector("#np-mute-btn"),
    volumeSlider: document.querySelector("#np-volume-slider"),
    volumeReadout: document.querySelector("#np-volume-readout"),
    openQueueFab: document.querySelector("#np-open-queue-btn"),
    quickLyricCardBtn: document.querySelector("#np-quick-lyric-card-btn"),
    queueCount: document.querySelector("#np-queue-count"),
    queueList: document.querySelector("#np-queue-list"),
    autoplayQueueToggle: document.querySelector("#np-autoplay-toggle"),
    clearQueueBtn: document.querySelector("#np-clear-queue-btn"),
    lyricsList: document.querySelector("#np-lyrics-list"),
    shareLyricCardBtn: document.querySelector("#share-lyric-card"),

    miniTrackBtn: document.querySelector("#mini-open-player"),
    miniExpandBtn: document.querySelector("#mini-expand-btn"),
    miniArt: document.querySelector("#mini-art"),
    miniTitle: document.querySelector("#mini-title"),
    miniArtist: document.querySelector("#mini-artist"),
    miniPrevBtn: document.querySelector("#mini-prev-btn"),
    miniPlayBtn: document.querySelector("#mini-play-btn"),
    miniNextBtn: document.querySelector("#mini-next-btn"),
    miniMuteBtn: document.querySelector("#mini-mute-btn"),
    miniPipBtn: document.querySelector("#mini-pip-btn"),
    ytPipSheetModal: document.querySelector("#yt-pip-sheet-modal"),
    ytPipCloseBtn: document.querySelector("#yt-pip-close-btn"),
    ytPipGuide: document.querySelector("#yt-pip-guide"),
    ytPipAndroidBtn: document.querySelector("#yt-pip-android-btn"),
    ytPipBgQueueBtn: document.querySelector("#yt-pip-bg-queue-btn"),
    miniTimeline: document.querySelector("#mini-timeline"),
    miniCurTime: document.querySelector("#mini-current-time"),
    miniDurTime: document.querySelector("#mini-duration-time"),

    settingsModal: document.querySelector("#settings-modal"),
    settingsCloseBtn: document.querySelector("#settings-close-btn"),
    settingsYtStatus: document.querySelector("#settings-yt-status"),
    settingsNativePermsSection: document.querySelector("#settings-native-perms-section"),
    settingsNativePermsStatus: document.querySelector("#settings-native-perms-status"),
    settingsNativePermsBtn: document.querySelector("#settings-native-perms-btn"),
    settingsHistoryToggle: document.querySelector("#settings-history-toggle"),
    settingsAutoplayToggle: document.querySelector("#settings-autoplay-toggle"),
    settingsSpeedSelect: document.querySelector("#settings-speed-select"),
    settingsLinkForm: document.querySelector("#settings-yt-link-form"),
    settingsLinkInput: document.querySelector("#settings-yt-link-input"),
    settingsLinkStatus: document.querySelector("#settings-yt-link-status"),
    settingsClearHistoryBtn: document.querySelector("#settings-clear-history-btn"),
    settingsClearSearchBtn: document.querySelector("#settings-clear-search-btn")
  };

  configurePlayer({
    openNowPlaying,
    getYoutubeHost: () => refs.ytHost,
    showYoutubeError: (videoId, message) => {
      refs.ytErrorText.textContent = message;
      refs.ytOpenLink.href = `https://www.youtube.com/watch?v=${videoId}`;
      refs.ytErrorPanel.hidden = false;
    },
    hideYoutubeError: () => {
      refs.ytErrorPanel.hidden = true;
    }
  });

  // Tab switcher
  refs.tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.nowPlayingTab = btn.dataset.npTab;
      syncNowPlayingTab();
    });
  });

  // Open / close
  refs.miniTrackBtn.addEventListener("click", () => openNowPlaying("player"));
  refs.miniExpandBtn.addEventListener("click", () => openNowPlaying("player"));
  refs.closeBtn.addEventListener("click", closeNowPlaying);
  refs.modal.addEventListener("click", (ev) => {
    if (ev.target === refs.modal) closeNowPlaying();
  });

  // Transport controls
  refs.miniPlayBtn.addEventListener("click", togglePlay);
  refs.npPlayBtn.addEventListener("click", togglePlay);
  refs.miniPrevBtn.addEventListener("click", playPrevious);
  refs.npPrevBtn.addEventListener("click", playPrevious);
  refs.miniNextBtn.addEventListener("click", playNext);
  refs.npNextBtn.addEventListener("click", playNext);
  refs.npShuffleBtn.addEventListener("click", toggleShuffle);
  refs.npRepeatBtn.addEventListener("click", cycleRepeat);
  refs.muteBtn.addEventListener("click", toggleMute);
  refs.miniMuteBtn.addEventListener("click", toggleMute);

  // Seek sliders
  for (const slider of [refs.miniTimeline, refs.npTimeline]) {
    slider.addEventListener("input", () => {
      const dur = state.duration || (state.currentTrack ? state.currentTrack.duration : 0);
      if (dur > 0) seekTo(dur * (Number(slider.value) / 1000));
    });
  }

  // Volume
  refs.volumeSlider.addEventListener("input", () => setVolume(Number(refs.volumeSlider.value) / 100));

  // Floating Pop-up (Picture-in-Picture) button (Now Playing + Mini-Player)
  const triggerPip = () => openPopupPip({ onYoutubeInfo: openYtPipSheet });
  refs.npPipBtn?.addEventListener("click", triggerPip);
  refs.miniPipBtn?.addEventListener("click", triggerPip);
  refs.ytPipCloseBtn?.addEventListener("click", closeYtPipSheet);
  refs.ytPipSheetModal?.addEventListener("click", (ev) => {
    if (ev.target === refs.ytPipSheetModal) closeYtPipSheet();
  });
  refs.ytPipAndroidBtn?.addEventListener("click", () => {
    if (refs.ytPipGuide) refs.ytPipGuide.hidden = false;
  });
  refs.ytPipBgQueueBtn?.addEventListener("click", async () => {
    closeYtPipSheet();
    await playBgSafeFromQueueOrFallback();
  });

  // Rotate / Fullscreen button + fullscreenchange listeners
  refs.rotateBtn?.addEventListener("click", toggleFullscreenRotate);
  document.addEventListener("fullscreenchange", syncFullscreenUI);
  document.addEventListener("webkitfullscreenchange", syncFullscreenUI);
  window.addEventListener("orientationchange", () => scheduleYtControlsAutoHide());
  refs.ytControlsToggle?.addEventListener("click", () => {
    const hidden = refs.dialog?.classList.toggle("yt-controls-hidden");
    if (!hidden) scheduleYtControlsAutoHide();
  });

  // Speed & Sleep timer bottom sheets
  refs.speedBtn?.addEventListener("click", () => {
    openOptionSheet({
      title: "PLAYBACK SPEED",
      currentValue: state.playbackRate,
      options: [
        { value: 0.75, label: "0.75x" },
        { value: 1, label: "1x (Normal)" },
        { value: 1.25, label: "1.25x" },
        { value: 1.5, label: "1.5x" },
        { value: 2, label: "2x" }
      ],
      onSelect: (val) => {
        setPlaybackRate(Number(val), true);
        showToast(`Speed set to ${val}x`, "info", 1600);
      }
    });
  });

  refs.sleepBtn?.addEventListener("click", () => {
    openOptionSheet({
      title: "SLEEP TIMER",
      currentValue: state.sleepMinutes || 0,
      options: [
        { value: 0, label: "Off" },
        { value: 15, label: "15 minutes" },
        { value: 30, label: "30 minutes" },
        { value: 60, label: "60 minutes" }
      ],
      onSelect: (val) => {
        const mins = Number(val);
        setSleepTimer(mins);
        showToast(mins > 0 ? `Sleep timer set for ${mins}m` : "Sleep timer off", "info", 1800);
      }
    });
  });

  refs.optionSheetCloseBtn?.addEventListener("click", closeOptionSheet);
  refs.optionSheetModal?.addEventListener("click", (ev) => {
    if (ev.target === refs.optionSheetModal) closeOptionSheet();
  });

  wireGestures();

  // Action buttons
  refs.npArtist.addEventListener("click", () => {
    const t = state.currentTrack;
    if (!t || !t.artist || t.artist === "Local audio" || t.artist === "Unknown artist" || t.artist === "YouTube") return;
    closeNowPlaying();
    document.dispatchEvent(new CustomEvent("amw:open-artist", { detail: { name: t.artist } }));
  });
  refs.npLikeBtn.addEventListener("click", () => state.currentTrack && toggleReaction(state.currentTrack, "like"));
  refs.npDislikeBtn.addEventListener("click", () => state.currentTrack && toggleReaction(state.currentTrack, "dislike"));
  refs.npLaterBtn.addEventListener("click", () => state.currentTrack && toggleWatchLater(state.currentTrack));
  refs.npPlaylistBtn.addEventListener("click", () => state.currentTrack && openPlaylistPickerModal(state.currentTrack));
  refs.npFollowBtn.addEventListener("click", () => {
    if (state.currentTrack) toggleFollowArtist(state.currentTrack.artist, state.currentTrack.source, state.currentTrack.artwork);
  });
  const triggerRadio = () => { if (state.currentTrack) startSongRadio(state.currentTrack); };
  refs.npRadioBtn?.addEventListener("click", triggerRadio);
  refs.queueRadioBtn?.addEventListener("click", triggerRadio);
  refs.relatedRadioBtn?.addEventListener("click", triggerRadio);

  // Queue toggles
  refs.autoplayQueueToggle.addEventListener("change", async () => {
    const enabled = refs.autoplayQueueToggle.checked;
    state.settings.autoplay_enabled = enabled;
    emit("settings");
    try { await api.updateSettings({ autoplay_enabled: enabled }); } catch { /* ignore */ }
  });
  refs.clearQueueBtn.addEventListener("click", clearUpcomingQueue);

  // Crimson Queue FAB switches directly to Up Next tab
  refs.openQueueFab?.addEventListener("click", () => {
    state.nowPlayingTab = "queue";
    syncNowPlayingTab();
  });

  // Share Lyric Card (keeps existing module 100% wired!)
  const openLyricCard = () => {
    const payload = getLyricCardPayload();
    if (!payload || !window.PulseLyricCard) return;
    window.PulseLyricCard.open(payload);
  };
  refs.shareLyricCardBtn.addEventListener("click", openLyricCard);
  refs.quickLyricCardBtn?.addEventListener("click", openLyricCard);

  // Settings modal wiring
  document.querySelector("#open-settings-btn")?.addEventListener("click", openSettingsModal);
  refs.settingsCloseBtn.addEventListener("click", closeSettingsModal);
  refs.settingsModal.addEventListener("click", (ev) => {
    if (ev.target === refs.settingsModal) closeSettingsModal();
  });

  refs.settingsHistoryToggle.addEventListener("change", async () => {
    const paused = refs.settingsHistoryToggle.checked;
    try {
      const updated = await api.updateSettings({ history_paused: paused });
      state.settings = { ...state.settings, ...updated };
      emit("settings");
      showToast(paused ? "History paused" : "History resumed", "info");
    } catch (err) {
      showToast(err.message || "Could not save setting.", "error");
    }
  });

  refs.settingsAutoplayToggle.addEventListener("change", async () => {
    const enabled = refs.settingsAutoplayToggle.checked;
    try {
      const updated = await api.updateSettings({ autoplay_enabled: enabled });
      state.settings = { ...state.settings, ...updated };
      emit("settings");
    } catch (err) {
      showToast(err.message || "Could not save setting.", "error");
    }
  });

  refs.settingsSpeedSelect.addEventListener("change", () => {
    setPlaybackRate(Number(refs.settingsSpeedSelect.value), true);
    showToast(`Default speed set to ${state.playbackRate}x`, "info", 1800);
  });

  refs.settingsNativePermsBtn?.addEventListener("click", async () => {
    try {
      const res = await nativeRequestPermissions();
      if (res) {
        const notifText = res.notifications ? "Notifications: Allowed" : "Notifications: Check settings";
        const overlayText = res.overlay ? "Pop-up overlay: Allowed" : "Pop-up overlay: Enable in Settings";
        if (refs.settingsNativePermsStatus) {
          refs.settingsNativePermsStatus.textContent = `${notifText} • ${overlayText}`;
        }
        showToast(res.notifications && res.overlay
          ? "Background playback & pop-up overlay enabled!"
          : "Follow Android prompts to enable Notifications and Display over other apps.", "info", 4200);
      }
    } catch {
      showToast("Open Android Settings → Apps → Akilan Music World to allow permissions.", "info", 4200);
    }
  });

  refs.settingsLinkForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const track = createYoutubeTrackFromUrl(refs.settingsLinkInput.value.trim());
    if (!track) {
      refs.settingsLinkStatus.textContent = "Paste a valid youtube.com/watch?v=... or youtu.be/... link.";
      return;
    }
    refs.settingsLinkStatus.textContent = "";
    refs.settingsLinkInput.value = "";
    refs.settingsModal.hidden = true;
    playTrack(track, [track], { openModal: true });
  });

  document.querySelector("#settings-export-btn")?.addEventListener("click", () => {
    try {
      const data = api.exportBackupJson();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "akilan-music-world-backup.json";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Backup JSON downloaded", "success", 2400);
    } catch {
      showToast("Could not export backup.", "error");
    }
  });

  refs.settingsClearHistoryBtn.addEventListener("click", async () => {
    const ok = await openConfirmModal({
      title: "Clear all listen history?",
      message: "This removes your listening timeline and resume progress.",
      confirmLabel: "Clear History",
      danger: true
    });
    if (!ok) return;
    try {
      await api.clearHistory();
      state.historyData = { items: [], groups: [], total: 0 };
      state.homeData = null;
      showToast("Listen history cleared", "info");
    } catch (err) {
      showToast(err.message || "Could not clear history.", "error");
    }
  });

  refs.settingsClearSearchBtn.addEventListener("click", async () => {
    const ok = await openConfirmModal({
      title: "Clear search history?",
      message: "This deletes all saved search suggestions from the server.",
      confirmLabel: "Clear Searches",
      danger: true
    });
    if (!ok) return;
    try {
      await api.clearSearchHistory();
      state.searchHistory = [];
      emit("search-history");
      showToast("Search history cleared", "info");
    } catch (err) {
      showToast(err.message || "Could not clear search history.", "error");
    }
  });

  syncTrackUI();
  syncPlaybackUI();
  syncTimeUI();
  syncVolumeUI();
  syncSleepUI();
  syncSettingsUI();
  renderLyricsPanel();
  renderRelatedPanel();
  renderQueuePanel();
}

export function handleNowPlayingTopic(topic) {
  if (!refs.modal) return;
  if (topic === "track") { syncTrackUI(); renderQueuePanel(); renderRelatedPanel(); syncPipUI(); }
  else if (topic === "playback") { syncPlaybackUI(); syncPipUI(); }
  else if (topic === "time") { syncTimeUI(); syncPipUI(); }
  else if (topic === "volume") syncVolumeUI();
  else if (topic === "sleep") syncSleepUI();
  else if (topic === "settings" || topic === "bootstrap") { syncSettingsUI(); syncActionStates(); }
  else if (topic === "reactions" || topic === "watch-later" || topic === "artists") syncActionStates();
  else if (topic === "lyrics") renderLyricsPanel();
  else if (topic === "related") renderRelatedPanel();
  else if (topic === "lyric-active") updateActiveLyricClass();
  else if (topic === "queue") { renderQueuePanel(); syncActionStates(); }
}
