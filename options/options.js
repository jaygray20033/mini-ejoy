// Trang cài đặt:
// - Lưu giao diện/công tắc vào chrome.storage.sync (fallback local), xem trước trực tiếp.
// - Quản lý Gemini API key riêng trong chrome.storage.local (qua service worker, không sync, không log) + nút Thử key.
// - Quản lý Glossary (thêm/xoá/lọc/xuất JSON/nhập JSON).
(() => {
  const S = window.MiniEjoySettings;
  const I18N = window.MiniEjoyI18n;
  const KEY = S.STORAGE_KEY;
  const GLOSSARY_KEY = "miniEjoyGlossaryV1";
  const SITE_RULES_KEY = "miniEjoySiteRulesV1";
  const CUSTOM_SITES_KEY = "miniEjoyCustomSitesV1";

  const $ = (id) => document.getElementById(id);
  const FIELDS = [
    "sourceLang",
    "targetLang",
    "showOriginal",
    "showVietnamese",
    "showReading",
    "hideNativeCaptions",
    "wordLookup",
    "autoPause",
    "autoResume",
    "showControlBar",
    "shadowingMode",
    "loopCount",
    "mergeSubtitles",
    "protectProperNouns",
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
    "geminiModel",
    "theme",
    "uiLang",
    "debug",
  ];

  let area = "sync";
  let current = S.normalize(null);
  let glossaryEntries = [];
  let siteRulesMap = {};
  let customSitesList = [];
  let saveTimer = 0;
  let statusTimer = 0;
  let wipeArmed = false;
  let wipeTimer = 0;

  function setStatus(text, kind) {
    const el = $("status");
    el.textContent = text || "";
    el.className = "status" + (kind ? " " + kind : "");
    clearTimeout(statusTimer);
    if (text) {
      statusTimer = setTimeout(() => {
        if (el.textContent === text) el.textContent = "";
      }, 3000);
    }
  }

  function readForm() {
    const showOrig = $("showOriginal").checked;
    return S.sanitizePatch({
      sourceLang: $("sourceLang").value,
      targetLang: $("targetLang").value,
      showOriginal: showOrig,
      showEnglish: showOrig,
      showVietnamese: $("showVietnamese").checked,
      showReading: $("showReading").checked,
      hideNativeCaptions: $("hideNativeCaptions").checked,
      wordLookup: $("wordLookup").checked,
      autoPause: $("autoPause").checked,
      autoResume: $("autoResume").checked,
      showControlBar: $("showControlBar").checked,
      shadowingMode: $("shadowingMode").checked,
      loopCount: Number($("loopCount").value),
      mergeSubtitles: $("mergeSubtitles").checked,
      protectProperNouns: $("protectProperNouns").checked,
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
      geminiModel: $("geminiModel").value.trim() || S.DEFAULTS.geminiModel,
      theme: $("theme").value,
      uiLang: $("uiLang").value,
      debug: $("debug").checked,
    });
  }

  function applyForm(s) {
    const showOrig = s.showOriginal != null ? !!s.showOriginal : !!s.showEnglish;
    $("sourceLang").value = s.sourceLang || "en";
    $("targetLang").value = s.targetLang || "vi";
    $("showOriginal").checked = showOrig;
    $("showVietnamese").checked = !!s.showVietnamese;
    $("showReading").checked = s.showReading !== false;
    $("hideNativeCaptions").checked = !!s.hideNativeCaptions;
    $("wordLookup").checked = !!s.wordLookup;
    $("autoPause").checked = !!s.autoPause;
    $("autoResume").checked = !!s.autoResume;
    $("showControlBar").checked = !!s.showControlBar;
    $("shadowingMode").checked = !!s.shadowingMode;
    $("loopCount").value = s.loopCount;
    $("mergeSubtitles").checked = !!s.mergeSubtitles;
    $("protectProperNouns").checked = !!s.protectProperNouns;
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
    $("geminiModel").value = s.geminiModel || S.DEFAULTS.geminiModel;
    $("theme").value = s.theme || "auto";
    $("uiLang").value = s.uiLang || "vi";
    $("debug").checked = !!s.debug;
    if (I18N) {
      I18N.applyTheme(s.theme);
      I18N.applyDomI18n(s.uiLang);
    }
    updatePreview();
  }

  function updatePreview() {
    const s = { ...current, ...readForm() };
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

    const previewSamples = {
      ja: {
        reading: "にほんご を べんきょう して います · nihongo o benkyou shite imasu",
        orig: "日本語を勉強しています。",
        vi: "Tôi đang học tiếng Nhật.",
      },
      zh: {
        reading: "wǒ men zhèng zài xué xí zhōng wén",
        orig: "我们正在学习中文。",
        vi: "Chúng tôi đang học tiếng Trung.",
      },
      en: {
        reading: "",
        orig: "In South Africa, we eat bunny chow while learning Docker.",
        vi: "Ở Nam Phi, chúng tôi ăn bunny chow trong lúc học Docker.",
      },
    };
    const sample = previewSamples[s.sourceLang] || previewSamples.en;
    $("previewEn").textContent = sample.orig;
    $("previewVi").textContent = sample.vi;
    if ($("previewReading")) {
      $("previewReading").textContent = sample.reading;
      $("previewReading").style.display =
        s.showOriginal && s.showReading && sample.reading ? "block" : "none";
    }

    $("previewEn").style.display = s.showOriginal ? "block" : "none";
    $("previewVi").style.display = s.showVietnamese ? "block" : "none";
    box.style.visibility = s.showOriginal || s.showVietnamese ? "visible" : "hidden";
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
      /* thử local */
    }
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got && got[KEY]) {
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
      area = "local";
      await chrome.storage.local.set({ [KEY]: settings });
    }
  }

  function queueSave() {
    current = S.normalize({ ...current, ...readForm() });
    if (I18N) {
      I18N.applyTheme(current.theme);
      I18N.applyDomI18n(current.uiLang);
    }
    updatePreview();
    setStatus(I18N ? I18N.t("opt.saving", current.uiLang) : "Đang lưu…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await persist(current);
        setStatus(I18N ? I18N.t("opt.saved", current.uiLang) : "Đã lưu", "ok");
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

  // --- Gemini API key (chỉ lưu local qua service worker, không bao giờ log key) ---
  async function refreshGeminiKeyStatus() {
    const res = await send({ type: "gemini-key-status" });
    const hint = $("geminiKeyHint");
    const input = $("geminiApiKey");
    if (res && res.ok && res.hasKey) {
      hint.textContent = `Đã lưu key (${res.maskedHint}) trong storage.local · Không đồng bộ đám mây.`;
      input.placeholder = `Đã lưu (${res.maskedHint}) — nhập mới để thay`;
    } else {
      hint.textContent =
        "Chưa lưu key · Key chỉ lưu cục bộ trong trình duyệt (storage.local), không đồng bộ.";
      input.placeholder = "Nhập AIza...";
    }
  }

  async function saveGeminiKey() {
    const val = $("geminiApiKey").value.trim();
    if (!val) {
      setStatus("Hãy dán API key vào ô trước khi bấm Lưu", "err");
      return;
    }
    const res = await send({ type: "gemini-save-key", apiKey: val });
    $("geminiApiKey").value = "";
    if (res && res.ok) {
      await refreshGeminiKeyStatus();
      setStatus("Đã lưu Gemini API key cục bộ", "ok");
    } else {
      setStatus("Không lưu được Gemini key", "err");
    }
  }

  async function clearGeminiKey() {
    const res = await send({ type: "gemini-save-key", apiKey: "" });
    $("geminiApiKey").value = "";
    $("geminiTestResult").className = "test-out";
    $("geminiTestResult").textContent = "";
    if (res && res.ok) {
      await refreshGeminiKeyStatus();
      setStatus("Đã xoá Gemini API key", "ok");
    }
  }

  async function testGemini() {
    const btn = $("testGemini");
    const box = $("geminiTestResult");
    const typedKey = $("geminiApiKey").value.trim();
    const model = $("geminiModel").value.trim() || S.DEFAULTS.geminiModel;

    btn.disabled = true;
    btn.textContent = "Đang thử…";
    box.className = "test-out";
    box.textContent = "";

    // Nếu người dùng đang gõ key trong ô mà chưa bấm Lưu, lưu luôn rồi thử.
    if (typedKey) {
      await send({ type: "gemini-save-key", apiKey: typedKey });
      $("geminiApiKey").value = "";
      await refreshGeminiKeyStatus();
    }

    const res = await send({
      type: "gemini-test-key",
      model,
    });
    btn.disabled = false;
    btn.textContent = "🧪 Thử key";

    if (res && res.ok) {
      box.className = "test-out ok";
      box.textContent = `✓ Kết nối thành công (${res.model} · ${res.latencyMs} ms) — Dịch thử: "${res.sample}"`;
    } else {
      box.className = "test-out err";
      box.textContent = `✕ ${(res && res.error) || "Không kết nối được tới Gemini."}`;
    }
  }

  // --- Quản lý Glossary ---
  function renderGlossary() {
    const wrap = $("glossaryList");
    const filter = ($("gFilter").value || "").trim().toLowerCase();
    wrap.replaceChildren();

    const filtered = glossaryEntries.filter((e) => {
      if (!filter) return true;
      return (
        e.source.toLowerCase().includes(filter) ||
        (e.target && e.target.toLowerCase().includes(filter)) ||
        (e.scope && e.scope.toLowerCase().includes(filter))
      );
    });

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "g-item";
      empty.style.color = "#6b7280";
      empty.textContent = filter
        ? "Không có thuật ngữ nào khớp bộ lọc."
        : "Chưa có thuật ngữ nào. Hãy thêm ở khung phía trên.";
      wrap.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement("div");
      row.className = "g-item";

      const left = document.createElement("div");
      const badge = document.createElement("span");
      badge.className = "g-badge " + (item.mode === "map" ? "map" : "keep");
      badge.textContent = item.mode === "map" ? "Dịch cố định" : "Giữ nguyên";
      left.appendChild(badge);

      const src = document.createElement("b");
      src.textContent = item.source;
      left.appendChild(src);

      if (item.mode === "map" && item.target) {
        left.appendChild(document.createTextNode(" → " + item.target));
      }
      if (item.scope) {
        const sc = document.createElement("span");
        sc.className = "g-scope";
        sc.textContent = item.scope;
        left.appendChild(sc);
      }
      if (item.langPair) {
        const lp = document.createElement("span");
        lp.className = "g-scope";
        lp.textContent = item.langPair.toUpperCase();
        left.appendChild(lp);
      }

      const del = document.createElement("button");
      del.type = "button";
      del.className = "g-del";
      del.textContent = "Xoá";
      del.addEventListener("click", async () => {
        const res = await send({ type: "glossary-remove", id: item.id });
        if (res && res.ok) {
          glossaryEntries = res.entries || [];
          renderGlossary();
          setStatus(`Đã xoá "${item.source}"`, "ok");
        }
      });

      row.append(left, del);
      wrap.appendChild(row);
    }
  }

  async function loadGlossary() {
    const res = await send({ type: "glossary-get" });
    if (res && res.ok && Array.isArray(res.entries)) {
      glossaryEntries = res.entries;
      renderGlossary();
    }
  }

  async function addGlossaryFromForm() {
    const source = $("gSource").value.trim();
    const mode = $("gMode").value === "map" ? "map" : "keep";
    const target = $("gTarget").value.trim();
    const scope = $("gScope").value.trim();
    const langPair = $("gLangPair") ? $("gLangPair").value : "";

    if (!source) {
      setStatus("Hãy nhập thuật ngữ gốc", "err");
      return;
    }
    if (mode === "map" && !target) {
      setStatus("Hãy nhập bản dịch cố định cho thuật ngữ này", "err");
      return;
    }

    const res = await send({
      type: "glossary-upsert",
      entry: { source, mode, target: mode === "map" ? target : "", scope, langPair },
    });
    if (res && res.ok) {
      glossaryEntries = res.entries || [];
      $("gSource").value = "";
      $("gTarget").value = "";
      renderGlossary();
      setStatus(`Đã lưu thuật ngữ "${source}"`, "ok");
    } else {
      setStatus("Không thêm được thuật ngữ", "err");
    }
  }

  function exportGlossary() {
    const blob = new Blob([JSON.stringify(glossaryEntries, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mini-ejoy-glossary.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importGlossaryFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || "[]"));
        if (!Array.isArray(parsed)) throw new Error("File JSON phải là mảng thuật ngữ");
        const merged = [...glossaryEntries, ...parsed];
        const res = await send({ type: "glossary-save", entries: merged });
        if (res && res.ok) {
          glossaryEntries = res.entries || [];
          renderGlossary();
          setStatus(`Đã nhập glossary (${glossaryEntries.length} mục)`, "ok");
        }
      } catch (e) {
        setStatus("File JSON glossary không hợp lệ", "err");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  // --- Quản lý Quy tắc phụ đề theo trang (Site Rules - Phase 10B) & Trang đã bật (Phase 10D) ---
  function renderSiteRules() {
    const wrap = $("siteRulesList");
    if (!wrap) return;
    wrap.replaceChildren();
    const entries = Object.values(siteRulesMap || {}).sort((a, b) =>
      String(a.host).localeCompare(String(b.host))
    );
    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "g-item";
      empty.style.color = "var(--muted)";
      empty.textContent = "Chưa có quy tắc riêng nào — bạn có thể bấm 🎯 Chọn phụ đề trên Popup khi xem video.";
      wrap.appendChild(empty);
      return;
    }

    for (const rule of entries) {
      const row = document.createElement("div");
      row.className = "g-item";

      const left = document.createElement("div");
      const hostEl = document.createElement("b");
      hostEl.textContent = rule.host;
      left.appendChild(hostEl);
      left.appendChild(document.createTextNode(" → "));
      const codeEl = document.createElement("code");
      codeEl.textContent = rule.selector;
      left.appendChild(codeEl);

      if (rule.sourceLang) {
        const lp = document.createElement("span");
        lp.className = "g-scope";
        lp.textContent = "lang: " + rule.sourceLang;
        left.appendChild(lp);
      }

      const right = document.createElement("div");
      right.style.display = "flex";
      right.style.gap = "6px";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "g-del";
      editBtn.textContent = "✏️ Sửa";
      editBtn.addEventListener("click", () => {
        $("srHost").value = rule.host;
        $("srSelector").value = rule.selector;
        $("srAnchor").value = rule.anchorMode || "above";
        $("srLang").value = rule.sourceLang || "";
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "g-del";
      delBtn.textContent = "Xoá";
      delBtn.addEventListener("click", async () => {
        const res = await send({ type: "site-rules-remove", host: rule.host });
        if (res && res.ok) {
          siteRulesMap = res.rules || {};
          renderSiteRules();
          setStatus(`Đã xoá quy tắc của ${rule.host}`, "ok");
        }
      });

      right.append(editBtn, delBtn);
      row.append(left, right);
      wrap.appendChild(row);
    }
  }

  async function loadSiteRules() {
    const res = await send({ type: "site-rules-get" });
    if (res && res.ok) {
      siteRulesMap = res.rules || {};
      renderSiteRules();
    }
  }

  async function saveSiteRuleFromForm() {
    const host = $("srHost").value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const selector = $("srSelector").value.trim();
    const anchorMode = $("srAnchor").value || "above";
    const sourceLang = $("srLang").value || "";
    if (!host || !selector) {
      setStatus("Hãy nhập đủ tên miền và CSS selector", "err");
      return;
    }
    const existing = siteRulesMap[host.replace(/^www\./, "")] || {};
    const res = await send({
      type: "site-rules-save",
      rule: {
        ...existing,
        host,
        selector,
        anchorMode,
        sourceLang,
        hideNative: existing.hideNative !== false,
      },
    });
    if (res && res.ok) {
      siteRulesMap = res.rules || {};
      $("srHost").value = "";
      $("srSelector").value = "";
      renderSiteRules();
      setStatus(`Đã lưu quy tắc cho ${host}`, "ok");
    }
  }

  function exportSiteRules() {
    const blob = new Blob([JSON.stringify(siteRulesMap, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mini-ejoy-site-rules.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importSiteRulesFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("File JSON quy tắc phải là object theo tên miền");
        }
        const merged = { ...siteRulesMap, ...parsed };
        const res = await send({ type: "site-rules-replace", rules: merged });
        if (res && res.ok) {
          siteRulesMap = res.rules || {};
          renderSiteRules();
          setStatus(`Đã nhập ${Object.keys(siteRulesMap).length} quy tắc trang`, "ok");
        }
      } catch (e) {
        setStatus("File JSON quy tắc trang không hợp lệ", "err");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function renderCustomSites() {
    const wrap = $("customSitesList");
    if (!wrap) return;
    wrap.replaceChildren();
    if (!customSitesList.length) {
      const empty = document.createElement("div");
      empty.className = "g-item";
      empty.style.color = "var(--muted)";
      empty.textContent = "Chưa có trang tự bật thêm nào.";
      wrap.appendChild(empty);
      return;
    }
    for (const origin of customSitesList) {
      const row = document.createElement("div");
      row.className = "g-item";
      const code = document.createElement("code");
      code.textContent = origin;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "g-del";
      btn.textContent = "Gỡ quyền";
      btn.addEventListener("click", async () => {
        const res = await send({ type: "custom-site-remove", origin });
        if (res && res.ok) {
          customSitesList = res.sites || [];
          renderCustomSites();
          setStatus(`Đã gỡ ${origin}`, "ok");
        }
      });
      row.append(code, btn);
      wrap.appendChild(row);
    }
  }

  async function loadCustomSites() {
    const res = await send({ type: "custom-sites-list" });
    if (res && res.ok) {
      customSitesList = res.sites || [];
      renderCustomSites();
    }
  }

  async function addCustomSiteFromForm() {
    let raw = $("csOriginInput").value.trim();
    if (!raw) {
      setStatus("Hãy nhập URL hoặc tên miền cần bật", "err");
      return;
    }
    if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
    try {
      const u = new URL(raw);
      const pattern = `${u.protocol}//${u.hostname}/*`;
      if (chrome.permissions && chrome.permissions.request) {
        const granted = await chrome.permissions.request({ origins: [pattern] });
        if (!granted) {
          setStatus("Bạn đã huỷ cấp quyền truy cập tên miền này", "err");
          return;
        }
      }
      const res = await send({ type: "custom-site-enable", origins: [pattern] });
      if (res && res.ok) {
        customSitesList = res.sites || [];
        $("csOriginInput").value = "";
        renderCustomSites();
        setStatus(`Đã cấp quyền và bật Mini Ejoy cho ${pattern}`, "ok");
      }
    } catch (e) {
      setStatus("Tên miền không hợp lệ", "err");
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
      if (!el) continue;
      el.addEventListener("input", queueSave);
      el.addEventListener("change", queueSave);
    }

    $("openVocab").addEventListener("click", () => {
      chrome.tabs.create({ url: chrome.runtime.getURL("vocab/vocab.html") });
    });

    $("saveGeminiKey").addEventListener("click", saveGeminiKey);
    $("clearGeminiKey").addEventListener("click", clearGeminiKey);
    $("testGemini").addEventListener("click", testGemini);

    $("gMode").addEventListener("change", () => {
      const isMap = $("gMode").value === "map";
      $("gTarget").disabled = !isMap;
      if (!isMap) $("gTarget").value = "";
    });
    $("gAdd").addEventListener("click", addGlossaryFromForm);
    $("gSource").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addGlossaryFromForm();
      }
    });
    $("gFilter").addEventListener("input", renderGlossary);
    $("gExport").addEventListener("click", exportGlossary);
    $("gImportBtn").addEventListener("click", () => $("gImportFile").click());
    $("gImportFile").addEventListener("change", (e) => {
      importGlossaryFile(e.target.files && e.target.files[0]);
      e.target.value = "";
    });

    $("clearCache").addEventListener("click", clearCache);
    $("srSaveBtn").addEventListener("click", saveSiteRuleFromForm);
    $("srExport").addEventListener("click", exportSiteRules);
    $("srImportBtn").addEventListener("click", () => $("srImportFile").click());
    $("srImportFile").addEventListener("change", (e) => {
      importSiteRulesFile(e.target.files && e.target.files[0]);
      e.target.value = "";
    });
    $("csAddBtn").addEventListener("click", addCustomSiteFromForm);
    $("resetDefaults").addEventListener("click", resetDefaults);
    $("wipeAllData").addEventListener("click", async () => {
      const btn = $("wipeAllData");
      if (!wipeArmed) {
        wipeArmed = true;
        btn.textContent = I18N
          ? I18N.t("opt.wipeConfirm", current.uiLang)
          : "Bấm lần nữa để xác nhận xoá sạch!";
        clearTimeout(wipeTimer);
        wipeTimer = setTimeout(() => {
          wipeArmed = false;
          btn.textContent = I18N
            ? I18N.t("opt.wipeAll", current.uiLang)
            : "Xoá toàn bộ dữ liệu";
        }, 4500);
        return;
      }

      wipeArmed = false;
      clearTimeout(wipeTimer);
      btn.disabled = true;
      const res = await send({ type: "wipe-all-data" });
      btn.disabled = false;
      current = S.normalize(null);
      applyForm(current);
      await persist(current);
      await Promise.all([
        refreshGeminiKeyStatus(),
        loadGlossary(),
        loadSiteRules(),
        loadCustomSites(),
        refreshCache(),
      ]);
      setStatus(
        res && res.ok
          ? I18N
            ? I18N.t("opt.wipedOk", current.uiLang)
            : "Đã xoá toàn bộ dữ liệu và khôi phục mặc định."
          : "Không xoá hết được dữ liệu.",
        res && res.ok ? "ok" : "err"
      );
    });

    chrome.storage.onChanged.addListener((changes, name) => {
      if (name === "local" && changes[GLOSSARY_KEY]) {
        glossaryEntries = changes[GLOSSARY_KEY].newValue || [];
        renderGlossary();
      }
      if (name === "local" && changes[SITE_RULES_KEY]) {
        siteRulesMap = changes[SITE_RULES_KEY].newValue || {};
        renderSiteRules();
      }
      if (name === "local" && changes[CUSTOM_SITES_KEY]) {
        customSitesList = changes[CUSTOM_SITES_KEY].newValue || [];
        renderCustomSites();
      }
      if ((name !== "sync" && name !== "local") || !changes[KEY]) return;
      const next = S.normalize(changes[KEY].newValue);
      if (JSON.stringify(next) === JSON.stringify(current)) return;
      area = name;
      current = next;
      applyForm(next);
    });

    refreshGeminiKeyStatus();
    loadGlossary();
    loadSiteRules();
    loadCustomSites();
    refreshCache();
  }

  init();
})();
