import { state, emit } from "../store.js";
import { api } from "../api-client.js";
import { el, svgIcon, ICONS, debounce, createYoutubeTrackFromUrl, normalizeTrack, showToast } from "../utils.js";
import { playTrack } from "../player.js";

let dropdownEl = null;
let inputEl = null;
let suggestAbort = null;
let activeIndex = -1;
let renderedOptions = [];
let onRunSearch = () => {};

function scoreMatchTier(haystack, needle) {
  const h = String(haystack || "").toLocaleLowerCase();
  const n = String(needle || "").toLocaleLowerCase();
  if (!h || !n) return 0;
  if (h.startsWith(n)) return 3;
  const words = h.split(/[\s\-–—_.,()[\]{}|/]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(n))) return 2;
  if (h.includes(n)) return 1;
  return 0;
}

// Safely highlights matching typed substring using <mark> + textContent (zero innerHTML)
function appendHighlightedText(container, text, query) {
  const full = String(text || "");
  const needle = String(query || "").trim();
  if (!needle) {
    container.textContent = full;
    return;
  }
  const lowerFull = full.toLocaleLowerCase();
  const lowerNeedle = needle.toLocaleLowerCase();
  const start = lowerFull.indexOf(lowerNeedle);
  if (start < 0) {
    container.textContent = full;
    return;
  }
  container.replaceChildren();
  let cursor = 0;
  let matchIdx = start;
  while (matchIdx >= 0) {
    if (matchIdx > cursor) {
      container.append(document.createTextNode(full.slice(cursor, matchIdx)));
    }
    const mark = el("mark", "suggest-highlight", full.slice(matchIdx, matchIdx + needle.length));
    container.append(mark);
    cursor = matchIdx + needle.length;
    matchIdx = lowerFull.indexOf(lowerNeedle, cursor);
  }
  if (cursor < full.length) {
    container.append(document.createTextNode(full.slice(cursor)));
  }
}

function filterLocalHistory(query) {
  const norm = String(query || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
  const history = Array.isArray(state.searchHistory) ? state.searchHistory : [];
  if (!norm) return history.slice(0, 8);
  return history
    .map((item) => ({
      item,
      tier: scoreMatchTier(item.normalized_query || item.query, norm)
    }))
    .filter((entry) => entry.tier > 0)
    .sort((a, b) =>
      b.tier - a.tier ||
      (b.item.search_count || 0) - (a.item.search_count || 0) ||
      String(b.item.searched_at || "").localeCompare(String(a.item.searched_at || ""))
    )
    .slice(0, 6)
    .map((entry) => entry.item);
}

export function closeSearchDropdown() {
  if (!dropdownEl || dropdownEl.hidden) return false;
  dropdownEl.hidden = true;
  inputEl.setAttribute("aria-expanded", "false");
  activeIndex = -1;
  renderedOptions = [];
  return true;
}

function setActiveOption(nextIdx) {
  const buttons = Array.from(dropdownEl.querySelectorAll(".search-suggest-item"));
  if (!buttons.length) return;
  activeIndex = ((nextIdx % buttons.length) + buttons.length) % buttons.length;
  buttons.forEach((btn, i) => {
    const active = i === activeIndex;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
    if (active) btn.scrollIntoView({ block: "nearest" });
  });
}

function buildHistoryHeader() {
  const header = el("div", "search-dropdown-header");
  header.append(el("span", "", "Recent searches"));
  const clearBtn = el("button", "search-clear-link", "Clear search history");
  clearBtn.type = "button";
  clearBtn.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    try {
      await api.clearSearchHistory();
      state.searchHistory = [];
      emit("search-history");
      renderDropdown(inputEl.value, []);
      showToast("Search history cleared", "info");
    } catch (err) {
      showToast(err.message || "Could not clear search history.", "error");
    }
  });
  header.append(clearBtn);
  return header;
}

function buildHistoryRow(item, query) {
  const row = el("div", "search-suggest-row");
  const btn = el("button", "search-suggest-item");
  btn.type = "button";
  btn.setAttribute("role", "option");
  btn.setAttribute("aria-selected", "false");
  const textSpan = el("span", "suggest-text");
  appendHighlightedText(textSpan, item.query || item.text, query);
  btn.append(svgIcon(ICONS.clock, 16), textSpan);
  btn.addEventListener("click", () => {
    const chosen = item.query || item.text;
    inputEl.value = chosen;
    closeSearchDropdown();
    onRunSearch(chosen);
  });

  row.append(btn);
  if (item.id !== undefined && item.id !== null) {
    const delBtn = el("button", "suggest-delete-btn");
    delBtn.type = "button";
    delBtn.setAttribute("aria-label", `Remove "${item.query || item.text}" from search history`);
    delBtn.textContent = "×";
    delBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      try {
        await api.deleteSearchHistoryItem(item.id);
        state.searchHistory = state.searchHistory.filter((h) => h.id !== item.id);
        emit("search-history");
        renderDropdown(inputEl.value, null);
      } catch (err) {
        showToast(err.message || "Could not remove search item.", "error");
      }
    });
    row.append(delBtn);
  }
  return row;
}

const DEFAULT_TRENDING_QUERIES = [
  "Anirudh hits",
  "A.R. Rahman",
  "Tamil melody",
  "Yuvan songs",
  "Tamil BGM",
  "Latest Tamil",
  "Mass kuthu",
  "Sid Sriram"
];
let cachedTrendingQueries = DEFAULT_TRENDING_QUERIES;
let searchRelatedAbort = null;

function buildTrendingChipsSection() {
  const wrap = el("div", "search-trending-wrap");
  wrap.append(el("div", "search-dropdown-header", "Trending searches"));
  const row = el("div", "search-trending-chips");
  for (const q of cachedTrendingQueries.slice(0, 8)) {
    const chip = el("button", "search-trend-chip", q);
    chip.type = "button";
    chip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      inputEl.value = q;
      closeSearchDropdown();
      onRunSearch(q);
    });
    row.append(chip);
  }
  wrap.append(row);
  return wrap;
}

function buildSuggestionRow(item, trimmed) {
  const row = el("div", "search-suggest-row");
  const btn = el("button", "search-suggest-item");
  btn.type = "button";
  btn.setAttribute("role", "option");
  btn.setAttribute("aria-selected", "false");
  const icon = item.type === "artist" ? ICONS.artists : item.type === "track" ? ICONS.music : ICONS.search;
  const textSpan = el("span", "suggest-text");
  appendHighlightedText(textSpan, item.text, trimmed);
  btn.append(svgIcon(icon, 16), textSpan);
  if (item.type === "track" && item.artist) {
    btn.append(el("span", "suggest-meta", item.artist));
  }
  btn.addEventListener("click", () => {
    inputEl.value = item.text;
    closeSearchDropdown();
    onRunSearch(item.text);
  });

  // Corner fill-arrow button (YouTube style: populate input without submitting)
  const fillBtn = el("button", "suggest-fill-btn");
  fillBtn.type = "button";
  fillBtn.setAttribute("aria-label", `Insert "${item.text}" into search box`);
  fillBtn.title = "Insert into search box";
  fillBtn.append(svgIcon(ICONS.fillArrow, 15));
  fillBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    inputEl.value = item.text;
    inputEl.focus();
    renderDropdown(item.text, null);
    fetchSuggestionsDebounced(item.text);
  });

  row.append(btn, fillBtn);
  return row;
}

function renderDropdown(query, remoteSuggestions = null, trendingQueries = null) {
  if (Array.isArray(trendingQueries) && trendingQueries.length) {
    cachedTrendingQueries = trendingQueries;
  }
  dropdownEl.replaceChildren();
  renderedOptions = [];
  activeIndex = -1;

  const trimmed = String(query || "").trim();

  // Direct YouTube URL detection
  const ytTrack = trimmed ? createYoutubeTrackFromUrl(trimmed) : null;
  if (ytTrack) {
    const btn = el("button", "search-suggest-item is-youtube-link");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", "false");
    btn.append(svgIcon(ICONS.play, 16), el("span", "suggest-text", "Play this YouTube link in official player"));
    btn.addEventListener("click", () => {
      closeSearchDropdown();
      inputEl.value = "";
      playTrack(ytTrack, [ytTrack], { openModal: true });
    });
    dropdownEl.append(btn);
    renderedOptions.push({ type: "youtube-link", track: ytTrack });
  }

  // Merge instant local history + remote history (deduped)
  const localMatches = filterLocalHistory(trimmed);
  const seenHistory = new Set();
  const historyItems = [];
  for (const h of localMatches) {
    const k = String(h.query || "").toLocaleLowerCase();
    if (!k || seenHistory.has(k)) continue;
    seenHistory.add(k);
    historyItems.push({ id: h.id, query: h.query, type: "history" });
  }
  if (Array.isArray(remoteSuggestions)) {
    for (const r of remoteSuggestions) {
      if (r.type === "history") {
        const k = String(r.text || "").toLocaleLowerCase();
        if (!k || seenHistory.has(k)) continue;
        seenHistory.add(k);
        historyItems.push({ id: r.id, query: r.text, type: "history" });
      }
    }
  }

  if (historyItems.length) {
    dropdownEl.append(buildHistoryHeader());
    for (const item of historyItems.slice(0, trimmed ? 4 : 6)) {
      dropdownEl.append(buildHistoryRow(item, trimmed));
      renderedOptions.push({ type: "history", text: item.query });
    }
  }

  // Trending Search chips when input is empty
  if (!trimmed) {
    dropdownEl.append(buildTrendingChipsSection());
  }

  // Live query / dictionary / track / artist suggestions (with fill-arrow button)
  const otherItems = Array.isArray(remoteSuggestions)
    ? remoteSuggestions.filter((r) => r.type === "query" || r.type === "track" || r.type === "artist")
    : [];

  const seenOther = new Set(seenHistory);
  for (const item of otherItems) {
    if (renderedOptions.length >= 10) break;
    const k = String(item.text || "").toLocaleLowerCase();
    if (!k || seenOther.has(k)) continue;
    seenOther.add(k);
    dropdownEl.append(buildSuggestionRow(item, trimmed));
    renderedOptions.push(item);
  }

  if (!renderedOptions.length && trimmed) {
    dropdownEl.append(el("p", "search-dropdown-empty", `Press Enter to search for "${trimmed}"`));
  }

  dropdownEl.hidden = false;
  inputEl.setAttribute("aria-expanded", "true");
}

const fetchSuggestionsDebounced = debounce(async (query) => {
  if (suggestAbort) suggestAbort.abort();
  const trimmed = query.trim();
  if (!trimmed) return;
  const controller = new AbortController();
  suggestAbort = controller;
  try {
    const res = await api.suggest(trimmed, { signal: controller.signal });
    if (controller.signal.aborted || inputEl.value.trim() !== trimmed) return;
    renderDropdown(trimmed, res.suggestions || [], res.trendingQueries || null);
  } catch (err) {
    if (err.name === "AbortError") return;
    // Keep instant local history results visible if backend suggest fails
  }
}, 200);

export function handleSearchSubmission(rawValue) {
  const value = String(rawValue || "").trim();
  closeSearchDropdown();
  if (!value) {
    inputEl.focus();
    return;
  }
  const ytTrack = createYoutubeTrackFromUrl(value);
  if (ytTrack) {
    inputEl.value = "";
    playTrack(ytTrack, [ytTrack], { openModal: true });
    showToast("Opening YouTube track in official player", "info", 2200);
    return;
  }
  onRunSearch(value);
}

export async function runSearchQuery(query, source = state.searchSource) {
  const trimmed = String(query || "").trim();
  if (!trimmed) return;
  if (searchRelatedAbort) searchRelatedAbort.abort();
  state.searchQuery = trimmed;
  state.searchSource = source;
  state.view = "search";
  state.searchLoading = true;
  state.searchRelatedTracks = [];
  state.searchRelatedLoading = false;
  state.searchRelatedFor = null;
  state.searchError = "";
  emit("view");
  emit("search");

  try {
    const res = await api.search(trimmed, { source: "all", track: true });
    state.searchResults = (res.tracks || []).map(normalizeTrack).filter(Boolean);
    state.searchProviders = res.providers || null;
    state.searchError = "";
    state.searchLoading = false;
    if (!state.settings.history_paused) {
      api.getSearchHistory(30).then((sh) => {
        state.searchHistory = sh.items || [];
        emit("search-history");
      }).catch(() => {});
    }
    emit("search");

    // Fetch Related & Suggested Songs based on the top result (non-blocking)
    const topTrack = state.searchResults[0];
    if (topTrack && topTrack.source !== "local") {
      const controller = new AbortController();
      searchRelatedAbort = controller;
      state.searchRelatedFor = topTrack;
      state.searchRelatedLoading = true;
      emit("search");
      const excludeIds = state.searchResults.slice(0, 20).map((t) => t.id);
      api.related(topTrack, 12, { excludeIds, signal: controller.signal })
        .then((rel) => {
          if (controller.signal.aborted || state.searchQuery !== trimmed) return;
          state.searchRelatedTracks = (rel.related || []).map(normalizeTrack).filter(Boolean);
          state.searchRelatedLoading = false;
          emit("search");
        })
        .catch(() => {
          if (controller.signal.aborted || state.searchQuery !== trimmed) return;
          state.searchRelatedLoading = false;
          emit("search");
        });
    }
  } catch (err) {
    state.searchResults = [];
    state.searchProviders = null;
    state.searchError = err.message || "Search failed. Please try again.";
    state.searchLoading = false;
    emit("search");
    showToast(state.searchError, "error", err.isBackendMissing ? 6500 : 3800);
  }
}

export function initSearchUI({ searchCallback }) {
  onRunSearch = searchCallback || runSearchQuery;
  inputEl = document.querySelector("#global-search-input");
  dropdownEl = document.querySelector("#search-dropdown");
  const form = document.querySelector("#global-search-form");
  if (!inputEl || !dropdownEl || !form) return;

  inputEl.addEventListener("focus", () => {
    const val = inputEl.value;
    renderDropdown(val, null);
    if (val.trim()) fetchSuggestionsDebounced(val);
  });

  inputEl.addEventListener("click", () => {
    if (!dropdownEl.hidden) return;
    const val = inputEl.value;
    renderDropdown(val, null);
    if (val.trim()) fetchSuggestionsDebounced(val);
  });

  inputEl.addEventListener("input", () => {
    const val = inputEl.value;
    // Instant zero-delay matching against local search history from the first character
    renderDropdown(val, null);
    if (val.trim()) {
      fetchSuggestionsDebounced(val);
    } else if (suggestAbort) {
      suggestAbort.abort();
    }
  });

  inputEl.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      if (dropdownEl.hidden) {
        renderDropdown(inputEl.value, null);
        return;
      }
      ev.preventDefault();
      setActiveOption(activeIndex + 1);
    } else if (ev.key === "ArrowUp") {
      if (dropdownEl.hidden) return;
      ev.preventDefault();
      setActiveOption(activeIndex - 1);
    } else if (ev.key === "Enter" && activeIndex >= 0 && renderedOptions[activeIndex]) {
      ev.preventDefault();
      const chosen = renderedOptions[activeIndex];
      closeSearchDropdown();
      if (chosen.type === "youtube-link" && chosen.track) {
        inputEl.value = "";
        playTrack(chosen.track, [chosen.track], { openModal: true });
      } else {
        inputEl.value = chosen.text;
        onRunSearch(chosen.text);
      }
    } else if (ev.key === "Escape") {
      closeSearchDropdown();
    }
  });

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    handleSearchSubmission(inputEl.value);
  });

  document.addEventListener("click", (ev) => {
    if (!dropdownEl.hidden && !form.contains(ev.target) && !dropdownEl.contains(ev.target)) {
      closeSearchDropdown();
    }
  });
}
