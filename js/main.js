import { state, subscribe, applyBootstrap, restoreUiPreferences, saveUiPreference } from "./store.js";
import { api, migrateLegacyLocalStorage } from "./api-client.js";
import * as localStore from "./local-store.js";
import {
  normalizeTrack, showToast, closeConfirmModal,
  isInteractiveTarget, isTypingTarget
} from "./utils.js";
import {
  togglePlay, playNext, playPrevious, seekBy, toggleMute, flushProgressBeacon
} from "./player.js";
import { initSearchUI, closeSearchDropdown, runSearchQuery } from "./ui/search.js";
import { initPlaylistPickerModal, closeContextMenu, closePlaylistPickerModal } from "./ui/cards.js";
import { setMainContainer, activateView, navigateBackView, renderCurrentView, openArtistProfile } from "./ui/views.js";
import {
  initNowPlayingAndSettings, handleNowPlayingTopic, closeNowPlaying, closeSettingsModal, closeOptionSheet, closeYtPipSheet
} from "./ui/nowPlaying.js";

function syncNavigationUI() {
  const sidebar = document.querySelector("#sidebar");
  const appShell = document.querySelector("#app-shell");
  if (sidebar && appShell) {
    appShell.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    sidebar.classList.toggle("is-collapsed", state.sidebarCollapsed);
  }

  document.querySelectorAll("[data-nav-view]").forEach((btn) => {
    const view = btn.dataset.navView;
    const libTab = btn.dataset.navLibraryTab || "";
    const active = libTab
      ? state.view === "library" && state.libraryTab === libTab
      : (state.view === view || (view === "artists" && state.view === "artist"));
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

function wireNavigation() {
  document.querySelector("#sidebar-toggle-btn")?.addEventListener("click", () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    saveUiPreference("pulse-sidebar-collapsed", state.sidebarCollapsed);
    syncNavigationUI();
  });

  document.querySelector("#brand-home-link")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    activateView("home");
  });

  document.querySelectorAll("[data-nav-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const view = btn.dataset.navView;
      const libTab = btn.dataset.navLibraryTab || null;
      closeContextMenu();
      closeSearchDropdown();
      if (state.nowPlayingOpen) closeNowPlaying();
      activateView(view, libTab ? { libraryTab: libTab } : {});
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  document.addEventListener("amw:open-artist", (ev) => {
    const name = ev.detail && ev.detail.name ? String(ev.detail.name).trim() : "";
    if (!name) return;
    closeContextMenu();
    closeSearchDropdown();
    if (state.nowPlayingOpen) closeNowPlaying();
    openArtistProfile(name);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

function closeTopmostOverlay() {
  if (window.PulseLyricCard && window.PulseLyricCard.isOpen()) {
    window.PulseLyricCard.close();
    return true;
  }
  if (closeConfirmModal()) return true;
  if (closeYtPipSheet()) return true;
  if (closeOptionSheet()) return true;
  if (closePlaylistPickerModal()) return true;
  if (closeContextMenu()) return true;
  if (closeSettingsModal()) return true;
  if (closeSearchDropdown()) return true;
  if (closeNowPlaying()) return true;
  return false;
}

function wireAndroidBackButton() {
  try {
    const appPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (!appPlugin || typeof appPlugin.addListener !== "function") return;
    appPlugin.addListener("backButton", () => {
      // 1) Close topmost modal/overlay/sheet/dropdown, or 2) collapse Now Playing to Mini Player
      if (closeTopmostOverlay()) return;
      // 3) On non-Home view, return to previous view (or Home tab)
      if (navigateBackView()) return;
      // 4) Already on Home: minimize app smoothly without stopping background playback
      if (typeof appPlugin.minimizeApp === "function") {
        try { appPlugin.minimizeApp(); } catch { /* ignore */ }
      }
    });
  } catch {
    // Non-native web browser
  }
}

function wireKeyboardShortcuts() {
  document.addEventListener("keydown", (ev) => {
    // Escape closes topmost overlay in strict priority order
    if (ev.key === "Escape") {
      closeTopmostOverlay();
      return;
    }

    // Focus search with '/' when not typing
    if (ev.key === "/" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !isTypingTarget(ev.target)) {
      ev.preventDefault();
      const searchInput = document.querySelector("#global-search-input");
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
      }
      return;
    }

    if (isTypingTarget(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return;

    // Shift+N / Shift+P for Next / Previous
    if (ev.shiftKey && (ev.key === "N" || ev.key === "n")) {
      ev.preventDefault();
      playNext();
      return;
    }
    if (ev.shiftKey && (ev.key === "P" || ev.key === "p")) {
      ev.preventDefault();
      playPrevious();
      return;
    }

    if (ev.shiftKey) return;

    // Spacebar toggles play/pause only outside interactive controls
    if ((ev.code === "Space" || ev.key === " ") && !ev.repeat && state.currentTrack) {
      if (isInteractiveTarget(ev.target) || isInteractiveTarget(document.activeElement)) return;
      ev.preventDefault();
      togglePlay();
      return;
    }

    const key = ev.key.toLowerCase();
    if (key === "m" && !ev.repeat) {
      toggleMute();
    } else if (key === "j" && state.currentTrack) {
      seekBy(-10);
    } else if (key === "l" && state.currentTrack) {
      seekBy(10);
    }
  });
}

function syncActiveTrackHighlight() {
  const activeId = state.currentTrack ? state.currentTrack.id : "";
  document.querySelectorAll(".media-card[data-track-id], .track-row[data-track-id]").forEach((node) => {
    node.classList.toggle("is-playing", Boolean(activeId && node.dataset.trackId === activeId));
  });
}

function wireSubscribers() {
  subscribe((topic) => {
    handleNowPlayingTopic(topic);
    if (topic === "view" || topic === "library-tab") {
      syncNavigationUI();
    }
    if (topic === "track") {
      syncActiveTrackHighlight();
      return;
    }
    if (topic === "search" || topic === "reactions" || topic === "watch-later" ||
        topic === "playlists" || topic === "artists" || topic === "bootstrap") {
      renderCurrentView();
    }
  });
}

let deferredInstallPrompt = null;

function isStandaloneMode() {
  return Boolean(
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
    window.navigator.standalone === true
  );
}

function wirePwaInstallPrompt() {
  const headerBtn = document.querySelector("#header-install-btn");
  const settingsBtn = document.querySelector("#settings-install-btn");
  const settingsSection = document.querySelector("#settings-install-section");
  const settingsCopy = document.querySelector("#settings-install-copy");

  const syncInstallUI = () => {
    if (isStandaloneMode()) {
      if (headerBtn) headerBtn.hidden = true;
      if (settingsSection) settingsSection.hidden = true;
      return;
    }
    if (headerBtn) headerBtn.hidden = false;
    if (settingsSection) settingsSection.hidden = false;
    if (settingsCopy) {
      settingsCopy.textContent = deferredInstallPrompt
        ? "Akilan Music World is ready to install on your home screen."
        : "Install Akilan Music World on your phone for full-screen playback. If no prompt opens, tap Chrome menu ⋮ → Install app / Add to Home screen.";
    }
  };

  const triggerInstall = async () => {
    if (deferredInstallPrompt) {
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          showToast("Installing Akilan Music World…", "success", 3000);
        }
        deferredInstallPrompt = null;
        syncInstallUI();
        return;
      } catch {
        // Fallback when browser blocks programmatic prompt without direct user gesture
        deferredInstallPrompt = null;
        syncInstallUI();
      }
    }
    showToast("Tap Chrome menu ⋮ → Install app / Add to Home screen.", "info", 5200);
  };

  window.addEventListener("beforeinstallprompt", (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev;
    syncInstallUI();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (headerBtn) headerBtn.hidden = true;
    if (settingsSection) settingsSection.hidden = true;
    showToast("Akilan Music World installed!", "success", 3200);
  });

  headerBtn?.addEventListener("click", triggerInstall);
  settingsBtn?.addEventListener("click", triggerInstall);
  syncInstallUI();
}

async function boot() {
  restoreUiPreferences();
  setMainContainer(document.querySelector("#main-content"));
  initPlaylistPickerModal();
  initSearchUI({ searchCallback: (q) => runSearchQuery(q) });
  initNowPlayingAndSettings();
  wireNavigation();
  wireAndroidBackButton();
  wireKeyboardShortcuts();
  wireSubscribers();
  wirePwaInstallPrompt();
  syncNavigationUI();

  // Hydrate instantly from browser localStorage so history, search history & library work in 0ms
  await migrateLegacyLocalStorage();
  applyBootstrap(localStore.getBootstrapPayload(), normalizeTrack);
  activateView("home");

  try {
    const bootstrap = await api.bootstrap();
    state.backendOnline = true;
    applyBootstrap(bootstrap, normalizeTrack);
    // Refresh Home Feed once bootstrap finishes (picks up local SQLite seed if any + YouTube status)
    if (state.view === "home") activateView("home");
  } catch (err) {
    state.backendOnline = false;
    showToast("Online search temporarily unavailable — saved library & My Music still work.", "info", 4200);
    console.warn("Bootstrap failed:", err.message);
  }

  window.addEventListener("pagehide", () => {
    flushProgressBeacon();
    if (window.PulseLocalLibrary) window.PulseLocalLibrary.dispose();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushProgressBeacon();
  });

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch((error) => {
        console.error("Service worker registration failed:", error);
      });
    });
  }
}

boot();
