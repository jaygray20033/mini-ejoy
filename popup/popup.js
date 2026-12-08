(() => {
  const S = window.MiniEjoySettings;
  const KEY = S.STORAGE_KEY;
  const BUILTIN_HOST_RE =
    /(^|\.)(udemy\.com|udemybusiness\.com|coursera\.org|youtube\.com|bilibili\.com)$/i;
  const DUB_HOST_RE =
    /(^|\.)(udemy\.com|udemybusiness\.com|coursera\.org|youtube\.com)$/i;
  const $ = (id) => document.getElementById(id);

  $("ver").textContent = chrome.runtime.getManifest().version;

  let current = S.normalize(null);
  let activeTab = null;

  function showPopMsg(text) {
    const el = $("popMsg");
    if (el) el.textContent = text || "";
  }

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

  async function sendTabCommand(command, closeAfter = true) {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (tab && tab.id != null) {
        const res = await chrome.tabs.sendMessage(tab.id, {
          type: "player-command",
          command,
        });
        if (closeAfter) window.close();
        return res;
      }
    } catch (e) {
      showPopMsg("Hãy bấm Bật trên trang này hoặc F5 lại tab video trước.");
      return null;
    }
    if (closeAfter) window.close();
    return null;
  }

  async function initSiteStatus() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tabs && tabs[0];
      if (!activeTab || !activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
        $("siteBox").style.display = "none";
        return;
      }
      const u = new URL(activeTab.url);
      const originPattern = `${u.protocol}//${u.hostname}/*`;
      $("siteHostLabel").textContent = u.hostname;
      if ($("dubbingRow")) {
        $("dubbingRow").style.display = DUB_HOST_RE.test(u.hostname) ? "flex" : "none";
      }

      if (BUILTIN_HOST_RE.test(u.hostname)) {
        $("siteBadge").textContent = "✓ Hỗ trợ sẵn";
        $("enableSiteBtn").style.display = "none";
        return;
      }

      chrome.runtime.sendMessage({ type: "custom-sites-list" }, (res) => {
        const list = (res && res.sites) || [];
        if (list.includes(originPattern)) {
          $("siteBadge").textContent = "✓ Đã bật";
          $("enableSiteBtn").style.display = "none";
        } else {
          $("siteBadge").textContent = "Chưa bật";
          $("siteBadge").style.color = "#f59e0b";
          $("enableSiteBtn").style.display = "block";
        }
      });

      $("enableSiteBtn").onclick = async () => {
        try {
          const granted = await chrome.permissions.request({ origins: [originPattern] });
          if (!granted) {
            showPopMsg("Bạn đã huỷ cấp quyền cho trang này.");
            return;
          }
          chrome.runtime.sendMessage(
            {
              type: "custom-site-enable",
              origins: [originPattern],
              tabId: activeTab.id,
            },
            (res) => {
              if (res && res.ok) {
                $("siteBadge").textContent = "✓ Đã bật ngay!";
                $("siteBadge").style.color = "";
                $("enableSiteBtn").style.display = "none";
                showPopMsg("✓ Đã kích hoạt Mini Ejoy trên " + u.hostname);
              }
            }
          );
        } catch (e) {
          showPopMsg("Không xin được quyền cho trang này.");
        }
      };
    } catch (e) {
      $("siteBox").style.display = "none";
    }
  }

  loadSettings().then((s) => {
    current = s;
    if (window.MiniEjoyI18n) {
      window.MiniEjoyI18n.applyTheme(s.theme);
      window.MiniEjoyI18n.applyDomI18n(s.uiLang);
    }
    $("sourceLang").value = s.sourceLang || "en";
    $("showOriginal").checked = s.showOriginal != null ? !!s.showOriginal : !!s.showEnglish;
    $("showVietnamese").checked = !!s.showVietnamese;
    $("showReading").checked = s.showReading !== false;
    if ($("dubbingEnabled")) $("dubbingEnabled").checked = !!s.dubbingEnabled;
    $("autoPause").checked = !!s.autoPause;
    $("shadowingMode").checked = !!s.shadowingMode;
    $("translateEngine").value = s.translateEngine;
  });

  initSiteStatus();

  $("showOriginal").addEventListener("change", () => {
    const val = $("showOriginal").checked;
    savePatch({ showOriginal: val, showEnglish: val });
  });

  for (const id of ["showVietnamese", "showReading", "dubbingEnabled", "autoPause", "shadowingMode"]) {
    if (!$(id)) continue;
    $(id).addEventListener("change", () => {
      savePatch({ [id]: $(id).checked });
    });
  }

  $("sourceLang").addEventListener("change", () => {
    savePatch({ sourceLang: $("sourceLang").value });
  });

  $("translateEngine").addEventListener("change", () => {
    savePatch({ translateEngine: $("translateEngine").value });
  });

  chrome.runtime.sendMessage({ type: "vocab-keys" }, (res) => {
    if (chrome.runtime.lastError || !res || !res.ok) return;
    $("vocabCount").textContent = String(res.count || 0);
    $("dueCount").textContent = String(res.dueCount || 0);
    $("bmCount").textContent = String(res.bookmarkCount || 0);
  });

  async function triggerReadingAction(action) {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || tab.id == null) {
        showPopMsg("Không tìm thấy tab đang mở.");
        return;
      }
      chrome.runtime.sendMessage(
        {
          type: "trigger-reading-in-tab",
          tabId: tab.id,
          action,
        },
        (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            showPopMsg((res && res.error) || "Không kích hoạt được trên trang hệ thống này.");
            return;
          }
          window.close();
        }
      );
    } catch (e) {
      showPopMsg("Không gửi được lệnh tới trang.");
    }
  }

  $("translateSelectionBtn").addEventListener("click", () =>
    triggerReadingAction("translate-selection")
  );
  $("translateArticleBtn").addEventListener("click", () =>
    triggerReadingAction("translate-article")
  );

  $("pickSubtitle").addEventListener("click", () => sendTabCommand("start-picker", true));
  $("loadSrt").addEventListener("click", () => sendTabCommand("open-subtitle-file", true));
  $("toggleDebugHud").addEventListener("click", () => sendTabCommand("toggle-debug-hud", true));
  $("copyReport").addEventListener("click", async () => {
    const res = await sendTabCommand("copy-page-report", false);
    if (res && res.json && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(res.json);
      } catch (e) {}
    }
    showPopMsg("📋 Đã sao chép báo cáo trang vào Clipboard!");
  });

  $("toggleTranscript").addEventListener("click", () => sendTabCommand("toggle-transcript", true));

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
