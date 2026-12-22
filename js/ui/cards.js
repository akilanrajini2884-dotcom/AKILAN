import { state, emit, getReaction, isWatchLater, findFollowedArtist } from "../store.js";
import { api } from "../api-client.js";
import {
  el, svgIcon, ICONS, setArtwork, sourceBadgeInfo,
  formatTime, showToast, normalizeTrack, safeHttpsUrl
} from "../utils.js";
import { playTrack, playNextInQueue, addToQueue, startSongRadio } from "../player.js";

// --- Optimistic user actions ---
export async function toggleReaction(rawTrack, desired) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  const prev = getReaction(track.id);
  const next = prev === desired ? "" : desired;
  const prevLiked = state.likedTracks.slice();

  // Optimistic update
  if (next) state.reactions.set(track.id, next);
  else state.reactions.delete(track.id);

  if (next === "like") {
    state.likedTracks = [track, ...state.likedTracks.filter((t) => t.id !== track.id)];
  } else {
    state.likedTracks = state.likedTracks.filter((t) => t.id !== track.id);
  }
  emit("reactions");

  try {
    if (next) await api.setReaction(track, next);
    else await api.deleteReaction(track.id);
    if (next === "like") showToast("Added to Likes", "success", 1800);
    else if (next === "dislike") showToast("We’ll show less like this", "info", 2000);
    else showToast("Reaction removed", "info", 1500);
  } catch (err) {
    // Rollback on failure
    if (prev) state.reactions.set(track.id, prev);
    else state.reactions.delete(track.id);
    state.likedTracks = prevLiked;
    emit("reactions");
    showToast(err.message || "Could not update reaction.", "error");
  }
}

export async function toggleWatchLater(rawTrack) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  const existed = isWatchLater(track.id);
  const prevList = state.watchLater.slice();

  if (existed) {
    state.watchLater = state.watchLater.filter((t) => t.id !== track.id);
  } else {
    state.watchLater = [track, ...state.watchLater];
  }
  emit("watch-later");

  try {
    if (existed) {
      await api.removeWatchLater(track.id);
      showToast("Removed from Listen Later", "info", 1800);
    } else {
      await api.addWatchLater(track);
      showToast("Saved to Listen Later", "success", 1800);
    }
  } catch (err) {
    state.watchLater = prevList;
    emit("watch-later");
    showToast(err.message || "Could not update Listen Later.", "error");
  }
}

export async function toggleFollowArtist(artistName, source = "general", artworkUrl = "") {
  const name = String(artistName || "").trim();
  if (!name || name === "Unknown artist" || name === "Local audio") return;
  const existing = findFollowedArtist(name);
  const prev = state.followedArtists.slice();

  if (existing) {
    state.followedArtists = state.followedArtists.filter((a) => a.id !== existing.id);
    emit("artists");
    try {
      await api.unfollowArtist(existing.id);
      showToast(`Unfollowed ${name}`, "info", 1800);
    } catch (err) {
      state.followedArtists = prev;
      emit("artists");
      showToast(err.message || "Could not unfollow artist.", "error");
    }
  } else {
    const temp = { id: `temp-${Date.now()}`, artist_name: name, source, artwork_url: artworkUrl };
    state.followedArtists = [temp, ...state.followedArtists];
    emit("artists");
    try {
      const saved = await api.followArtist({ artistName: name, source, artworkUrl });
      state.followedArtists = [saved, ...state.followedArtists.filter((a) => a.id !== temp.id)];
      emit("artists");
      showToast(`Following ${name}`, "success", 1800);
    } catch (err) {
      state.followedArtists = prev;
      emit("artists");
      showToast(err.message || "Could not follow artist.", "error");
    }
  }
}

// --- Add to Playlist Modal ---
let playlistModalTrack = null;

export function closePlaylistPickerModal() {
  const modal = document.querySelector("#playlist-picker-modal");
  if (!modal || modal.hidden) return false;
  modal.hidden = true;
  playlistModalTrack = null;
  return true;
}

export function openPlaylistPickerModal(rawTrack) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  playlistModalTrack = track;
  const modal = document.querySelector("#playlist-picker-modal");
  const list = document.querySelector("#playlist-picker-list");
  const trackLabel = document.querySelector("#playlist-picker-track");
  if (!modal || !list) return;

  trackLabel.textContent = `${track.title} • ${track.artist}`;
  renderPlaylistPickerItems(list, track);
  modal.hidden = false;
  const firstBtn = modal.querySelector("button, input");
  if (firstBtn) firstBtn.focus();
}

function renderPlaylistPickerItems(list, track) {
  list.replaceChildren();
  if (!state.playlists.length) {
    list.append(el("p", "picker-empty", "No playlists yet — create one below."));
    return;
  }
  for (const pl of state.playlists) {
    const hasTrack = (pl.items || []).some((item) => item.id === track.id);
    const btn = el("button", `picker-playlist-row${hasTrack ? " is-added" : ""}`);
    btn.type = "button";
    const info = el("span", "picker-playlist-info");
    info.append(
      el("span", "picker-playlist-name", pl.name),
      el("span", "picker-playlist-count", `${(pl.items || []).length} tracks`)
    );
    btn.append(info, el("span", "picker-playlist-state", hasTrack ? "Added ✓" : "+ Add"));
    btn.addEventListener("click", async () => {
      if (hasTrack) {
        showToast(`Already in ${pl.name}`, "info");
        return;
      }
      try {
        const updated = await api.addPlaylistItem(pl.id, track);
        const normPl = { ...updated, items: (updated.items || []).map(normalizeTrack).filter(Boolean) };
        state.playlists = state.playlists.map((item) => item.id === pl.id ? normPl : item);
        emit("playlists");
        showToast(`Added to ${pl.name}`, "success");
        renderPlaylistPickerItems(list, track);
      } catch (err) {
        showToast(err.message || "Could not add to playlist.", "error");
      }
    });
    list.append(btn);
  }
}

export function initPlaylistPickerModal() {
  const modal = document.querySelector("#playlist-picker-modal");
  if (!modal) return;
  modal.querySelector("[data-close-playlist-picker]").addEventListener("click", closePlaylistPickerModal);
  modal.addEventListener("click", (ev) => {
    if (ev.target === modal) closePlaylistPickerModal();
  });
  modal.querySelector("#picker-create-playlist-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = modal.querySelector("#picker-new-playlist-name");
    const name = input.value.trim();
    if (!name) return;
    try {
      const created = await api.createPlaylist(name, "");
      let fullPl = created;
      if (playlistModalTrack) {
        fullPl = await api.addPlaylistItem(created.id, playlistModalTrack);
      }
      const normPl = { ...fullPl, items: (fullPl.items || []).map(normalizeTrack).filter(Boolean) };
      state.playlists = [normPl, ...state.playlists];
      input.value = "";
      emit("playlists");
      showToast(playlistModalTrack ? `Created "${name}" & added track` : `Created "${name}"`, "success");
      if (playlistModalTrack) renderPlaylistPickerItems(modal.querySelector("#playlist-picker-list"), playlistModalTrack);
    } catch (err) {
      showToast(err.message || "Could not create playlist.", "error");
    }
  });
}

// --- Floating Context Menu / Mobile Bottom Action Sheet (3-dot menu) ---
let activeMenu = null;
let activeMenuBackdrop = null;

export function closeContextMenu() {
  let closed = false;
  if (activeMenu) {
    activeMenu.remove();
    activeMenu = null;
    closed = true;
  }
  if (activeMenuBackdrop) {
    activeMenuBackdrop.remove();
    activeMenuBackdrop = null;
    closed = true;
  }
  return closed;
}

export function openContextMenu(anchorEl, rawTrack, extra = {}) {
  const track = normalizeTrack(rawTrack);
  if (!track) return;
  closeContextMenu();

  const isMobileSheet = window.matchMedia && window.matchMedia("(max-width: 860px)").matches;
  const menu = el("div", `context-menu${isMobileSheet ? " is-bottom-sheet" : ""}`);
  menu.setAttribute("role", "menu");

  if (isMobileSheet) {
    const backdrop = el("div", "context-sheet-backdrop");
    backdrop.addEventListener("click", () => closeContextMenu());
    document.body.append(backdrop);
    activeMenuBackdrop = backdrop;

    const handle = el("div", "sheet-drag-handle");
    handle.setAttribute("aria-hidden", "true");
    handle.append(el("span"));
    menu.append(handle);

    const head = el("div", "context-sheet-head");
    const thumb = el("span", "context-sheet-thumb");
    setArtwork(thumb, track.artwork);
    const meta = el("div", "context-sheet-meta");
    meta.append(
      el("span", "context-sheet-title", track.title),
      el("span", "context-sheet-artist", track.artist)
    );
    head.append(thumb, meta);
    menu.append(head);

    // Swipe down on sheet handle/header to close
    let startY = 0;
    let deltaY = 0;
    menu.addEventListener("touchstart", (ev) => {
      if (menu.scrollTop > 0) { startY = 0; return; }
      startY = ev.touches[0].clientY;
      deltaY = 0;
    }, { passive: true });
    menu.addEventListener("touchmove", (ev) => {
      if (!startY) return;
      deltaY = Math.max(0, ev.touches[0].clientY - startY);
      if (deltaY > 6) menu.style.transform = `translateY(${deltaY}px)`;
    }, { passive: true });
    menu.addEventListener("touchend", () => {
      if (!startY) return;
      if (deltaY > 85) closeContextMenu();
      else menu.style.transform = "";
      startY = 0;
      deltaY = 0;
    });
  }

  const addItem = (label, iconPaths, onClick, danger = false) => {
    const btn = el("button", `context-menu-item${danger ? " is-danger" : ""}`);
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.append(svgIcon(iconPaths, 18), el("span", "", label));
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeContextMenu();
      onClick();
    });
    menu.append(btn);
  };

  addItem("Start Song Radio", ICONS.radio, () => startSongRadio(track));
  addItem("Play Next", ICONS.play, () => playNextInQueue(track));
  addItem("Add to Queue", ICONS.queue, () => addToQueue(track));

  const reaction = getReaction(track.id);
  addItem(reaction === "like" ? "Remove Like" : "Like", ICONS.like, () => toggleReaction(track, "like"));
  addItem(reaction === "dislike" ? "Remove Dislike" : "Dislike", ICONS.dislike, () => toggleReaction(track, "dislike"));

  const savedLater = isWatchLater(track.id);
  addItem(savedLater ? "Remove from Listen Later" : "Save to Listen Later", ICONS.clock, () => toggleWatchLater(track));
  addItem("Add to Playlist…", ICONS.playlist, () => openPlaylistPickerModal(track));

  if (track.artist && track.artist !== "Local audio" && track.artist !== "Unknown artist") {
    const followed = findFollowedArtist(track.artist);
    addItem(followed ? `Unfollow ${track.artist}` : `Follow ${track.artist}`, ICONS.artists, () =>
      toggleFollowArtist(track.artist, track.source, track.artwork)
    );
  }

  if (typeof extra.onRemoveFromHistory === "function") {
    addItem("Remove from History", ICONS.trash, extra.onRemoveFromHistory, true);
  }

  if (typeof extra.onRemoveFromPlaylist === "function") {
    addItem("Remove from Playlist", ICONS.trash, extra.onRemoveFromPlaylist, true);
  }

  const external = safeHttpsUrl(track.webUrl);
  if (external) {
    const a = el("a", "context-menu-item");
    a.href = external;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.setAttribute("role", "menuitem");
    a.append(svgIcon(ICONS.share, 18), el("span", "", track.source === "youtube" ? "Open on YouTube" : "Open Source"));
    a.addEventListener("click", () => closeContextMenu());
    menu.append(a);
  }

  document.body.append(menu);
  activeMenu = menu;

  if (isMobileSheet) {
    window.requestAnimationFrame(() => {
      menu.classList.add("is-open");
      if (activeMenuBackdrop) activeMenuBackdrop.classList.add("is-open");
    });
    return;
  }

  // Viewport-safe desktop positioning
  const rect = anchorEl.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const pad = 8;
  let left = rect.right - menuRect.width;
  if (left < pad) left = rect.left;
  if (left + menuRect.width > window.innerWidth - pad) {
    left = window.innerWidth - menuRect.width - pad;
  }
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - pad) {
    top = Math.max(pad, rect.top - menuRect.height - 6);
  }
  menu.style.left = `${Math.max(pad, left)}px`;
  menu.style.top = `${Math.max(pad, top)}px`;
}

document.addEventListener("click", (ev) => {
  if (activeMenu && !activeMenu.contains(ev.target) && !ev.target.closest("[data-context-trigger]")) {
    closeContextMenu();
  }
});

// --- Track Card / Row / Skeleton Builders ---
export function createSkeletonShelf(count = 4) {
  const shelf = el("div", "card-shelf");
  for (let i = 0; i < count; i += 1) {
    const card = el("div", "media-card skeleton-card");
    card.append(
      el("div", "skeleton-block skeleton-thumb"),
      el("div", "skeleton-block skeleton-line"),
      el("div", "skeleton-block skeleton-line short")
    );
    shelf.append(card);
  }
  return shelf;
}

export function createTrackCard(rawTrack, queueList = null, { showProgress = false, resume = false, autoQueueRelated = false, rank = 0 } = {}) {
  const track = normalizeTrack(rawTrack);
  if (!track) return null;
  const card = el("article", `media-card${rank > 0 ? " is-ranked" : ""}`);
  card.dataset.trackId = track.id;
  if (state.currentTrack && state.currentTrack.id === track.id) card.classList.add("is-playing");

  const coverBtn = el("button", "media-card-cover");
  coverBtn.type = "button";
  coverBtn.setAttribute("aria-label", `Play ${track.title} by ${track.artist}`);
  setArtwork(coverBtn, track.artwork);

  const playFab = el("span", "media-play-fab");
  playFab.append(svgIcon(ICONS.play, 16));
  coverBtn.append(playFab);

  const badge = sourceBadgeInfo(track);
  if (rank > 0) {
    coverBtn.append(el("span", "chart-rank-badge", `#${rank}`));
  } else {
    const badgeEl = el("span", `track-badge cover-badge ${badge.className}`, badge.text);
    badgeEl.title = badge.title || badge.text;
    coverBtn.append(badgeEl);
  }

  const durText = track.durationLabel || (track.duration > 0 ? formatTime(track.duration) : "");
  if (durText && (rank > 0 || track.source === "youtube")) {
    coverBtn.append(el("span", "duration-pill", durText));
  }

  if (showProgress && track.duration > 0 && track.progressSec > 0) {
    const pct = Math.min(100, Math.round((track.progressSec / track.duration) * 100));
    const bar = el("div", "resume-progress");
    const fill = el("span", "resume-progress-fill");
    fill.style.width = `${pct}%`;
    bar.append(fill);
    coverBtn.append(bar);
  }

  const startPlayback = () => {
    playTrack(track, queueList || [track], {
      resumeAt: resume && track.progressSec > 3 ? track.progressSec : 0,
      autoQueueRelated
    });
  };
  coverBtn.addEventListener("click", startPlayback);

  const body = el("div", "media-card-body");
  const textWrap = el("div", "media-card-text");
  const titleBtn = el("button", "media-card-title", track.title);
  titleBtn.type = "button";
  titleBtn.addEventListener("click", startPlayback);
  const subParts = rank > 0 ? [badge.text, track.artist] : [track.artist];
  if (track.viewCountLabel) subParts.push(track.viewCountLabel);
  else if (durText && rank === 0) subParts.push(durText);
  const subLabel = subParts.join(" • ");
  const canOpenArtist = Boolean(track.artist && track.artist !== "Local audio" && track.artist !== "Unknown artist" && track.artist !== "YouTube");
  let artistEl;
  if (canOpenArtist) {
    artistEl = el("button", "media-card-sub media-card-artist-btn", subLabel);
    artistEl.type = "button";
    artistEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      document.dispatchEvent(new CustomEvent("amw:open-artist", { detail: { name: track.artist } }));
    });
  } else {
    artistEl = el("p", "media-card-sub", subLabel);
  }
  textWrap.append(titleBtn, artistEl);

  const menuBtn = el("button", "icon-button card-more-btn");
  menuBtn.type = "button";
  menuBtn.dataset.contextTrigger = "true";
  menuBtn.setAttribute("aria-label", `More options for ${track.title}`);
  menuBtn.append(svgIcon(ICONS.more, 18));
  menuBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openContextMenu(menuBtn, track);
  });

  body.append(textWrap, menuBtn);
  card.append(coverBtn, body);
  return card;
}

export function createQuickPickCard(rawTrack, queueList = null) {
  const track = normalizeTrack(rawTrack);
  if (!track) return null;
  const row = el("div", "quick-pick-card");
  row.dataset.trackId = track.id;
  if (state.currentTrack && state.currentTrack.id === track.id) row.classList.add("is-playing");

  const mainBtn = el("button", "quick-pick-main");
  mainBtn.type = "button";
  const thumb = el("span", "quick-pick-thumb");
  setArtwork(thumb, track.artwork);
  const meta = el("span", "quick-pick-meta");
  const badge = sourceBadgeInfo(track);
  const subText = [badge.text, track.artist, track.viewCountLabel].filter(Boolean).join(" • ");
  meta.append(
    el("span", "quick-pick-title", track.title),
    el("span", "quick-pick-sub", subText)
  );
  mainBtn.append(thumb, meta);
  mainBtn.addEventListener("click", () => playTrack(track, queueList || [track], { autoQueueRelated: true }));

  const radioBtn = el("button", "icon-button quick-pick-radio-btn");
  radioBtn.type = "button";
  radioBtn.title = "Start Song Radio";
  radioBtn.setAttribute("aria-label", `Start radio for ${track.title}`);
  radioBtn.append(svgIcon(ICONS.radio, 16));
  radioBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    startSongRadio(track);
  });

  row.append(mainBtn, radioBtn);
  return row;
}

export function createTrackRow(rawTrack, queueList = null, { showProgress = false, resume = false, autoQueueRelated = false, metaExtra = "", menuExtra = {}, trailing = null } = {}) {
  const track = normalizeTrack(rawTrack);
  if (!track) return null;
  const row = el("div", "track-row");
  row.dataset.trackId = track.id;
  if (state.currentTrack && state.currentTrack.id === track.id) row.classList.add("is-playing");

  const mainBtn = el("button", "track-row-main");
  mainBtn.type = "button";
  const thumb = el("span", "track-row-thumb");
  setArtwork(thumb, track.artwork);
  const meta = el("span", "track-row-meta");
  meta.append(el("span", "track-row-title", track.title));

  const badge = sourceBadgeInfo(track);
  const sub = el("span", "track-row-sub");
  const badgeEl = el("span", `track-badge inline-badge ${badge.className}`, badge.text);
  badgeEl.title = badge.title || badge.text;
  sub.append(badgeEl);
  const canOpenArtist = Boolean(track.artist && track.artist !== "Local audio" && track.artist !== "Unknown artist" && track.artist !== "YouTube");
  if (canOpenArtist) {
    const artistBtn = el("button", "track-row-artist track-row-artist-btn", metaExtra ? `${track.artist} • ${metaExtra}` : track.artist);
    artistBtn.type = "button";
    artistBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      document.dispatchEvent(new CustomEvent("amw:open-artist", { detail: { name: track.artist } }));
    });
    sub.append(artistBtn);
  } else {
    sub.append(el("span", "track-row-artist", metaExtra ? `${track.artist} • ${metaExtra}` : track.artist));
  }
  meta.append(sub);

  if (showProgress && track.duration > 0 && track.progressSec > 0) {
    const pct = Math.min(100, Math.round((track.progressSec / track.duration) * 100));
    const bar = el("span", "row-progress");
    const fill = el("span", "row-progress-fill");
    fill.style.width = `${pct}%`;
    bar.append(fill);
    meta.append(bar);
  }

  mainBtn.append(thumb, meta);
  mainBtn.addEventListener("click", () => {
    playTrack(track, queueList || [track], {
      resumeAt: resume && track.progressSec > 3 ? track.progressSec : 0,
      autoQueueRelated
    });
  });

  const actions = el("div", "track-row-actions");
  if (track.duration > 0) {
    actions.append(el("span", "track-row-dur", formatTime(track.duration)));
  }
  if (trailing) actions.append(trailing);

  const likeBtn = el("button", `icon-button row-like-btn${getReaction(track.id) === "like" ? " is-active" : ""}`);
  likeBtn.type = "button";
  likeBtn.setAttribute("aria-label", getReaction(track.id) === "like" ? "Remove like" : "Like");
  likeBtn.append(svgIcon(ICONS.like, 16));
  likeBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    toggleReaction(track, "like");
  });

  const moreBtn = el("button", "icon-button");
  moreBtn.type = "button";
  moreBtn.dataset.contextTrigger = "true";
  moreBtn.setAttribute("aria-label", `More options for ${track.title}`);
  moreBtn.append(svgIcon(ICONS.more, 18));
  moreBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openContextMenu(moreBtn, track, menuExtra);
  });

  actions.append(likeBtn, moreBtn);
  row.append(mainBtn, actions);
  return row;
}
