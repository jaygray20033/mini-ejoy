(() => {
  const S = window.MiniEjoySettings;
  const KEY = S.STORAGE_KEY;
  const $ = (id) => document.getElementById(id);

  $("ver").textContent = chrome.runtime.getManifest().version;

  let current = S.normalize(null);

  async function loadSettings() {
    try {
      const got = await chrome.storage.sync.get(KEY);
      if (got && got[KEY]) return S.normalize(got[KEY]);
    } catch (e) {}
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got && got[KEY]) return S.normalize(got[KEY]);
    } catch (e) {}
    return S.normalize(null);
  }

  async function savePatch(patch) {
    current = S.normalize({ ...current, ...patch });
    try {
      await chrome.storage.sync.set({ [KEY]: current });
    } catch (e) {
      await chrome.storage.local.set({ [KEY]: current });
    }
  }

  loadSettings().then((s) => {
    current = s;
    if (window.MiniEjoyI18n) {
      window.MiniEjoyI18n.applyTheme(s.theme);
      window.MiniEjoyI18n.applyDomI18n(s.uiLang);
    }
    $("showEnglish").checked = !!s.showEnglish;
    $("showVietnamese").checked = !!s.showVietnamese;
    $("autoPause").checked = !!s.autoPause;
    $("shadowingMode").checked = !!s.shadowingMode;
    $("translateEngine").value = s.translateEngine;
  });

  for (const id of ["showEnglish", "showVietnamese", "autoPause", "shadowingMode"]) {
    $(id).addEventListener("change", () => {
      savePatch({ [id]: $(id).checked });
    });
  }

  $("translateEngine").addEventListener("change", () => {
    savePatch({ translateEngine: $("translateEngine").value });
  });

  chrome.runtime.sendMessage({ type: "vocab-keys" }, (res) => {
    if (chrome.runtime.lastError || !res || !res.ok) return;
    $("vocabCount").textContent = String(res.count || 0);
    $("dueCount").textContent = String(res.dueCount || 0);
    $("bmCount").textContent = String(res.bookmarkCount || 0);
  });

  $("toggleTranscript").addEventListener("click", async () => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && tabs[0].id != null) {
        await chrome.tabs.sendMessage(tabs[0].id, {
          type: "player-command",
          command: "toggle-transcript",
        });
      }
    } catch (e) {}
    window.close();
  });

  $("openVocab").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("vocab/vocab.html") });
    window.close();
  });

  $("openFlashcard").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("vocab/vocab.html#flashcard") });
    window.close();
  });

  $("openOptions").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
})();
