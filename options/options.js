// Trang cài đặt: đọc/ghi chrome.storage.sync (fallback local), xem trước trực tiếp,
// xem dung lượng cache dịch và xoá cache.
(() => {
  const S = window.MiniEjoySettings;
  const KEY = S.STORAGE_KEY;

  const $ = (id) => document.getElementById(id);
  const FIELDS = [
    "showEnglish",
    "showVietnamese",
    "hideNativeCaptions",
    "position",
    "marginPx",
    "viFontSize",
    "enFontSize",
    "viColor",
    "enColor",
    "viFontWeight",
    "enFontWeight",
    "bgOpacity",
    "maxWidth",
    "translateEngine",
  ];

  let area = "sync";
  let current = S.normalize(null);
  let saveTimer = 0;
  let statusTimer = 0;

  function setStatus(text, kind) {
    const el = $("status");
    el.textContent = text || "";
    el.className = "status" + (kind ? " " + kind : "");
    clearTimeout(statusTimer);
    if (text) {
      statusTimer = setTimeout(() => {
        if (el.textContent === text) el.textContent = "";
      }, 2500);
    }
  }

  function readForm() {
    return S.sanitizePatch({
      showEnglish: $("showEnglish").checked,
      showVietnamese: $("showVietnamese").checked,
      hideNativeCaptions: $("hideNativeCaptions").checked,
      position: $("position").value,
      marginPx: Number($("marginPx").value),
      viFontSize: Number($("viFontSize").value),
      enFontSize: Number($("enFontSize").value),
      viColor: $("viColor").value,
      enColor: $("enColor").value,
      viFontWeight: Number($("viFontWeight").value),
      enFontWeight: Number($("enFontWeight").value),
      bgOpacity: Number($("bgOpacity").value),
      maxWidth: Number($("maxWidth").value),
      translateEngine: $("translateEngine").value,
    });
  }

  function applyForm(s) {
    $("showEnglish").checked = !!s.showEnglish;
    $("showVietnamese").checked = !!s.showVietnamese;
    $("hideNativeCaptions").checked = !!s.hideNativeCaptions;
    $("position").value = s.position;
    $("marginPx").value = s.marginPx;
    $("viFontSize").value = s.viFontSize;
    $("enFontSize").value = s.enFontSize;
    $("viColor").value = s.viColor;
    $("enColor").value = s.enColor;
    $("viFontWeight").value = String(s.viFontWeight);
    $("enFontWeight").value = String(s.enFontWeight);
    $("bgOpacity").value = s.bgOpacity;
    $("maxWidth").value = s.maxWidth;
    $("translateEngine").value = s.translateEngine;
    updatePreview();
  }

  function updatePreview() {
    const s = readForm();
    $("marginPxOut").textContent = s.marginPx + " px";
    $("viFontSizeOut").textContent = s.viFontSize + " px";
    $("enFontSizeOut").textContent = s.enFontSize + " px";
    $("bgOpacityOut").textContent = Math.round(s.bgOpacity * 100) + " %";
    $("maxWidthOut").textContent = s.maxWidth + " px";

    const box = $("previewBox");
    box.dataset.position = s.position;
    box.style.setProperty("--pv-vi-size", s.viFontSize + "px");
    box.style.setProperty("--pv-en-size", s.enFontSize + "px");
    box.style.setProperty("--pv-vi-color", s.viColor);
    box.style.setProperty("--pv-en-color", s.enColor);
    box.style.setProperty("--pv-vi-weight", String(s.viFontWeight));
    box.style.setProperty("--pv-en-weight", String(s.enFontWeight));
    box.style.setProperty("--pv-bg-alpha", String(s.bgOpacity));
    box.style.setProperty("--pv-max-width", s.maxWidth + "px");

    $("previewEn").style.display = s.showEnglish ? "block" : "none";
    $("previewVi").style.display = s.showVietnamese ? "block" : "none";
    box.style.visibility = s.showEnglish || s.showVietnamese ? "visible" : "hidden";
  }

  async function loadStored() {
    let syncOk = false;
    try {
      const got = await chrome.storage.sync.get(KEY);
      syncOk = true;
      if (got && got[KEY]) {
        area = "sync";
        return S.normalize(got[KEY]);
      }
    } catch (e) {
      /* thử local bên dưới */
    }
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got && got[KEY]) {
        // Dữ liệu local cũ (sync từng lỗi): dùng ngay, lần lưu sau ghi lên sync.
        area = syncOk ? "sync" : "local";
        return S.normalize(got[KEY]);
      }
    } catch (e) {
      /* dùng mặc định */
    }
    area = syncOk ? "sync" : "local";
    return S.normalize(null);
  }

  async function persist(settings) {
    const target = area === "local" ? "local" : "sync";
    try {
      await chrome.storage[target].set({ [KEY]: settings });
    } catch (e) {
      // sync đầy/lỗi -> chuyển sang local
      area = "local";
      await chrome.storage.local.set({ [KEY]: settings });
    }
  }

  function queueSave() {
    current = S.normalize({ ...current, ...readForm() });
    updatePreview();
    setStatus("Đang lưu…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await persist(current);
        setStatus("Đã lưu", "ok");
      } catch (e) {
        setStatus("Không lưu được cài đặt", "err");
      }
    }, 300);
  }

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }

  async function refreshCache() {
    const info = $("cacheInfo");
    const res = await send({ type: "cache-stats" });
    if (res && res.ok) {
      info.textContent = `${res.count}/${res.max} mục · ${formatBytes(res.bytes)}`;
    } else {
      info.textContent = "Không đọc được cache (thử tải lại trang này).";
    }
  }

  async function clearCache() {
    const btn = $("clearCache");
    btn.disabled = true;
    btn.textContent = "Đang xoá…";
    const res = await send({ type: "clear-translate-cache" });
    btn.disabled = false;
    btn.textContent = "Xoá cache";
    if (res && res.ok) {
      setStatus("Đã xoá cache bản dịch", "ok");
      refreshCache();
    } else {
      setStatus("Không xoá được cache", "err");
    }
  }

  async function resetDefaults() {
    current = S.normalize(null);
    applyForm(current);
    setStatus("Đang lưu…");
    try {
      await persist(current);
      setStatus("Đã khôi phục mặc định", "ok");
    } catch (e) {
      setStatus("Không lưu được cài đặt", "err");
    }
  }

  function init() {
    $("ver").textContent = chrome.runtime.getManifest().version;

    loadStored().then((settings) => {
      current = settings;
      applyForm(settings);
    });

    for (const id of FIELDS) {
      const el = $(id);
      el.addEventListener("input", queueSave);
      el.addEventListener("change", queueSave);
    }

    $("clearCache").addEventListener("click", clearCache);
    $("resetDefaults").addEventListener("click", resetDefaults);

    // Cài đặt có thể đổi từ tab khác / đồng bộ tài khoản.
    chrome.storage.onChanged.addListener((changes, name) => {
      if ((name !== "sync" && name !== "local") || !changes[KEY]) return;
      const next = S.normalize(changes[KEY].newValue);
      if (JSON.stringify(next) === JSON.stringify(current)) return;
      area = name;
      current = next;
      applyForm(next);
    });

    refreshCache();
  }

  init();
})();
