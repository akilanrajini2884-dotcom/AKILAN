(function () {
  const DATABASE_NAME = "pulse-music-library";
  const DATABASE_VERSION = 1;
  const TRACK_STORE = "tracks";
  const AUDIO_STORE = "audio";
  const sessionTracks = new Map();
  const objectUrls = new Map();
  let databasePromise;

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function cleanFilename(fileName) {
    const title = String(fileName || "")
      .replace(/\.[^.]+$/, "")
      .replace(/[_.-]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^\.+|\.+$/g, "")
      .trim();
    return title || "Untitled audio";
  }

  function openDatabase() {
    if (databasePromise) return databasePromise;

    databasePromise = new Promise((resolve, reject) => {
      let idb;
      try {
        idb = window.indexedDB;
      } catch (error) {
        databasePromise = null;
        reject(error || new Error("IndexedDB is unavailable in this browser."));
        return;
      }
      if (!idb) {
        databasePromise = null;
        reject(new Error("IndexedDB is unavailable in this browser."));
        return;
      }

      let request;
      try {
        request = idb.open(DATABASE_NAME, DATABASE_VERSION);
      } catch (error) {
        databasePromise = null;
        reject(error || new Error("Could not open the local music library."));
        return;
      }

      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          if (!database.objectStoreNames.contains(TRACK_STORE)) {
            database.createObjectStore(TRACK_STORE, { keyPath: "localId" });
          }
          if (!database.objectStoreNames.contains(AUDIO_STORE)) {
            database.createObjectStore(AUDIO_STORE, { keyPath: "id" });
          }
        } catch (error) {
          databasePromise = null;
          reject(error || new Error("Could not initialize the local music library."));
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        databasePromise = null;
        reject(request.error || new Error("Could not open the local music library."));
      };
      request.onblocked = () => {
        databasePromise = null;
        reject(new Error("The local music library is blocked by another open tab."));
      };
    });
    return databasePromise;
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("The local music request failed."));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("The local music transaction failed."));
      transaction.onabort = () => reject(transaction.error || new Error("The local music transaction was interrupted."));
    });
  }

  async function addFile(file) {
    if (!file || typeof file.name !== "string") throw new Error("Choose a valid audio file.");
    if (file.type && !file.type.toLowerCase().startsWith("audio/")) {
      throw new Error(`${file.name} is not recognized as an audio file.`);
    }

    const id = makeId();
    const track = {
      id: `local-${id}`,
      localId: id,
      source: "local",
      title: cleanFilename(file.name),
      artist: "",
      album: "",
      artwork: "",
      duration: 0,
      kind: "full",
      fileName: file.name,
      persisted: true,
      createdAt: Date.now()
    };

    try {
      const database = await openDatabase();
      const transaction = database.transaction([TRACK_STORE, AUDIO_STORE], "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore(TRACK_STORE).put(track);
      transaction.objectStore(AUDIO_STORE).put({ id, blob: file });
      await done;
      return { track, persisted: true, warning: "" };
    } catch (error) {
      track.persisted = false;
      sessionTracks.set(id, { track, file });
      return {
        track,
        persisted: false,
        warning: `${track.title} is available only in this tab because it could not be saved for offline use.`
      };
    }
  }

  async function listTracks() {
    let persistentTracks = [];
    let storageAvailable = true;
    let warning = "";
    try {
      const database = await openDatabase();
      const transaction = database.transaction(TRACK_STORE, "readonly");
      const done = transactionDone(transaction);
      const results = await Promise.all([
        requestResult(transaction.objectStore(TRACK_STORE).getAll()),
        done
      ]);
      persistentTracks = results[0];
    } catch (error) {
      storageAvailable = false;
      warning = "Persistent local storage is unavailable. New audio will be kept only until this tab closes.";
      console.warn("Could not load the IndexedDB music library:", error);
    }
    const tracks = [...persistentTracks, ...Array.from(sessionTracks.values(), (entry) => entry.track)]
      .filter((entry) => entry && typeof entry.localId === "string" && typeof entry.title === "string")
      .sort((first, second) => (Number(second.createdAt) || 0) - (Number(first.createdAt) || 0));
    return { tracks, storageAvailable, warning };
  }

  async function getAudioUrl(localId) {
    if (typeof localId !== "string" || !localId) {
      throw new Error("The saved audio file could not be found.");
    }
    if (objectUrls.has(localId)) return objectUrls.get(localId);
    const sessionEntry = sessionTracks.get(localId);
    if (sessionEntry) {
      const url = window.URL.createObjectURL(sessionEntry.file);
      objectUrls.set(localId, url);
      return url;
    }

    let record = null;
    try {
      const database = await openDatabase();
      const transaction = database.transaction(AUDIO_STORE, "readonly");
      const done = transactionDone(transaction);
      const results = await Promise.all([
        requestResult(transaction.objectStore(AUDIO_STORE).get(localId)),
        done
      ]);
      record = results[0];
    } catch (error) {
      throw error || new Error("The saved audio file could not be loaded.");
    }
    if (!record || !record.blob) throw new Error("The saved audio file could not be found.");
    const url = window.URL.createObjectURL(record.blob);
    objectUrls.set(localId, url);
    return url;
  }

  function releaseAudioUrl(localId) {
    const url = objectUrls.get(localId);
    if (!url) return;
    window.URL.revokeObjectURL(url);
    objectUrls.delete(localId);
  }

  async function updateTrack(localId, changes) {
    if (typeof localId !== "string" || !localId) throw new Error("The local track could not be found.");
    const safeChanges = changes && typeof changes === "object" ? changes : {};
    const sessionEntry = sessionTracks.get(localId);
    const title = typeof safeChanges.title === "string" ? safeChanges.title.trim() : "";
    const artist = typeof safeChanges.artist === "string" ? safeChanges.artist.trim() : "";
    if (!title) throw new Error("Track title cannot be empty.");

    if (sessionEntry) {
      sessionEntry.track = { ...sessionEntry.track, title, artist };
      return sessionEntry.track;
    }

    const database = await openDatabase();
    const transaction = database.transaction(TRACK_STORE, "readwrite");
    const done = transactionDone(transaction);
    const store = transaction.objectStore(TRACK_STORE);
    let updated = null;
    const request = store.get(localId);
    request.onsuccess = () => {
      if (!request.result) return;
      updated = { ...request.result, title, artist };
      store.put(updated);
    };
    await done;
    if (!updated) throw new Error("The local track could not be found.");
    return updated;
  }

  async function deleteTrack(localId) {
    releaseAudioUrl(localId);
    const wasSessionOnly = sessionTracks.delete(localId);
    try {
      const database = await openDatabase();
      const transaction = database.transaction([TRACK_STORE, AUDIO_STORE], "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore(TRACK_STORE).delete(localId);
      transaction.objectStore(AUDIO_STORE).delete(localId);
      await done;
    } catch (error) {
      if (!wasSessionOnly) throw error;
    }
  }

  function dispose() {
    for (const localId of Array.from(objectUrls.keys())) releaseAudioUrl(localId);
  }

  window.PulseLocalLibrary = Object.freeze({
    addFile,
    listTracks,
    getAudioUrl,
    releaseAudioUrl,
    updateTrack,
    deleteTrack,
    dispose
  });
})();
