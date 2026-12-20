import { state, emit, getReaction, isWatchLater, findFollowedArtist } from "../store.js";
import { api } from "../api-client.js";
import {
  el, svgIcon, ICONS, setArtwork, formatTime, showToast,
  openConfirmModal, createYoutubeTrackFromUrl
} from "../utils.js";
import {
  configurePlayer, playTrack, togglePlay, playNext, playPrevious,
  seekTo, setVolume, toggleMute, setPlaybackRate, setSleepTimer,
  toggleShuffle, cycleRepeat, moveQueueItem, removeFromQueue,
  clearUpcomingQueue, getLyricCardPayload
} from "../player.js";
import {
  toggleReaction, toggleWatchLater, toggleFollowArtist, openPlaylistPickerModal
} from "./cards.js";

let refs = {};

export function openNowPlaying(tab = state.nowPlayingTab || "player") {
  state.nowPlayingOpen = true;
  state.nowPlayingTab = tab;
  refs.modal.hidden = false;
  syncNowPlayingTab();
  renderLyricsPanel();
  renderQueuePanel();
  refs.closeBtn.focus();
}

export function closeNowPlaying() {
  if (!state.nowPlayingOpen) return false;
  state.nowPlayingOpen = false;
  refs.modal.hidden = true;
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
  refs.lyricsPane.hidden = tab !== "lyrics";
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

  // Now Playing
  refs.npTitle.textContent = t ? t.title : "Nothing playing yet";
  refs.npArtist.textContent = t ? t.artist : "Pick a track to start listening";
  setArtwork(refs.npArt, t ? t.artwork : "");
  refs.npArt.hidden = isYt;
  refs.ytWrap.hidden = !isYt;

  refs.npPlayBtn.disabled = !t;
  refs.npPrevBtn.disabled = !t;
  refs.npNextBtn.disabled = !t;
  refs.npLikeBtn.disabled = !t;
  refs.npDislikeBtn.disabled = !t;
  refs.npLaterBtn.disabled = !t;
  refs.npPlaylistBtn.disabled = !t;
  refs.npFollowBtn.disabled = !t || t.artist === "Local audio" || t.artist === "Unknown artist";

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
  refs.sleepSelect.value = String(state.sleepMinutes || 0);
  if (!state.sleepEndsAt) {
    refs.sleepCountdown.textContent = "";
    return;
  }
  const secs = Math.max(0, Math.ceil((state.sleepEndsAt - Date.now()) / 1000));
  refs.sleepCountdown.textContent = secs > 0 ? `${formatTime(secs)} left` : "";
}

function syncSettingsUI() {
  refs.speedSelect.value = String(state.playbackRate);
  refs.autoplayQueueToggle.checked = Boolean(state.settings.autoplay_enabled);
  refs.settingsAutoplayToggle.checked = Boolean(state.settings.autoplay_enabled);
  refs.settingsHistoryToggle.checked = Boolean(state.settings.history_paused);
  refs.settingsSpeedSelect.value = String(state.settings.default_speed || 1);
  refs.settingsYtStatus.textContent = state.youtubeConfigured
    ? "Server status: YouTube Data API v3 key is configured on the backend."
    : "Server status: YOUTUBE_API_KEY is not set in server .env — add it to enable YouTube search, or paste any YouTube link below.";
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

export function initNowPlayingAndSettings() {
  refs = {
    modal: document.querySelector("#now-playing-modal"),
    closeBtn: document.querySelector("#np-close-btn"),
    tabButtons: Array.from(document.querySelectorAll("[data-np-tab]")),
    playerPane: document.querySelector("#np-pane-player"),
    queuePane: document.querySelector("#np-pane-queue"),
    lyricsPane: document.querySelector("#np-pane-lyrics"),
    npArt: document.querySelector("#np-album-art"),
    ytWrap: document.querySelector("#youtube-player-wrap"),
    ytHost: document.querySelector("#youtube-iframe-host"),
    ytErrorPanel: document.querySelector("#youtube-error-panel"),
    ytErrorText: document.querySelector("#youtube-error-text"),
    ytOpenLink: document.querySelector("#youtube-open-link"),
    npTitle: document.querySelector("#np-title"),
    npArtist: document.querySelector("#np-artist"),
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
    speedSelect: document.querySelector("#np-speed-select"),
    sleepSelect: document.querySelector("#np-sleep-select"),
    sleepCountdown: document.querySelector("#np-sleep-countdown"),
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
    miniTimeline: document.querySelector("#mini-timeline"),
    miniCurTime: document.querySelector("#mini-current-time"),
    miniDurTime: document.querySelector("#mini-duration-time"),

    settingsModal: document.querySelector("#settings-modal"),
    settingsCloseBtn: document.querySelector("#settings-close-btn"),
    settingsYtStatus: document.querySelector("#settings-yt-status"),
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

  // Speed & Sleep timer
  refs.speedSelect.addEventListener("change", () => setPlaybackRate(Number(refs.speedSelect.value), true));
  refs.sleepSelect.addEventListener("change", () => setSleepTimer(Number(refs.sleepSelect.value)));

  // Action buttons
  refs.npLikeBtn.addEventListener("click", () => state.currentTrack && toggleReaction(state.currentTrack, "like"));
  refs.npDislikeBtn.addEventListener("click", () => state.currentTrack && toggleReaction(state.currentTrack, "dislike"));
  refs.npLaterBtn.addEventListener("click", () => state.currentTrack && toggleWatchLater(state.currentTrack));
  refs.npPlaylistBtn.addEventListener("click", () => state.currentTrack && openPlaylistPickerModal(state.currentTrack));
  refs.npFollowBtn.addEventListener("click", () => {
    if (state.currentTrack) toggleFollowArtist(state.currentTrack.artist, state.currentTrack.source, state.currentTrack.artwork);
  });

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
  renderQueuePanel();
}

export function handleNowPlayingTopic(topic) {
  if (!refs.modal) return;
  if (topic === "track") { syncTrackUI(); renderQueuePanel(); }
  else if (topic === "playback") syncPlaybackUI();
  else if (topic === "time") syncTimeUI();
  else if (topic === "volume") syncVolumeUI();
  else if (topic === "sleep") syncSleepUI();
  else if (topic === "settings" || topic === "bootstrap") { syncSettingsUI(); syncActionStates(); }
  else if (topic === "reactions" || topic === "watch-later" || topic === "artists") syncActionStates();
  else if (topic === "lyrics") renderLyricsPanel();
  else if (topic === "lyric-active") updateActiveLyricClass();
  else if (topic === "queue") { renderQueuePanel(); syncActionStates(); }
}
