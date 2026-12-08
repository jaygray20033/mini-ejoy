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
    "dubbingEnabled",
    "dubVoiceProvider",
    "dubVoiceName",
    "dubDuckVolume",
    "dubRate",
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
    "openrouterModel",
    "selectionTranslate",
    "readingStyle",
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
      dubbingEnabled: $("dubbingEnabled") ? $("dubbingEnabled").checked : false,
      dubVoiceProvider: $("dubVoiceProvider") ? $("dubVoiceProvider").value : "auto",
      dubVoiceName: $("dubVoiceName") ? $("dubVoiceName").value : "Kore",
      dubDuckVolume: $("dubDuckVolume") ? Number($("dubDuckVolume").value) : 0.15,
      dubRate: $("dubRate") ? Number($("dubRate").value) : 1.0,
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
      openrouterModel: $("openrouterModel")
        ? $("openrouterModel").value.trim() || S.DEFAULTS.openrouterModel
        : S.DEFAULTS.openrouterModel,
      selectionTranslate: $("selectionTranslate") ? $("selectionTranslate").checked : true,
      readingStyle: $("readingStyle") ? $("readingStyle").value : "natural",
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
    if ($("dubbingEnabled")) $("dubbingEnabled").checked = !!s.dubbingEnabled;
    if ($("dubVoiceProvider")) $("dubVoiceProvider").value = s.dubVoiceProvider || "auto";
    if ($("dubVoiceName")) $("dubVoiceName").value = s.dubVoiceName || "Kore";
    if ($("dubDuckVolume")) $("dubDuckVolume").value = s.dubDuckVolume != null ? s.dubDuckVolume : 0.15;
    if ($("dubRate")) $("dubRate").value = s.dubRate != null ? s.dubRate : 1.0;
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
    if ($("openrouterModel")) {
      $("openrouterModel").value = s.openrouterModel || S.DEFAULTS.openrouterModel;
    }
    if ($("selectionTranslate")) {
      $("selectionTranslate").checked = s.selectionTranslate !== false;
    }
    if ($("readingStyle")) {
      $("readingStyle").value = s.readingStyle || "natural";
    }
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
    if ($("dubDuckVolumeOut")) {
      $("dubDuckVolumeOut").textContent = Math.round((s.dubDuckVolume ?? 0.15) * 100) + " %";
    }
    if ($("dubRateOut")) {
      $("dubRateOut").textContent = Number(s.dubRate || 1).toFixed(2) + "x";
    }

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
          if (chrome.runtime.lastError) {
            const rawErr = String(chrome.runtime.lastError.message || "");
            const disconnected =
              /context invalidated|receiving end does not exist|message port closed/i.test(rawErr);
            return resolve({
              ok: false,
              disconnected: true,
              error: disconnected
                ? "Trang Cài đặt vừa mất kết nối do extension mới được tải lại — hãy bấm F5 làm mới trang Cài đặt này rồi thử lại!"
                : rawErr || "Không liên lạc được với nền extension (hãy bấm F5 tải lại trang).",
            });
          }
          resolve(res);
        });
      } catch (e) {
        resolve({
          ok: false,
          disconnected: true,
          error:
            "Trang Cài đặt vừa mất kết nối do extension mới được tải lại — hãy bấm F5 làm mới trang Cài đặt này rồi thử lại!",
        });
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
  const FALLBACK_DATALIST_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ];

  function populateModelList(models) {
    const listEl = $("geminiModelsList");
    if (!listEl) return;
    const merged = [...new Set([...(Array.isArray(models) ? models : []), ...FALLBACK_DATALIST_MODELS])];
    listEl.replaceChildren();
    for (const m of merged) {
      const opt = document.createElement("option");
      opt.value = m;
      listEl.appendChild(opt);
    }
  }

  function renderGeminiKeyPool(keysInfo) {
    const wrap = $("geminiKeyPool");
    if (!wrap) return;
    wrap.replaceChildren();
    const list = Array.isArray(keysInfo) ? keysInfo : [];
    if (!list.length) {
      wrap.classList.remove("has-items");
      return;
    }
    wrap.classList.add("has-items");

    for (const item of list) {
      const row = document.createElement("div");
      row.className = "key-item";

      const left = document.createElement("div");
      left.className = "key-left";

      const rank = document.createElement("span");
      rank.className = "key-rank";
      rank.textContent = item.index === 0 ? "★ Chính #1" : `Dự phòng #${item.index + 1}`;
      left.appendChild(rank);

      const code = document.createElement("code");
      code.textContent = item.maskedHint;
      left.appendChild(code);

      const state = document.createElement("span");
      if (item.status === "error") {
        state.className = "key-state error";
        state.textContent = "Lỗi key (đang bỏ qua)";
      } else if (item.status === "cooldown") {
        state.className = "key-state cooldown";
        const mins = Math.max(1, Math.ceil((item.coolingSec || 60) / 60));
        state.textContent = `Tạm nghỉ ~${mins}p (${item.reason === "QUOTA" ? "hết quota 429" : "tạm lỗi"})`;
      } else {
        state.className = "key-state ready";
        state.textContent = "Sẵn sàng";
      }
      left.appendChild(state);

      const actions = document.createElement("div");
      actions.className = "key-actions";

      if (item.index > 0) {
        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "key-mini-btn";
        upBtn.title = "Đưa key này lên làm key chính #1";
        upBtn.textContent = "↑ Ưu tiên #1";
        upBtn.addEventListener("click", async () => {
          const res = await send({ type: "gemini-promote-key", index: item.index });
          if (res && res.ok) {
            await refreshGeminiKeyStatus(false);
            setStatus(`Đã đưa ${item.maskedHint} lên làm key chính #1`, "ok");
          }
        });
        actions.appendChild(upBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "key-mini-btn danger";
      delBtn.title = "Xoá riêng key này khỏi kho";
      delBtn.textContent = "✕";
      delBtn.addEventListener("click", async () => {
        const res = await send({ type: "gemini-remove-key", index: item.index });
        if (res && res.ok) {
          await refreshGeminiKeyStatus(false);
          setStatus(`Đã xoá key ${item.maskedHint}`, "ok");
        }
      });
      actions.appendChild(delBtn);

      row.append(left, actions);
      wrap.appendChild(row);
    }
  }

  async function refreshGeminiKeyStatus(fetchModelsIfHasKey = false) {
    const res = await send({ type: "gemini-key-status" });
    const hint = $("geminiKeyHint");
    const input = $("geminiApiKey");
    if (res && res.ok && res.hasKey) {
      const count = res.count || (Array.isArray(res.keys) ? res.keys.length : 1);
      renderGeminiKeyPool(res.keys || []);
      hint.textContent =
        count > 1
          ? `Đang lưu ${count} key tự xoay vòng dự phòng trong storage.local · Hết quota Key #1 tự nhảy sang Key #2…`
          : `Đang lưu 1 key (${res.maskedHint}) · Bạn có thể dán thêm key khác bấm "+ Thêm key" để dự phòng hết quota.`;
      input.placeholder =
        "Dán thêm 1 hoặc nhiều key dự phòng\n(mỗi dòng 1 key AQ.... hoặc AIza...)";
      if (fetchModelsIfHasKey) {
        const mRes = await send({ type: "gemini-list-models" });
        if (mRes && mRes.ok && Array.isArray(mRes.models) && mRes.models.length) {
          populateModelList(mRes.models);
          const curModel = ($("geminiModel").value || "").trim();
          if ((!curModel || curModel === S.DEFAULTS.geminiModel) && !mRes.models.includes(curModel)) {
            $("geminiModel").value = mRes.models[0];
            queueSave();
          }
        }
      }
    } else {
      renderGeminiKeyPool([]);
      hint.textContent =
        "Chưa lưu key · Hỗ trợ gắn nhiều key AQ.* hoặc AIza* (mỗi dòng 1 key) để tự xoay vòng khi hết hạn mức.";
      input.placeholder =
        "Dán 1 hoặc nhiều key AI Studio\n(mỗi dòng 1 key AQ.... hoặc AIza...)";
    }
  }

  async function saveGeminiKey() {
    const val = $("geminiApiKey").value.trim();
    if (!val) {
      setStatus("Hãy dán ít nhất 1 API key vào ô trước khi bấm + Thêm key", "err");
      return;
    }
    const res = await send({ type: "gemini-add-keys", apiKey: val });
    if (res && res.ok) {
      $("geminiApiKey").value = "";
      await refreshGeminiKeyStatus(true);
      const added = Number(res.addedCount) || 0;
      const total = Number(res.count) || 1;
      setStatus(
        added > 0
          ? `Đã thêm ${added} key mới (tổng kho: ${total} key)`
          : `Key này đã có sẵn trong kho (tổng kho: ${total} key)`,
        "ok"
      );
    } else {
      setStatus((res && res.error) || "Không lưu được Gemini key", "err");
    }
  }

  async function clearGeminiKey() {
    const res = await send({ type: "gemini-save-key", apiKey: "" });
    $("geminiApiKey").value = "";
    $("geminiTestResult").className = "test-out";
    $("geminiTestResult").textContent = "";
    if (res && res.ok) {
      await refreshGeminiKeyStatus(false);
      setStatus("Đã xoá toàn bộ kho Gemini API key", "ok");
    } else if (res && res.error) {
      setStatus(res.error, "err");
    }
  }

  async function loadGeminiModels() {
    const btn = $("loadGeminiModels");
    const box = $("geminiTestResult");
    const typedKey = $("geminiApiKey").value.trim();
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Đang nạp…";
    }
    box.className = "test-out";
    box.textContent = "";

    if (typedKey) {
      const saveRes = await send({ type: "gemini-add-keys", apiKey: typedKey });
      if (!saveRes || !saveRes.ok) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "🔄 Nạp model";
        }
        box.className = "test-out err";
        box.textContent = `✕ ${(saveRes && saveRes.error) || "Không lưu được key để nạp model."}`;
        return;
      }
      $("geminiApiKey").value = "";
      await refreshGeminiKeyStatus(false);
    }

    const res = await send({ type: "gemini-list-models" });
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔄 Nạp model";
    }

    if (res && res.ok && Array.isArray(res.models) && res.models.length) {
      populateModelList(res.models);
      const curModel = ($("geminiModel").value || "").trim();
      let switchedNote = "";
      if (!curModel || !res.models.includes(curModel)) {
        $("geminiModel").value = res.models[0];
        queueSave();
        switchedNote = ` → Đã chọn "${res.models[0]}"`;
      }
      box.className = "test-out ok";
      box.textContent = `✓ Tài khoản có ${res.models.length} model Gemini khả dụng (ưu tiên tốc độ: ${res.models.slice(0, 3).join(", ")})${switchedNote}.`;
    } else {
      box.className = "test-out err";
      box.textContent = `✕ ${(res && res.error) || "Không lấy được danh sách model từ Google AI Studio."}`;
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

    // Nếu người dùng đang dán thêm key trong ô mà chưa bấm + Thêm key, thêm vào kho luôn rồi thử tất cả.
    if (typedKey) {
      const saveRes = await send({ type: "gemini-add-keys", apiKey: typedKey });
      if (!saveRes || !saveRes.ok) {
        btn.disabled = false;
        btn.textContent = "🧪 Thử kho key";
        box.className = "test-out err";
        box.textContent = `✕ ${(saveRes && saveRes.error) || "Không lưu được Gemini key."}`;
        return;
      }
      $("geminiApiKey").value = "";
    }

    const res = await send({
      type: "gemini-test-key",
      model,
    });
    btn.disabled = false;
    btn.textContent = "🧪 Thử kho key";
    await refreshGeminiKeyStatus(false);

    const perKeyLines =
      res && Array.isArray(res.keyResults) && res.keyResults.length > 1
        ? "\n" +
          res.keyResults
            .map((r) =>
              r.ok
                ? `  • Key #${r.index} (${r.maskedHint}): ✓ OK (${r.latencyMs} ms)`
                : `  • Key #${r.index} (${r.maskedHint}): ✕ ${r.error}`
            )
            .join("\n")
        : "";

    if (res && res.ok) {
      if (Array.isArray(res.availableModels) && res.availableModels.length) {
        populateModelList(res.availableModels);
      }
      let modelInfo = res.model;
      if (res.model && res.model !== model) {
        $("geminiModel").value = res.model;
        queueSave();
        modelInfo = `${res.model} · đã tự chuyển từ ${res.autoSwitchedFrom || model}`;
      }
      const poolSummary =
        res.totalKeys > 1
          ? `${res.workingKeys}/${res.totalKeys} key hoạt động tốt · `
          : "";
      box.className = "test-out ok";
      box.textContent = `✓ Kết nối thành công (${poolSummary}${modelInfo} · ${res.latencyMs} ms) — Dịch thử: "${res.sample}"${perKeyLines}`;
    } else {
      if (res && Array.isArray(res.availableModels) && res.availableModels.length) {
        populateModelList(res.availableModels);
      }
      box.className = "test-out err";
      box.textContent = `✕ ${(res && res.error) || "Không kết nối được tới Gemini."}${perKeyLines}`;
    }
  }

  let previewDubAudio = null;
  async function previewDubVoice() {
    const btn = $("previewDubVoice");
    const box = $("dubPreviewResult");
    if (!btn || !box) return;
    if (previewDubAudio) {
      try {
        previewDubAudio.pause();
      } catch (e) {}
      previewDubAudio = null;
    }
    try {
      window.speechSynthesis.cancel();
    } catch (e) {}

    const provider = $("dubVoiceProvider").value || "auto";
    const voice = $("dubVoiceName").value || "Kore";
    const rate = Number($("dubRate").value) || 1.0;
    const sampleText =
      "Xin chào! Bây giờ chúng ta sẽ cấu hình Docker container và viết hàm async await trong dự án thực tế.";

    btn.disabled = true;
    btn.textContent = "⏳ Đang tạo giọng…";
    box.className = "test-out";
    box.textContent = "";

    if (provider === "browser") {
      const voices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
      const preferMale = /^(Charon|Puck|Fenrir)$/i.test(voice);
      const viVoices = voices.filter((v) => /^vi/i.test(v.lang || "") || /vietnam/i.test(v.name || ""));
      viVoices.sort((a, b) => {
        const sc = (v) =>
          (/Natural|Neural/i.test(v.name) ? 100 : /Google/i.test(v.name) ? 80 : 40) +
          (preferMale && /NamMinh|\bMale\b/i.test(v.name) ? 8 : !preferMale && /HoaiMy|\bFemale\b/i.test(v.name) ? 8 : 0);
        return sc(b) - sc(a);
      });
      btn.disabled = false;
      btn.textContent = "🔊 Nghe thử giọng";
      if (viVoices.length) {
        const picked = viVoices[0];
        const u = new SpeechSynthesisUtterance(sampleText);
        u.voice = picked;
        u.lang = picked.lang || "vi-VN";
        u.rate = rate;
        window.speechSynthesis.speak(u);
        box.className = "test-out ok";
        box.textContent = `✓ Đang phát bằng giọng trình duyệt: "${picked.name}" (0 tốn quota API).`;
        return;
      }
    }

    const res = await send({
      type: "dub-synthesize",
      text: sampleText,
      provider: provider === "browser" ? "cloud" : provider,
      voice,
      lang: "vi",
    });

    if (res && res.ok && res.audioDataUrl) {
      btn.disabled = false;
      btn.textContent = "🔊 Nghe thử giọng";
      const audio = new Audio(res.audioDataUrl);
      if ("preservesPitch" in audio) audio.preservesPitch = true;
      audio.playbackRate = rate;
      previewDubAudio = audio;
      audio.play().catch(() => {});
      box.className = "test-out ok";
      box.textContent =
        res.provider === "gemini-tts"
          ? `✓ Đang phát giọng Studio 24kHz "${res.voice}" (${res.model}) — phát âm mượt cả thuật ngữ code!`
          : `✓ Đang phát giọng Cloud TTS tiếng Việt.`;
      return;
    }

    // Chế độ "auto" rơi về giọng Neural của trình duyệt (nếu chưa gắn key Gemini)
    if (res && res.useBrowserNeuralOrCloud) {
      const voices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
      const naturalVi = voices.find(
        (v) => /^vi/i.test(v.lang || "") && /Natural|Neural|Google/i.test(v.name || "")
      );
      if (naturalVi) {
        btn.disabled = false;
        btn.textContent = "🔊 Nghe thử giọng";
        const u = new SpeechSynthesisUtterance(sampleText);
        u.voice = naturalVi;
        u.lang = naturalVi.lang || "vi-VN";
        u.rate = rate;
        window.speechSynthesis.speak(u);
        box.className = "test-out ok";
        box.textContent = `✓ Đang phát giọng Neural tự nhiên sẵn có: "${naturalVi.name}" (bạn có thể gắn thêm Gemini key để mở khoá giọng Studio Kore/Charon 24kHz).`;
        return;
      }
      const cloudFallback = await send({
        type: "dub-synthesize",
        text: sampleText,
        provider: "cloud",
        lang: "vi",
      });
      btn.disabled = false;
      btn.textContent = "🔊 Nghe thử giọng";
      if (cloudFallback && cloudFallback.ok && cloudFallback.audioDataUrl) {
        const audio = new Audio(cloudFallback.audioDataUrl);
        if ("preservesPitch" in audio) audio.preservesPitch = true;
        audio.playbackRate = rate;
        previewDubAudio = audio;
        audio.play().catch(() => {});
        box.className = "test-out ok";
        box.textContent =
          "✓ Đang phát bằng Cloud TTS dự phòng (gợi ý: mở bằng Microsoft Edge để có sẵn giọng HoaiMy/NamMinh Natural miễn phí, hoặc gắn Gemini key để dùng giọng Studio Kore/Charon!).";
        return;
      }
    }

    btn.disabled = false;
    btn.textContent = "🔊 Nghe thử giọng";
    box.className = "test-out err";
    box.textContent = `✕ ${(res && res.error) || "Không phát thử được giọng đọc."}`;
  }

  // --- Kho OpenRouter API key (hỗ trợ model :free & xoay vòng nhiều key) ---
  const FALLBACK_OR_MODELS = [
    "openrouter/free",
    "google/gemma-3-27b-it:free",
    "deepseek/deepseek-chat:free",
    "meta-llama/llama-3.3-70b-instruct:free",
    "qwen/qwen3-32b:free",
    "mistralai/mistral-small-3.1-24b-instruct:free",
  ];

  function populateOpenRouterModelList(models) {
    const listEl = $("openrouterModelsList");
    if (!listEl) return;
    const merged = [...new Set([...(Array.isArray(models) ? models : []), ...FALLBACK_OR_MODELS])];
    listEl.replaceChildren();
    for (const m of merged) {
      const opt = document.createElement("option");
      opt.value = m;
      listEl.appendChild(opt);
    }
  }

  function renderOpenRouterKeyPool(keysInfo) {
    const wrap = $("openrouterKeyPool");
    if (!wrap) return;
    wrap.replaceChildren();
    const list = Array.isArray(keysInfo) ? keysInfo : [];
    if (!list.length) {
      wrap.classList.remove("has-items");
      return;
    }
    wrap.classList.add("has-items");

    for (const item of list) {
      const row = document.createElement("div");
      row.className = "key-item";

      const left = document.createElement("div");
      left.className = "key-left";

      const rank = document.createElement("span");
      rank.className = "key-rank";
      rank.textContent = item.index === 0 ? "★ Chính #1" : `Dự phòng #${item.index + 1}`;
      left.appendChild(rank);

      const code = document.createElement("code");
      code.textContent = item.maskedHint;
      left.appendChild(code);

      const state = document.createElement("span");
      if (item.status === "error") {
        state.className = "key-state error";
        state.textContent =
          item.reason === "CREDITS" ? "Model cần trả phí (hãy chọn :free)" : "Lỗi key (đang bỏ qua)";
      } else if (item.status === "cooldown") {
        state.className = "key-state cooldown";
        const mins = Math.max(1, Math.ceil((item.coolingSec || 60) / 60));
        state.textContent = `Tạm nghỉ ~${mins}p (${item.reason === "QUOTA" ? "hết quota 429" : "tạm lỗi"})`;
      } else {
        state.className = "key-state ready";
        state.textContent = "Sẵn sàng";
      }
      left.appendChild(state);

      const actions = document.createElement("div");
      actions.className = "key-actions";

      if (item.index > 0) {
        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "key-mini-btn";
        upBtn.textContent = "↑ Ưu tiên #1";
        upBtn.addEventListener("click", async () => {
          const res = await send({ type: "openrouter-promote-key", index: item.index });
          if (res && res.ok) {
            await refreshOpenRouterKeyStatus(false);
            setStatus(`Đã đưa ${item.maskedHint} lên làm key OpenRouter chính #1`, "ok");
          }
        });
        actions.appendChild(upBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "key-mini-btn danger";
      delBtn.textContent = "✕";
      delBtn.addEventListener("click", async () => {
        const res = await send({ type: "openrouter-remove-key", index: item.index });
        if (res && res.ok) {
          await refreshOpenRouterKeyStatus(false);
          setStatus(`Đã xoá key OpenRouter ${item.maskedHint}`, "ok");
        }
      });
      actions.appendChild(delBtn);

      row.append(left, actions);
      wrap.appendChild(row);
    }
  }

  async function refreshOpenRouterKeyStatus(fetchModelsIfHasKey = false) {
    if (!$("openrouterKeyHint")) return;
    const res = await send({ type: "openrouter-key-status" });
    const hint = $("openrouterKeyHint");
    const input = $("openrouterApiKey");
    if (res && res.ok && res.hasKey) {
      const count = res.count || (Array.isArray(res.keys) ? res.keys.length : 1);
      renderOpenRouterKeyPool(res.keys || []);
      hint.textContent =
        count > 1
          ? `Đang lưu ${count} key OpenRouter tự xoay vòng dự phòng trong storage.local.`
          : `Đang lưu 1 key OpenRouter (${res.maskedHint}) · Có thể dán thêm key khác để dự phòng hết hạn mức.`;
      input.placeholder = "Dán thêm 1 hoặc nhiều key OpenRouter\n(mỗi dòng 1 key sk-or-v1-...)";
      if (fetchModelsIfHasKey) {
        const mRes = await send({ type: "openrouter-list-models" });
        if (mRes && mRes.ok && Array.isArray(mRes.models) && mRes.models.length) {
          populateOpenRouterModelList(mRes.models);
        }
      }
    } else {
      renderOpenRouterKeyPool([]);
      hint.textContent =
        "Chưa lưu key · Tạo key miễn phí tại openrouter.ai/keys (dạng sk-or-v1-...), dùng với openrouter/free hoặc model :free.";
      input.placeholder = "Dán 1 hoặc nhiều key OpenRouter\n(mỗi dòng 1 key sk-or-v1-...)";
    }
  }

  async function saveOpenRouterKey() {
    const val = $("openrouterApiKey").value.trim();
    if (!val) {
      setStatus("Hãy dán ít nhất 1 OpenRouter key vào ô trước khi bấm + Thêm key", "err");
      return;
    }
    const res = await send({ type: "openrouter-add-keys", apiKey: val });
    if (res && res.ok) {
      $("openrouterApiKey").value = "";
      await refreshOpenRouterKeyStatus(true);
      const added = Number(res.addedCount) || 0;
      const total = Number(res.count) || 1;
      setStatus(
        added > 0
          ? `Đã thêm ${added} key OpenRouter mới (tổng kho: ${total} key)`
          : `Key này đã có sẵn trong kho OpenRouter (${total} key)`,
        "ok"
      );
    } else {
      setStatus((res && res.error) || "Không lưu được OpenRouter key", "err");
    }
  }

  async function clearOpenRouterKey() {
    const res = await send({ type: "openrouter-save-key", apiKey: "" });
    $("openrouterApiKey").value = "";
    $("openrouterTestResult").className = "test-out";
    $("openrouterTestResult").textContent = "";
    if (res && res.ok) {
      await refreshOpenRouterKeyStatus(false);
      setStatus("Đã xoá toàn bộ kho OpenRouter key", "ok");
    }
  }

  async function loadOpenRouterModels() {
    const btn = $("loadOpenRouterModels");
    const box = $("openrouterTestResult");
    const typedKey = $("openrouterApiKey").value.trim();
    btn.disabled = true;
    btn.textContent = "Đang nạp…";
    box.className = "test-out";
    box.textContent = "";

    if (typedKey) {
      const saveRes = await send({ type: "openrouter-add-keys", apiKey: typedKey });
      if (saveRes && saveRes.ok) {
        $("openrouterApiKey").value = "";
        await refreshOpenRouterKeyStatus(false);
      }
    }

    const res = await send({ type: "openrouter-list-models" });
    btn.disabled = false;
    btn.textContent = "🔄 Nạp model Free";

    if (res && res.ok && Array.isArray(res.models) && res.models.length) {
      populateOpenRouterModelList(res.models);
      box.className = "test-out ok";
      box.textContent = `✓ Đã nạp ${res.models.length} model OpenRouter miễn phí (:free) — gợi ý hàng đầu: ${res.models.slice(0, 4).join(", ")}.`;
    } else {
      box.className = "test-out err";
      box.textContent = `✕ ${(res && res.error) || "Không lấy được danh sách model từ OpenRouter."}`;
    }
  }

  async function testOpenRouter() {
    const btn = $("testOpenRouter");
    const box = $("openrouterTestResult");
    const typedKey = $("openrouterApiKey").value.trim();
    const model = ($("openrouterModel").value || "").trim() || S.DEFAULTS.openrouterModel;

    btn.disabled = true;
    btn.textContent = "Đang thử…";
    box.className = "test-out";
    box.textContent = "";

    if (typedKey) {
      const saveRes = await send({ type: "openrouter-add-keys", apiKey: typedKey });
      if (!saveRes || !saveRes.ok) {
        btn.disabled = false;
        btn.textContent = "🧪 Thử OpenRouter";
        box.className = "test-out err";
        box.textContent = `✕ ${(saveRes && saveRes.error) || "Không lưu được OpenRouter key."}`;
        return;
      }
      $("openrouterApiKey").value = "";
    }

    const res = await send({ type: "openrouter-test-key", model });
    btn.disabled = false;
    btn.textContent = "🧪 Thử OpenRouter";
    await refreshOpenRouterKeyStatus(false);

    const perKeyLines =
      res && Array.isArray(res.keyResults) && res.keyResults.length > 1
        ? "\n" +
          res.keyResults
            .map((r) =>
              r.ok
                ? `  • Key #${r.index} (${r.maskedHint}): ✓ OK (${r.model} · ${r.latencyMs} ms)`
                : `  • Key #${r.index} (${r.maskedHint}): ✕ ${r.error}`
            )
            .join("\n")
        : "";

    if (res && res.ok) {
      if (Array.isArray(res.availableModels) && res.availableModels.length) {
        populateOpenRouterModelList(res.availableModels);
      }
      if (res.recommendedModel && res.recommendedModel !== model) {
        $("openrouterModel").value = res.recommendedModel;
        queueSave();
      }
      const poolSummary =
        res.totalKeys > 1 ? `${res.workingKeys}/${res.totalKeys} key hoạt động · ` : "";
      box.className = "test-out ok";
      box.textContent = `✓ OpenRouter kết nối thành công (${poolSummary}${res.model} · ${res.latencyMs} ms) — Dịch thử: "${res.sample}"${perKeyLines}`;
    } else {
      box.className = "test-out err";
      box.textContent = `✕ ${(res && res.error) || "Không kết nối được tới OpenRouter."}${perKeyLines}`;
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
    if ($("loadGeminiModels")) {
      $("loadGeminiModels").addEventListener("click", loadGeminiModels);
    }
    $("testGemini").addEventListener("click", testGemini);

    if ($("previewDubVoice")) {
      $("previewDubVoice").addEventListener("click", previewDubVoice);
    }
    if ($("saveOpenRouterKey")) {
      $("saveOpenRouterKey").addEventListener("click", saveOpenRouterKey);
      $("clearOpenRouterKey").addEventListener("click", clearOpenRouterKey);
      $("loadOpenRouterModels").addEventListener("click", loadOpenRouterModels);
      $("testOpenRouter").addEventListener("click", testOpenRouter);
    }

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
        refreshOpenRouterKeyStatus(),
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

    refreshGeminiKeyStatus(true);
    refreshOpenRouterKeyStatus(true);
    loadGlossary();
    loadSiteRules();
    loadCustomSites();
    refreshCache();
  }

  init();
})();
