import { state, emit } from "../store.js";
import { api } from "../api-client.js";
import {
  el, svgIcon, ICONS, setArtwork, createYoutubeTrackFromUrl,
  normalizeTrack, showToast, openConfirmModal, debounce, safeHttpsUrl
} from "../utils.js";
import { playTrack, clearCurrentIfLocalDeleted } from "../player.js";
import {
  createTrackCard, createTrackRow, createSkeletonShelf,
  toggleFollowArtist
} from "./cards.js";
import { runSearchQuery } from "./search.js";

let mainEl = null;

export function setMainContainer(container) {
  mainEl = container;
}

function buildSection(title, contentNode, { subtitle = "", action = null } = {}) {
  const section = el("section", "feed-section");
  const header = el("div", "feed-section-header");
  const left = el("div", "feed-section-heading");
  left.append(el("h2", "feed-section-title", title));
  if (subtitle) left.append(el("p", "feed-section-sub", subtitle));
  header.append(left);
  if (action) header.append(action);
  section.append(header, contentNode);
  return section;
}

function buildEmptyState(title, copy, iconPaths, cta = null) {
  const box = el("div", "view-empty");
  const iconWrap = el("div", "view-empty-icon");
  iconWrap.append(svgIcon(iconPaths, 30));
  box.append(iconWrap, el("h2", "view-empty-title", title), el("p", "view-empty-copy", copy));
  if (cta) {
    const btn = el("button", "button button-primary view-empty-cta", cta.label);
    btn.type = "button";
    btn.addEventListener("click", cta.onClick);
    box.append(btn);
  }
  return box;
}

function buildYoutubeLinkBar() {
  const wrap = el("div", "youtube-link-bar");
  const form = el("form", "youtube-link-form");
  form.noValidate = true;
  const icon = el("span", "yt-link-icon");
  icon.append(svgIcon(ICONS.play, 14));
  const input = document.createElement("input");
  input.type = "url";
  input.inputMode = "url";
  input.placeholder = "Paste a YouTube link (youtube.com/watch?v=... or youtu.be/...)";
  input.setAttribute("aria-label", "YouTube song URL");
  const btn = el("button", "button button-quiet youtube-link-submit", "Play YouTube Link");
  btn.type = "submit";
  const status = el("p", "youtube-link-status");
  status.setAttribute("role", "status");

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const raw = input.value.trim();
    const track = createYoutubeTrackFromUrl(raw);
    if (!track) {
      status.textContent = "Paste a valid youtube.com/watch?v=... or youtu.be/... URL (11-character ID).";
      input.focus();
      return;
    }
    status.textContent = "";
    input.value = "";
    playTrack(track, [track], { openModal: true });
  });

  form.append(icon, input, btn);
  wrap.append(form, status);
  return wrap;
}

function buildCardShelf(tracks, options = {}) {
  const shelf = el("div", "card-shelf");
  const list = tracks.map(normalizeTrack).filter(Boolean);
  for (const track of list) {
    const card = createTrackCard(track, list, options);
    if (card) shelf.append(card);
  }
  return shelf;
}

// --- HOME VIEW ---
export async function loadHomeFeed() {
  state.homeLoading = true;
  if (state.view === "home") renderCurrentView();
  try {
    const data = await api.home();
    state.homeData = {
      continueListening: (data.continueListening || []).map(normalizeTrack).filter(Boolean),
      recentlyPlayed: (data.recentlyPlayed || []).map(normalizeTrack).filter(Boolean),
      mostPlayed: (data.mostPlayed || []).map(normalizeTrack).filter(Boolean),
      recommended: (data.recommended || []).map(normalizeTrack).filter(Boolean),
      trending: (data.trending || []).map(normalizeTrack).filter(Boolean),
      trendingMeta: data.trendingMeta || null
    };
    state.trending = state.homeData.trending;
  } catch (err) {
    state.homeData = {
      continueListening: [], recentlyPlayed: [], mostPlayed: [], recommended: [], trending: [],
      error: err.message
    };
  } finally {
    state.homeLoading = false;
    if (state.view === "home") renderCurrentView();
  }
}

function renderHomeView() {
  const wrap = el("div", "view-container");
  const hero = el("div", "home-hero");
  const heroCopy = el("div", "home-hero-copy");
  heroCopy.append(
    el("p", "eyebrow", "WELCOME BACK"),
    el("h1", "view-title", "Listen without clutter")
  );
  hero.append(heroCopy);
  wrap.append(hero);

  if (state.homeLoading && !state.homeData) {
    wrap.append(
      buildSection("Continue Listening", createSkeletonShelf(4)),
      buildSection("Trending Full Tracks", createSkeletonShelf(4))
    );
    mainEl.replaceChildren(wrap);
    return;
  }

  const data = state.homeData || {
    continueListening: [], recentlyPlayed: [], mostPlayed: [], recommended: [], trending: []
  };

  let renderedAny = false;

  if (data.continueListening.length) {
    renderedAny = true;
    wrap.append(buildSection(
      "Continue Listening",
      buildCardShelf(data.continueListening, { showProgress: true, resume: true, autoQueueRelated: true }),
      { subtitle: "Pick up right where you paused." }
    ));
  }

  if (data.recentlyPlayed.length) {
    renderedAny = true;
    const seeAll = el("button", "section-link-btn", "See history");
    seeAll.type = "button";
    seeAll.addEventListener("click", () => {
      state.view = "history";
      emit("view");
    });
    wrap.append(buildSection(
      "Recently Played",
      buildCardShelf(data.recentlyPlayed, { showProgress: false, resume: false, autoQueueRelated: true }),
      { action: seeAll }
    ));
  }

  if (data.recommended.length) {
    renderedAny = true;
    wrap.append(buildSection(
      "Recommended for You",
      buildCardShelf(data.recommended, { autoQueueRelated: true }),
      { subtitle: "Based on your listens, likes, and followed artists." }
    ));
  }

  if (data.trending.length) {
    renderedAny = true;
    const seeExplore = el("button", "section-link-btn", "Explore");
    seeExplore.type = "button";
    seeExplore.addEventListener("click", () => {
      state.view = "explore";
      emit("view");
    });
    wrap.append(buildSection(
      "Trending Tamil Hits",
      buildCardShelf(data.trending, { autoQueueRelated: true }),
      { subtitle: "Curated Tamil hits & full-length tracks.", action: seeExplore }
    ));
  }

  if (!renderedAny) {
    wrap.append(buildYoutubeLinkBar());
    wrap.append(buildEmptyState(
      "Your soundtrack starts here",
      "Search for a song, paste a YouTube link, or upload offline tracks in My Music.",
      ICONS.music,
      { label: "Start searching", onClick: () => document.querySelector("#global-search-input")?.focus() }
    ));
  }

  mainEl.replaceChildren(wrap);
}

// --- EXPLORE VIEW ---
export async function loadExplore() {
  state.exploreLoading = true;
  if (state.view === "explore") renderCurrentView();
  try {
    const res = await api.trending();
    state.trending = (res.tracks || []).map(normalizeTrack).filter(Boolean);
    state.trendingWarning = res.warning || "";
  } catch (err) {
    state.trendingWarning = err.message || "Could not load trending tracks.";
  } finally {
    state.exploreLoading = false;
    if (state.view === "explore") renderCurrentView();
  }
}

function renderExploreView() {
  const wrap = el("div", "view-container");
  wrap.append(
    el("p", "eyebrow", "DISCOVER"),
    el("h1", "view-title", "Explore"),
    buildYoutubeLinkBar()
  );

  if (state.trendingWarning) {
    wrap.append(el("div", "notice-banner", state.trendingWarning));
  }

  if (state.exploreLoading && !state.trending.length) {
    wrap.append(buildSection("Trending Full Tracks", createSkeletonShelf(8)));
  } else if (state.trending.length) {
    const grid = el("div", "media-grid");
    for (const track of state.trending) {
      const card = createTrackCard(track, state.trending, { autoQueueRelated: true });
      if (card) grid.append(card);
    }
    wrap.append(buildSection("Trending Tamil Hits", grid, { subtitle: "Top Tamil & full-length songs updated automatically." }));
  } else {
    wrap.append(buildEmptyState(
      "No trending tracks right now",
      "Try searching for any song or pasting a YouTube link above.",
      ICONS.explore
    ));
  }

  mainEl.replaceChildren(wrap);
}

// --- SEARCH VIEW ---
function renderSearchView() {
  const wrap = el("div", "view-container");
  wrap.append(
    el("div", "view-header-row", undefined)
  );
  const header = wrap.firstChild;
  const heading = el("div", "view-heading-copy");
  heading.append(
    el("p", "eyebrow", "SEARCH"),
    el("h1", "view-title", state.searchQuery ? `Results for “${state.searchQuery}”` : "Find any song")
  );
  header.append(heading);
  wrap.append(buildYoutubeLinkBar());

  // Filter chips
  const chips = el("div", "chip-row");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Filter search results by source");
  const filterDefs = [
    ["all", "All"],
    ["youtube", "YouTube Full"],
    ["full", "Full Tracks"],
    ["preview", "30s Previews"]
  ];
  for (const [id, label] of filterDefs) {
    const chip = el("button", `filter-chip${state.searchSource === id ? " is-selected" : ""}`, label);
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(state.searchSource === id));
    chip.addEventListener("click", () => {
      state.searchSource = id;
      renderSearchView();
    });
    chips.append(chip);
  }
  wrap.append(chips);

  if (state.searchError) {
    wrap.append(el("div", "notice-banner is-error", state.searchError));
  }

  // Provider warnings (non-blocking)
  if (state.searchProviders) {
    const warnings = [];
    const yt = state.searchProviders.youtube;
    const aud = state.searchProviders.audius;
    const it = state.searchProviders.itunes;
    if (yt && yt.status === "disabled") {
      warnings.push("YouTube search is off (add YOUTUBE_API_KEY to server .env or paste a YouTube link above).");
    } else if (yt && yt.status === "error" && yt.error) {
      warnings.push(`YouTube: ${yt.error}`);
    }
    if (aud && aud.status === "error" && aud.error) {
      warnings.push(`Audius: ${aud.error}`);
    }
    if (it && it.status === "error" && it.error) {
      warnings.push(`iTunes: ${it.error}`);
    }
    if (warnings.length) {
      wrap.append(el("div", "notice-banner", warnings.join(" • ")));
    }
  }

  if (state.searchLoading) {
    wrap.append(createSkeletonShelf(8));
    mainEl.replaceChildren(wrap);
    return;
  }

  if (!state.searchQuery) {
    wrap.append(buildEmptyState(
      "Search songs, artists, or albums",
      "Results include Audius full tracks, iTunes 30s previews, and YouTube full songs when configured on the server.",
      ICONS.search
    ));
    mainEl.replaceChildren(wrap);
    return;
  }

  const filtered = state.searchResults.filter((track) => {
    if (state.searchSource === "youtube") return track.source === "youtube";
    if (state.searchSource === "full") return track.kind === "full";
    if (state.searchSource === "preview") return track.kind === "preview";
    return true;
  });

  if (!filtered.length) {
    wrap.append(buildEmptyState(
      "No matching tracks",
      state.searchSource !== "all"
        ? "Try switching back to the All filter."
        : "Try another search term or paste a YouTube link above.",
      ICONS.search
    ));
    mainEl.replaceChildren(wrap);
    return;
  }

  wrap.append(el("p", "result-count", `${filtered.length} ${filtered.length === 1 ? "track" : "tracks"}`));
  const grid = el("div", "media-grid");
  for (const track of filtered) {
    const card = createTrackCard(track, filtered, { autoQueueRelated: true });
    if (card) grid.append(card);
  }
  wrap.append(grid);
  mainEl.replaceChildren(wrap);
}

// --- HISTORY VIEW ---
let historySearchDebounce = null;

export async function loadHistoryView(q = state.historyQuery) {
  state.historyLoading = true;
  if (state.view === "history") renderCurrentView();
  try {
    const res = await api.getHistory({ page: 1, limit: 80, q, grouped: true });
    state.historyData = {
      items: (res.items || []).map(normalizeTrack).filter(Boolean),
      groups: (res.groups || []).map((g) => ({
        label: g.label,
        items: (g.items || []).map(normalizeTrack).filter(Boolean)
      })),
      total: res.total || 0
    };
  } catch (err) {
    showToast(err.message || "Could not load listen history.", "error");
  } finally {
    state.historyLoading = false;
    if (state.view === "history") renderCurrentView();
  }
}

function groupHistoryBuckets(groups) {
  const buckets = new Map([
    ["Today", []],
    ["Yesterday", []],
    ["Earlier", []]
  ]);
  for (const group of groups || []) {
    const target = group.label === "Today" ? "Today" : group.label === "Yesterday" ? "Yesterday" : "Earlier";
    buckets.get(target).push(...(group.items || []));
  }
  return Array.from(buckets.entries()).filter(([, items]) => items.length > 0);
}

function renderHistoryView() {
  const wrap = el("div", "view-container");
  const header = el("div", "view-header-row");
  const copy = el("div", "view-heading-copy");
  copy.append(el("p", "eyebrow", "ACTIVITY"), el("h1", "view-title", "History"));

  const controls = el("div", "history-top-controls");
  const pauseBtn = el("button", `button ${state.settings.history_paused ? "button-primary" : "button-quiet"}`);
  pauseBtn.type = "button";
  pauseBtn.textContent = state.settings.history_paused ? "Resume History" : "Pause History";
  pauseBtn.addEventListener("click", async () => {
    const next = !state.settings.history_paused;
    try {
      const updated = await api.updateSettings({ history_paused: next });
      state.settings = { ...state.settings, ...updated };
      emit("settings");
      showToast(next ? "History paused" : "History resumed", "info");
      renderHistoryView();
    } catch (err) {
      showToast(err.message || "Could not update setting.", "error");
    }
  });

  const clearBtn = el("button", "button button-quiet button-danger-outline", "Clear All History");
  clearBtn.type = "button";
  clearBtn.addEventListener("click", async () => {
    const ok = await openConfirmModal({
      title: "Clear all listen history?",
      message: "This removes your entire listening timeline and Continue Listening progress from the server.",
      confirmLabel: "Clear History",
      danger: true
    });
    if (!ok) return;
    try {
      await api.clearHistory();
      state.historyData = { items: [], groups: [], total: 0 };
      state.homeData = null;
      showToast("Listen history cleared", "info");
      renderHistoryView();
    } catch (err) {
      showToast(err.message || "Could not clear history.", "error");
    }
  });
  controls.append(pauseBtn, clearBtn);
  header.append(copy, controls);
  wrap.append(header);

  if (state.settings.history_paused) {
    wrap.append(el("div", "notice-banner", "Listen & search history is paused. New plays won’t be saved until you resume."));
  }

  // History filter input
  const filterWrap = el("div", "inline-filter-wrap");
  const filterInput = document.createElement("input");
  filterInput.type = "search";
  filterInput.className = "inline-filter-input";
  filterInput.placeholder = "Filter history by song or artist…";
  filterInput.value = state.historyQuery;
  filterInput.setAttribute("aria-label", "Filter listen history");
  if (!historySearchDebounce) {
    historySearchDebounce = debounce((val) => {
      state.historyQuery = val;
      loadHistoryView(val);
    }, 280);
  }
  filterInput.addEventListener("input", () => historySearchDebounce(filterInput.value));
  filterWrap.append(filterInput);
  wrap.append(filterWrap);

  const buckets = groupHistoryBuckets(state.historyData.groups);
  if (state.historyLoading && !buckets.length) {
    wrap.append(createSkeletonShelf(4));
  } else if (!buckets.length) {
    wrap.append(buildEmptyState(
      state.historyQuery ? "No matching history entries" : "No listening history yet",
      state.historyQuery ? "Try clearing your filter text." : "Tracks you play will appear here grouped by day with resume progress.",
      ICONS.history
    ));
  } else {
    for (const [label, items] of buckets) {
      const list = el("div", "track-list");
      for (const item of items) {
        const extra = item.completed ? "Completed" : (item.progressSec > 3 ? "Resume" : "");
        const row = createTrackRow(item, items, {
          showProgress: true,
          resume: true,
          autoQueueRelated: true,
          metaExtra: extra,
          menuExtra: {
            onRemoveFromHistory: async () => {
              if (!item.historyId) return;
              try {
                await api.deleteHistoryItem(item.historyId);
                loadHistoryView(state.historyQuery);
                showToast("Removed from history", "info");
              } catch (err) {
                showToast(err.message || "Could not remove history entry.", "error");
              }
            }
          }
        });
        if (row) list.append(row);
      }
      wrap.append(buildSection(label, list));
    }
  }

  mainEl.replaceChildren(wrap);
}

// --- LIBRARY VIEW ---
async function refreshLocalLibrary() {
  if (!window.PulseLocalLibrary) return;
  try {
    const res = await window.PulseLocalLibrary.listTracks();
    state.localTracks = (res.tracks || []).map(normalizeTrack).filter(Boolean);
    state.localLibraryWarning = res.warning || "";
  } catch (err) {
    state.localLibraryWarning = err.message || "Could not load local audio library.";
  }
}

function renderLibrarySubNav() {
  const nav = el("div", "chip-row library-subnav");
  const tabs = [
    ["likes", "Likes"],
    ["watch-later", "Listen Later"],
    ["playlists", "Playlists"],
    ["artists", "Followed Artists"],
    ["music", "My Music"]
  ];
  for (const [id, label] of tabs) {
    const btn = el("button", `filter-chip${state.libraryTab === id ? " is-selected" : ""}`, label);
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(state.libraryTab === id));
    btn.addEventListener("click", () => {
      state.libraryTab = id;
      emit("library-tab");
      renderLibraryView();
    });
    nav.append(btn);
  }
  return nav;
}

function renderLikesTab(container) {
  if (!state.likedTracks.length) {
    container.append(buildEmptyState("No liked songs yet", "Tap the thumbs up on any song to keep it in Likes.", ICONS.like));
    return;
  }
  const playAllBtn = el("button", "button button-primary", "Play all");
  playAllBtn.type = "button";
  playAllBtn.addEventListener("click", () => playTrack(state.likedTracks[0], state.likedTracks));

  const list = el("div", "track-list");
  for (const track of state.likedTracks) {
    const row = createTrackRow(track, state.likedTracks);
    if (row) list.append(row);
  }
  const likedCount = state.likedTracks.length;
  container.append(buildSection(`${likedCount} Liked Track${likedCount === 1 ? "" : "s"}`, list, { action: playAllBtn }));
}

function renderWatchLaterTab(container) {
  if (!state.watchLater.length) {
    container.append(buildEmptyState("Listen Later is empty", "Use the 3-dot menu or Now Playing controls to bookmark songs for later.", ICONS.clock));
    return;
  }
  const playAllBtn = el("button", "button button-primary", "Play all");
  playAllBtn.type = "button";
  playAllBtn.addEventListener("click", () => playTrack(state.watchLater[0], state.watchLater));

  const list = el("div", "track-list");
  for (const track of state.watchLater) {
    const row = createTrackRow(track, state.watchLater);
    if (row) list.append(row);
  }
  container.append(buildSection(`${state.watchLater.length} Saved for Later`, list, { action: playAllBtn }));
}

function renderPlaylistsTab(container) {
  const form = el("form", "playlist-create-bar");
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.maxLength = 80;
  nameInput.placeholder = "New playlist name…";
  nameInput.setAttribute("aria-label", "New playlist name");
  const descInput = document.createElement("input");
  descInput.type = "text";
  descInput.maxLength = 200;
  descInput.placeholder = "Description (optional)";
  descInput.setAttribute("aria-label", "Playlist description");
  const createBtn = el("button", "button button-primary", "Create");
  createBtn.type = "submit";
  form.append(nameInput, descInput, createBtn);

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = nameInput.value.trim();
    if (!name) { nameInput.focus(); return; }
    try {
      const created = await api.createPlaylist(name, descInput.value.trim());
      state.playlists = [{ ...created, items: [] }, ...state.playlists];
      nameInput.value = "";
      descInput.value = "";
      showToast(`Created playlist "${name}"`, "success");
      renderLibraryView();
    } catch (err) {
      showToast(err.message || "Could not create playlist.", "error");
    }
  });
  container.append(form);

  if (!state.playlists.length) {
    container.append(buildEmptyState("No playlists yet", "Create a playlist above, then add songs from anywhere in Akilan Music World.", ICONS.playlist));
    return;
  }

  for (const pl of state.playlists) {
    const card = el("article", "playlist-panel");
    const head = el("div", "playlist-panel-head");
    const meta = el("div", "playlist-panel-meta");
    meta.append(
      el("h2", "playlist-panel-title", pl.name),
      el("p", "playlist-panel-sub", pl.description || `${pl.items.length} ${pl.items.length === 1 ? "track" : "tracks"}`)
    );
    const actions = el("div", "playlist-panel-actions");
    const playAll = el("button", "button button-primary", "Play all");
    playAll.type = "button";
    playAll.disabled = !pl.items.length;
    playAll.addEventListener("click", () => playTrack(pl.items[0], pl.items));

    const rename = el("button", "card-secondary-button", "Rename");
    rename.type = "button";
    rename.addEventListener("click", async () => {
      const nextName = window.prompt("Rename playlist", pl.name);
      if (nextName === null || !nextName.trim()) return;
      try {
        const updated = await api.updatePlaylist(pl.id, { name: nextName.trim().slice(0, 80) });
        const normPl = { ...updated, items: (updated.items || []).map(normalizeTrack).filter(Boolean) };
        state.playlists = state.playlists.map((item) => item.id === pl.id ? normPl : item);
        showToast("Playlist renamed", "success");
        renderLibraryView();
      } catch (err) {
        showToast(err.message || "Could not rename playlist.", "error");
      }
    });

    const del = el("button", "card-secondary-button is-danger-text", "Delete");
    del.type = "button";
    del.addEventListener("click", async () => {
      const ok = await openConfirmModal({
        title: `Delete “${pl.name}”?`,
        message: "This removes the playlist and its ordered track list. Your songs remain available in search.",
        confirmLabel: "Delete Playlist",
        danger: true
      });
      if (!ok) return;
      try {
        await api.deletePlaylist(pl.id);
        state.playlists = state.playlists.filter((item) => item.id !== pl.id);
        showToast("Playlist deleted", "info");
        renderLibraryView();
      } catch (err) {
        showToast(err.message || "Could not delete playlist.", "error");
      }
    });
    actions.append(playAll, rename, del);
    head.append(meta, actions);
    card.append(head);

    if (!pl.items.length) {
      card.append(el("p", "playlist-empty-note", "No tracks yet. Use “Add to Playlist…” on any song."));
    } else {
      const list = el("div", "track-list playlist-items-list");
      let dragFromIdx = -1;

      const commitReorder = async (fromIdx, toIdx) => {
        if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= pl.items.length) return;
        const copy = pl.items.slice();
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        const prev = pl.items;
        pl.items = copy;
        renderLibraryView();
        try {
          const updated = await api.reorderPlaylist(pl.id, copy.map((t) => t.id));
          pl.items = (updated.items || []).map(normalizeTrack).filter(Boolean);
        } catch (err) {
          pl.items = prev;
          showToast(err.message || "Could not reorder playlist.", "error");
          renderLibraryView();
        }
      };

      pl.items.forEach((track, idx) => {
        const reorderWrap = el("span", "reorder-controls");
        const upBtn = el("button", "icon-button reorder-btn");
        upBtn.type = "button";
        upBtn.disabled = idx === 0;
        upBtn.setAttribute("aria-label", `Move ${track.title} up`);
        upBtn.append(svgIcon(ICONS.chevronUp, 14));
        upBtn.addEventListener("click", (ev) => { ev.stopPropagation(); commitReorder(idx, idx - 1); });

        const downBtn = el("button", "icon-button reorder-btn");
        downBtn.type = "button";
        downBtn.disabled = idx === pl.items.length - 1;
        downBtn.setAttribute("aria-label", `Move ${track.title} down`);
        downBtn.append(svgIcon(ICONS.chevronDown, 14));
        downBtn.addEventListener("click", (ev) => { ev.stopPropagation(); commitReorder(idx, idx + 1); });

        reorderWrap.append(upBtn, downBtn);

        const row = createTrackRow(track, pl.items, {
          trailing: reorderWrap,
          menuExtra: {
            onRemoveFromPlaylist: async () => {
              try {
                const updated = await api.removePlaylistItem(pl.id, track.id);
                pl.items = (updated.items || []).map(normalizeTrack).filter(Boolean);
                showToast("Removed from playlist", "info");
                renderLibraryView();
              } catch (err) {
                showToast(err.message || "Could not remove track.", "error");
              }
            }
          }
        });
        if (!row) return;
        row.draggable = true;
        row.addEventListener("dragstart", () => { dragFromIdx = idx; row.classList.add("is-dragging"); });
        row.addEventListener("dragend", () => { row.classList.remove("is-dragging"); dragFromIdx = -1; });
        row.addEventListener("dragover", (ev) => { ev.preventDefault(); });
        row.addEventListener("drop", (ev) => {
          ev.preventDefault();
          if (dragFromIdx >= 0 && dragFromIdx !== idx) commitReorder(dragFromIdx, idx);
        });
        list.append(row);
      });
      card.append(list);
    }
    container.append(card);
  }
}

function renderArtistsTab(container) {
  if (!state.followedArtists.length) {
    container.append(buildEmptyState("No followed artists yet", "Follow your favorite artists from any track menu or Now Playing to boost recommendations.", ICONS.artists));
    return;
  }
  const grid = el("div", "artist-grid");
  for (const artist of state.followedArtists) {
    const card = el("article", "artist-card");
    const avatar = el("div", "artist-avatar");
    if (safeHttpsUrl(artist.artwork_url)) setArtwork(avatar, artist.artwork_url);
    else avatar.append(el("span", "", (artist.artist_name || "?").slice(0, 1).toUpperCase()));

    const name = el("h3", "artist-card-name", artist.artist_name);
    const actions = el("div", "artist-card-actions");
    const searchBtn = el("button", "button button-quiet", "Search songs");
    searchBtn.type = "button";
    searchBtn.addEventListener("click", () => runSearchQuery(artist.artist_name));
    const unfollowBtn = el("button", "card-secondary-button is-danger-text", "Unfollow");
    unfollowBtn.type = "button";
    unfollowBtn.addEventListener("click", () => toggleFollowArtist(artist.artist_name, artist.source));
    actions.append(searchBtn, unfollowBtn);
    card.append(avatar, name, actions);
    grid.append(card);
  }
  container.append(grid);
}

function renderMyMusicTab(container) {
  const head = el("div", "local-top-bar");
  head.append(el("p", "local-desc", "Audio files you add stay stored offline in IndexedDB on this device."));
  const picker = el("label", "button button-primary file-picker-label", "Add audio files");
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "audio/*";
  fileInput.multiple = true;
  fileInput.className = "sr-only";
  fileInput.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = "";
    if (!files.length || !window.PulseLocalLibrary) return;
    let added = 0;
    const errors = [];
    for (const file of files) {
      try {
        await window.PulseLocalLibrary.addFile(file);
        added += 1;
      } catch (err) {
        errors.push(err.message || "Could not add file.");
      }
    }
    await refreshLocalLibrary();
    if (added) showToast(`Added ${added} offline audio ${added === 1 ? "file" : "files"}`, "success");
    if (errors.length) showToast(errors[0], "error");
    renderLibraryView();
  });
  picker.append(fileInput);
  head.append(picker);
  container.append(head);

  if (state.localLibraryWarning) {
    container.append(el("div", "notice-banner", state.localLibraryWarning));
  }

  if (!state.localTracks.length) {
    container.append(buildEmptyState("No offline audio yet", "Upload MP3, M4A, WAV, or FLAC files to listen completely offline.", ICONS.music));
    return;
  }

  const grid = el("div", "local-grid");
  for (const track of state.localTracks) {
    const card = el("article", "local-card");
    const top = el("div", "local-card-top");
    const badge = el("span", `track-badge ${track.persisted ? "badge-full" : "badge-preview"}`, track.persisted ? "Saved offline" : "Session only");
    top.append(badge);

    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.className = "local-edit-input";
    titleInput.maxLength = 160;
    titleInput.value = track.title;
    titleInput.setAttribute("aria-label", "Track title");

    const artistInput = document.createElement("input");
    artistInput.type = "text";
    artistInput.className = "local-edit-input";
    artistInput.maxLength = 120;
    artistInput.placeholder = "Artist (optional)";
    artistInput.value = track.artist === "Local audio" ? "" : track.artist;
    artistInput.setAttribute("aria-label", "Track artist");

    const btns = el("div", "local-card-btns");
    const playBtn = el("button", "button button-primary", "Play");
    playBtn.type = "button";
    playBtn.addEventListener("click", () => playTrack(track, state.localTracks));

    const saveBtn = el("button", "card-secondary-button", "Save");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", async () => {
      try {
        await window.PulseLocalLibrary.updateTrack(track.localId, {
          title: titleInput.value,
          artist: artistInput.value
        });
        await refreshLocalLibrary();
        showToast("Track details updated", "success");
        renderLibraryView();
      } catch (err) {
        showToast(err.message || "Could not save details.", "error");
      }
    });

    const delBtn = el("button", "card-secondary-button is-danger-text", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", async () => {
      const ok = await openConfirmModal({
        title: `Delete “${track.title}”?`,
        message: "This removes the audio file from this browser’s offline IndexedDB storage.",
        confirmLabel: "Delete File",
        danger: true
      });
      if (!ok) return;
      clearCurrentIfLocalDeleted(track.localId);
      try {
        await window.PulseLocalLibrary.deleteTrack(track.localId);
        await refreshLocalLibrary();
        showToast("Offline file deleted", "info");
        renderLibraryView();
      } catch (err) {
        showToast(err.message || "Could not delete file.", "error");
      }
    });

    btns.append(playBtn, saveBtn, delBtn);
    card.append(top, titleInput, artistInput, btns);
    grid.append(card);
  }
  container.append(grid);
}

function renderLibraryView() {
  const titles = {
    likes: "Likes",
    "watch-later": "Listen Later",
    playlists: "Playlists",
    artists: "Followed Artists",
    music: "My Music (Offline)"
  };
  const wrap = el("div", "view-container");
  wrap.append(
    el("p", "eyebrow", "YOUR LIBRARY"),
    el("h1", "view-title", titles[state.libraryTab] || "Library"),
    renderLibrarySubNav()
  );

  if (state.libraryTab === "likes") renderLikesTab(wrap);
  else if (state.libraryTab === "watch-later") renderWatchLaterTab(wrap);
  else if (state.libraryTab === "playlists") renderPlaylistsTab(wrap);
  else if (state.libraryTab === "artists") renderArtistsTab(wrap);
  else if (state.libraryTab === "music") renderMyMusicTab(wrap);

  mainEl.replaceChildren(wrap);
}

export async function activateView(view, { libraryTab = null } = {}) {
  state.view = view;
  if (libraryTab) state.libraryTab = libraryTab;
  emit("view");

  if (view === "home") {
    loadHomeFeed();
  } else if (view === "explore") {
    loadExplore();
  } else if (view === "history") {
    loadHistoryView(state.historyQuery);
  } else if (view === "library" && state.libraryTab === "music") {
    await refreshLocalLibrary();
    renderLibraryView();
  } else {
    renderCurrentView();
  }
}

export function renderCurrentView() {
  if (!mainEl) return;
  if (state.view === "home") renderHomeView();
  else if (state.view === "explore") renderExploreView();
  else if (state.view === "search") renderSearchView();
  else if (state.view === "history") renderHistoryView();
  else if (state.view === "library") renderLibraryView();
}
