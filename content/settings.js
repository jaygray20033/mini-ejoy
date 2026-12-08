// Nạp/lưu cài đặt và áp vào ME.config để overlay/engine dùng ngay.
// Lưu ở chrome.storage.sync (đồng bộ giữa máy nếu đăng nhập), fallback local.
(() => {
  const ME = window.MiniEjoy;
  const S = window.MiniEjoySettings;
  const listeners = new Set();

  let current = { ...S.DEFAULTS };
  let saveTimer = 0;
  let storageArea = "sync";
  let started = false;

  function applyToConfig() {
    const showOrig = current.showOriginal != null ? !!current.showOriginal : !!current.showEnglish;
    ME.config.sourceLang = current.sourceLang || "en";
    ME.config.targetLang = current.targetLang || "vi";
    ME.config.translateEngine = current.translateEngine;
    ME.config.geminiModel = current.geminiModel;
    ME.config.openrouterModel = current.openrouterModel || "openrouter/free";
    ME.config.selectionTranslate = current.selectionTranslate !== false;
    ME.config.readingStyle = current.readingStyle || "natural";
    ME.config.showOriginal = showOrig;
    ME.config.showEnglish = showOrig;
    ME.config.showVietnamese = current.showVietnamese;
    ME.config.showReading = current.showReading !== false;
    ME.config.hideNativeCaptions = current.hideNativeCaptions;
    ME.config.mergeSubtitles = current.mergeSubtitles;
    ME.config.protectProperNouns = current.protectProperNouns;
    ME.config.wordLookup = current.wordLookup;
    ME.config.autoPause = current.autoPause;
    ME.config.autoResume = current.autoResume;
    ME.config.showControlBar = current.showControlBar;
    ME.config.shadowingMode = current.shadowingMode;
    ME.config.loopCount = current.loopCount;
    ME.config.dubbingEnabled = !!current.dubbingEnabled;
    ME.config.dubVoiceProvider = current.dubVoiceProvider || "auto";
    ME.config.dubVoiceName = current.dubVoiceName || "Kore";
    ME.config.dubDuckVolume = current.dubDuckVolume != null ? current.dubDuckVolume : 0.15;
    ME.config.dubVolume = current.dubVolume != null ? current.dubVolume : 1.0;
    ME.config.dubRate = current.dubRate != null ? current.dubRate : 1.0;
    ME.config.position = current.position;
    ME.config.marginPx = current.marginPx;
    ME.config.viFontSize = current.viFontSize + "px";
    ME.config.enFontSize = current.enFontSize + "px";
    ME.config.viColor = current.viColor;
    ME.config.enColor = current.enColor;
    ME.config.bgOpacity = current.bgOpacity;
    ME.config.viFontWeight = current.viFontWeight;
    ME.config.enFontWeight = current.enFontWeight;
    ME.config.maxWidth = current.maxWidth;
    ME.config.theme = current.theme;
    ME.config.uiLang = current.uiLang;
    ME.config.debug = !!current.debug;
  }

  function notify(meta) {
    for (const fn of listeners) {
      try {
        fn(current, meta);
      } catch (e) {
        ME.warn("settings listener lỗi:", e);
      }
    }
  }

  function getArea() {
    return chrome.storage && chrome.storage[storageArea] ? storageArea : "local";
  }

  async function readStored() {
    let syncOk = false;
    try {
      const got = await chrome.storage.sync.get(S.STORAGE_KEY);
      syncOk = true;
      if (got && got[S.STORAGE_KEY]) {
        storageArea = "sync";
        return got[S.STORAGE_KEY];
      }
    } catch (e) {
      /* thử local bên dưới */
    }
    try {
      const got = await chrome.storage.local.get(S.STORAGE_KEY);
      if (got && got[S.STORAGE_KEY]) {
        // Có dữ liệu local (do trước đó sync lỗi): dùng ngay, lần lưu sau
        // sẽ ghi lên sync nếu sync đọc được.
        storageArea = syncOk ? "sync" : "local";
        return got[S.STORAGE_KEY];
      }
    } catch (e) {
      /* dùng mặc định */
    }
    storageArea = syncOk ? "sync" : "local";
    return null;
  }

  async function writeStored(value) {
    const area = getArea();
    try {
      await chrome.storage[area].set({ [S.STORAGE_KEY]: value });
    } catch (e) {
      // sync đầy/lỗi -> lưu local
      storageArea = "local";
      try {
        await chrome.storage.local.set({ [S.STORAGE_KEY]: value });
      } catch (e2) {
        ME.warn("Không lưu được cài đặt:", e2);
      }
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeStored(current), 250);
  }

  function onStorageChanged(changes, area) {
    if ((area !== "sync" && area !== "local") || !changes[S.STORAGE_KEY]) return;
    const next = S.normalize(changes[S.STORAGE_KEY].newValue);
    const previous = current;
    current = next;
    storageArea = area;
    applyToConfig();
    notify({ source: "storage", previous });
  }

  async function init() {
    const stored = await readStored();
    current = S.normalize(stored);
    applyToConfig();

    if (!started) {
      started = true;
      try {
        chrome.storage.onChanged.addListener(onStorageChanged);
      } catch (e) {
        ME.warn("Không theo dõi được thay đổi cài đặt:", e);
      }
    }
    return current;
  }

  function update(patch) {
    const previous = current;
    current = S.normalize({ ...current, ...patch });
    applyToConfig();
    notify({ source: "local", previous });
    scheduleSave();
    return current;
  }

  function reset() {
    return update(S.DEFAULTS);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  ME.settings = {
    init,
    get: () => current,
    update,
    reset,
    subscribe,
    defaults: S.DEFAULTS,
  };
})();
