// Chức năng Dịch đoạn bôi đen & Dịch song ngữ cả bài đọc (Reading / Article Translator):
// - Chạy tự động trên Coursera, Udemy, YouTube, Bilibili, các trang đã bật VÀ chạy tức thì trên MỌI trang web
//   khác khi người dùng bấm chuột phải ("Dịch đoạn bôi đen" / "Dịch song ngữ cả bài viết") hoặc bấm từ Popup.
// - Giao diện đóng gói trong Shadow DOM độc lập (#mini-ejoy-reading-host), kéo thả tự do, hỗ trợ Sáng/Tối.
// - Dịch cả bài đọc (Immersive Bilingual Mode): chèn bản dịch ngay dưới từng đoạn văn/tiêu đề mà KHÔNG đụng vào khối <pre>/<code>.

(() => {
  if (window.__miniEjoyReadingTranslator) return;

  const S = window.MiniEjoySettings;
  const STORAGE_KEY = (S && S.STORAGE_KEY) || "miniEjoySettingsV1";
  const ARTICLE_STYLE_ID = "mini-ejoy-article-bilingual-style";
  const BILINGUAL_CLASS = "mini-ejoy-bilingual-block";
  const BATCH_SIZE = 5;
  const MAX_ARTICLE_BLOCKS = 160;

  let localSettings = S
    ? S.normalize(null)
    : {
        sourceLang: "auto",
        targetLang: "vi",
        translateEngine: "auto",
        geminiModel: "gemini-2.5-flash",
        openrouterModel: "openrouter/free",
        selectionTranslate: true,
        readingStyle: "natural",
        theme: "auto",
      };

  let hostEl = null;
  let shadow = null;
  let chipEl = null;
  let cardEl = null;
  let barEl = null;

  let pendingSelection = null; // { text, rect, context }
  let activeSelectionData = null;
  let selectionTimer = 0;
  let dragState = null;
  let cardPos = null; // { left, top }

  let articleRunId = 0;
  let articleActive = false;
  let articleHidden = false;

  async function loadSettings() {
    if (window.MiniEjoy && window.MiniEjoy.config) {
      const c = window.MiniEjoy.config;
      localSettings = {
        ...localSettings,
        sourceLang: c.sourceLang || "auto",
        targetLang: c.targetLang || "vi",
        translateEngine: c.translateEngine || "auto",
        geminiModel: c.geminiModel || "gemini-2.5-flash",
        openrouterModel: c.openrouterModel || "openrouter/free",
        selectionTranslate: c.selectionTranslate !== false,
        readingStyle: c.readingStyle || "natural",
        theme: c.theme || "auto",
      };
      return localSettings;
    }
    try {
      const gotSync = await chrome.storage.sync.get(STORAGE_KEY);
      if (gotSync && gotSync[STORAGE_KEY]) {
        localSettings = S ? S.normalize(gotSync[STORAGE_KEY]) : { ...localSettings, ...gotSync[STORAGE_KEY] };
        return localSettings;
      }
    } catch (e) {}
    try {
      const gotLocal = await chrome.storage.local.get(STORAGE_KEY);
      if (gotLocal && gotLocal[STORAGE_KEY]) {
        localSettings = S ? S.normalize(gotLocal[STORAGE_KEY]) : { ...localSettings, ...gotLocal[STORAGE_KEY] };
      }
    } catch (e) {}
    return localSettings;
  }

  try {
    if (chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if ((area === "sync" || area === "local") && changes[STORAGE_KEY] && changes[STORAGE_KEY].newValue) {
          localSettings = S
            ? S.normalize(changes[STORAGE_KEY].newValue)
            : { ...localSettings, ...changes[STORAGE_KEY].newValue };
          applyHostTheme();
        }
      });
    }
  } catch (e) {}

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) {
            return resolve({
              ok: false,
              error: "Mất kết nối với nền extension — hãy bấm F5 tải lại trang web này rồi thử lại.",
            });
          }
          resolve(res || { ok: false, error: "Không nhận được phản hồi." });
        });
      } catch (e) {
        resolve({
          ok: false,
          error: "Extension vừa được cập nhật — hãy bấm F5 tải lại trang web này rồi thử lại.",
        });
      }
    });
  }

  function isEditableOrInternal(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !el.closest) return false;
    if (
      el.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], #mini-ejoy-root, #mini-ejoy-reading-host, .mini-ejoy-bilingual-block'
      )
    ) {
      return true;
    }
    return false;
  }

  function cleanText(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function detectCourseScope() {
    const host = (location.hostname || "").replace(/^www\./i, "").toLowerCase();
    const path = location.pathname || "";
    if (host.includes("udemy")) {
      const m = path.match(/\/course\/([^/?#]+)/i);
      if (m) return `udemy:${m[1].toLowerCase()}`;
    }
    if (host.includes("coursera.org")) {
      const m = path.match(/\/learn\/([^/?#]+)/i);
      if (m) return `coursera:${m[1].toLowerCase()}`;
    }
    return host;
  }

  function extractPageContext(anchorNode) {
    const el = anchorNode && (anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement);

    const courseEl = document.querySelector(
      '[data-purpose="course-header-title"], [data-e2e="course-name"], .rc-BannerBreadcrumbs a, nav[aria-label*="Breadcrumb" i] a'
    );
    const courseTitle = courseEl ? cleanText(courseEl.textContent).slice(0, 120) : "";

    const articleTitleEl = document.querySelector(
      '.rc-CML h1, [data-testid="cml-viewer"] h1, [data-purpose="article-title"], article h1, main h1, h1'
    );
    const pageTitle = cleanText(
      (articleTitleEl && articleTitleEl.textContent) || document.title || ""
    ).slice(0, 150);

    let sectionHeading = "";
    let surroundingBefore = "";
    let surroundingAfter = "";

    if (el && el.closest) {
      const block = el.closest("p, li, blockquote, section, article, div");
      if (block) {
        // Tìm tiêu đề mục gần nhất phía trên
        let cur = block;
        while (cur && cur !== document.body && !sectionHeading) {
          let prev = cur.previousElementSibling;
          while (prev) {
            if (/^H[1-4]$/.test(prev.tagName)) {
              sectionHeading = cleanText(prev.textContent).slice(0, 120);
              break;
            }
            prev = prev.previousElementSibling;
          }
          cur = cur.parentElement;
        }

        // Lấy đoạn liền trước & liền sau để AI hiểu đại từ & mạch văn
        let prevP = block.previousElementSibling;
        while (prevP && (prevP.classList.contains(BILINGUAL_CLASS) || /^PRE|CODE|NAV$/i.test(prevP.tagName))) {
          prevP = prevP.previousElementSibling;
        }
        if (prevP) surroundingBefore = cleanText(prevP.textContent).slice(-320);

        let nextP = block.nextElementSibling;
        while (nextP && (nextP.classList.contains(BILINGUAL_CLASS) || /^PRE|CODE|NAV$/i.test(nextP.tagName))) {
          nextP = nextP.nextElementSibling;
        }
        if (nextP) surroundingAfter = cleanText(nextP.textContent).slice(0, 320);
      }
    }

    return {
      courseTitle,
      pageTitle,
      sectionHeading,
      surroundingBefore,
      surroundingAfter,
      courseScope: detectCourseScope(),
    };
  }

  function applyHostTheme() {
    if (!hostEl) return;
    const t = localSettings.theme || "auto";
    const isDark =
      t === "dark" ||
      (t === "auto" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    hostEl.setAttribute("data-theme", isDark ? "dark" : "light");
  }

  function ensureShadowUi() {
    if (hostEl && hostEl.isConnected && shadow) return;
    hostEl = document.getElementById("mini-ejoy-reading-host");
    if (hostEl) hostEl.remove();

    hostEl = document.createElement("div");
    hostEl.id = "mini-ejoy-reading-host";
    hostEl.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483645;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;";
    shadow = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        --bg: #ffffff;
        --soft: #f6f7fb;
        --text: #1b2030;
        --muted: #646d82;
        --line: #e4e7f0;
        --brand: #6a4cff;
        --brand-soft: rgba(106, 76, 255, 0.12);
        --ok: #0f8a4b;
        --err: #c9352b;
        --shadow: 0 16px 42px rgba(15, 20, 38, 0.22);
      }
      :host([data-theme="dark"]) {
        --bg: #181c2c;
        --soft: #21263b;
        --text: #eef1f8;
        --muted: #9aa3ba;
        --line: #2e3550;
        --brand: #8e77ff;
        --brand-soft: rgba(142, 119, 255, 0.18);
        --ok: #34d399;
        --err: #f87171;
        --shadow: 0 18px 46px rgba(0, 0, 0, 0.55);
      }
      * { box-sizing: border-box; }
      .sel-chip {
        position: fixed; pointer-events: auto; display: none; align-items: center; gap: 5px;
        background: linear-gradient(135deg, #6a4cff, #5236e8); color: #fff;
        border: 1px solid rgba(255,255,255,.25); border-radius: 999px;
        padding: 5px 11px; font-size: 12.5px; font-weight: 600; cursor: pointer;
        box-shadow: 0 6px 18px rgba(82, 54, 232, 0.38); user-select: none;
        transition: transform .12s ease, filter .12s ease;
      }
      .sel-chip:hover { transform: translateY(-1px); filter: brightness(1.06); }

      .card {
        position: fixed; pointer-events: auto; display: none; flex-direction: column;
        width: min(540px, calc(100vw - 24px)); max-height: min(78vh, 640px);
        background: var(--bg); color: var(--text); border: 1px solid var(--line);
        border-radius: 14px; box-shadow: var(--shadow); overflow: hidden;
      }
      .card-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 13px; background: var(--soft); border-bottom: 1px solid var(--line);
        cursor: grab; user-select: none;
      }
      .card-head:active { cursor: grabbing; }
      .head-left { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13.5px; }
      .badge {
        font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 999px;
        background: var(--brand-soft); color: var(--brand);
      }
      .head-right { display: flex; align-items: center; gap: 6px; }
      select, button {
        font: inherit; font-size: 12px; border-radius: 7px; border: 1px solid var(--line);
        background: var(--bg); color: var(--text); padding: 4px 8px; cursor: pointer;
      }
      button:hover { filter: brightness(.96); }
      button.primary { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 600; }
      .close-btn { font-weight: 700; padding: 3px 8px; border-radius: 7px; }
      .ctx-line {
        padding: 6px 13px; font-size: 11.5px; color: var(--muted);
        border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .card-body {
        padding: 13px 15px; overflow-y: auto; font-size: 14.5px; line-height: 1.62;
        display: flex; flex-direction: column; gap: 10px;
      }
      .para { margin: 0; white-space: pre-wrap; }
      .summary-box {
        padding: 8px 11px; border-radius: 9px; background: var(--brand-soft);
        font-size: 13px; line-height: 1.48;
      }
      .terms-wrap {
        border-top: 1px dashed var(--line); padding-top: 9px; display: flex; flex-direction: column; gap: 6px;
      }
      .terms-title { font-size: 12px; font-weight: 700; color: var(--muted); }
      .term-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 5px 8px; border-radius: 8px; background: var(--soft); font-size: 12.5px;
      }
      .term-actions { display: flex; gap: 4px; flex-shrink: 0; }
      .mini-btn { padding: 2px 7px; font-size: 11.5px; }
      .tip-note { font-size: 12px; color: var(--muted); font-style: italic; }
      .err-box { color: var(--err); font-size: 13.5px; }
      .card-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
        padding: 9px 13px; border-top: 1px solid var(--line); background: var(--soft);
      }
      .foot-left, .foot-right { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }

      .art-bar {
        position: fixed; right: 18px; bottom: 18px; pointer-events: auto; display: none;
        align-items: center; gap: 8px; flex-wrap: wrap;
        padding: 8px 12px; border-radius: 999px; background: var(--bg); color: var(--text);
        border: 1px solid var(--line); box-shadow: var(--shadow); font-size: 12.5px;
      }
      .art-status { font-weight: 600; }
    `;

    chipEl = document.createElement("button");
    chipEl.type = "button";
    chipEl.className = "sel-chip";
    chipEl.textContent = "📖 Dịch ngữ cảnh";
    chipEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    chipEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (pendingSelection && pendingSelection.text) {
        const data = pendingSelection;
        hideChip();
        openSelectionCard(data);
      }
    });

    cardEl = document.createElement("div");
    cardEl.className = "card";
    cardEl.innerHTML = `
      <div class="card-head" id="meReadHead">
        <div class="head-left">
          <span>📖 Dịch theo ngữ cảnh</span>
          <span class="badge" id="meReadProvider">AI</span>
        </div>
        <div class="head-right">
          <select id="meReadStyle" title="Chọn văn phong biên dịch">
            <option value="natural">Tự nhiên</option>
            <option value="academic">Học thuật (kèm từ gốc)</option>
            <option value="concise">Cô đọng</option>
          </select>
          <button type="button" class="close-btn" id="meReadClose" title="Đóng (Esc)">✕</button>
        </div>
      </div>
      <div class="ctx-line" id="meReadCtx"></div>
      <div class="card-body" id="meReadBody"></div>
      <div class="card-foot">
        <div class="foot-left">
          <button type="button" id="meReadCopy">📋 Copy</button>
          <button type="button" id="meReadSpeak">🔊 Nghe gốc</button>
          <button type="button" id="meReadRefresh">🔄 Dịch lại</button>
        </div>
        <div class="foot-right">
          <button type="button" class="primary" id="meReadFullArticle">📰 Dịch cả bài đọc này</button>
        </div>
      </div>
    `;

    barEl = document.createElement("div");
    barEl.className = "art-bar";
    barEl.innerHTML = `
      <span class="art-status" id="meArtStatus">📰 Đang dịch bài viết…</span>
      <select id="meArtStyle" title="Đổi văn phong dịch cả bài">
        <option value="natural">Tự nhiên</option>
        <option value="academic">Học thuật</option>
        <option value="concise">Cô đọng</option>
      </select>
      <button type="button" id="meArtToggle">👁 Ẩn dịch</button>
      <button type="button" id="meArtClear" title="Gỡ toàn bộ bản dịch khỏi bài viết">✕ Gỡ</button>
    `;

    shadow.append(style, chipEl, cardEl, barEl);
    (document.documentElement || document.body).appendChild(hostEl);
    applyHostTheme();
    bindCardEvents();
  }

  function bindCardEvents() {
    const head = shadow.getElementById("meReadHead");
    const closeBtn = shadow.getElementById("meReadClose");
    const styleSel = shadow.getElementById("meReadStyle");
    const copyBtn = shadow.getElementById("meReadCopy");
    const speakBtn = shadow.getElementById("meReadSpeak");
    const refreshBtn = shadow.getElementById("meReadRefresh");
    const fullBtn = shadow.getElementById("meReadFullArticle");

    const artStyle = shadow.getElementById("meArtStyle");
    const artToggle = shadow.getElementById("meArtToggle");
    const artClear = shadow.getElementById("meArtClear");

    head.addEventListener("pointerdown", (e) => {
      if (e.target.closest("select, button")) return;
      const rect = cardEl.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
      };
      try {
        head.setPointerCapture(e.pointerId);
      } catch (err) {}
    });

    head.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const w = cardEl.offsetWidth || 480;
      const h = cardEl.offsetHeight || 260;
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, e.clientX - dragState.offsetX));
      const top = Math.max(8, Math.min(window.innerHeight - h - 8, e.clientY - dragState.offsetY));
      cardPos = { left, top };
      cardEl.style.left = `${left}px`;
      cardEl.style.top = `${top}px`;
    });

    const endDrag = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      dragState = null;
    };
    head.addEventListener("pointerup", endDrag);
    head.addEventListener("pointercancel", endDrag);

    closeBtn.addEventListener("click", () => closeCard());

    styleSel.addEventListener("change", () => {
      localSettings.readingStyle = styleSel.value;
      if (activeSelectionData) {
        runSelectionTranslate(activeSelectionData, false);
      }
    });

    copyBtn.addEventListener("click", async () => {
      const text = cardEl.dataset.latestTranslation || "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "✓ Đã copy";
        setTimeout(() => {
          copyBtn.textContent = "📋 Copy";
        }, 1500);
      } catch (e) {}
    });

    speakBtn.addEventListener("click", () => {
      if (!activeSelectionData || !activeSelectionData.text) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(activeSelectionData.text.slice(0, 800));
        const lang = localSettings.sourceLang && localSettings.sourceLang !== "auto"
          ? localSettings.sourceLang
          : "en-US";
        u.lang = lang;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    });

    refreshBtn.addEventListener("click", () => {
      if (activeSelectionData) runSelectionTranslate(activeSelectionData, true);
    });

    fullBtn.addEventListener("click", () => {
      closeCard();
      translateFullArticle();
    });

    artStyle.addEventListener("change", () => {
      localSettings.readingStyle = artStyle.value;
      clearArticleBilingual(false);
      translateFullArticle();
    });

    artToggle.addEventListener("click", () => {
      articleHidden = !articleHidden;
      document.documentElement.classList.toggle("mini-ejoy-hide-article-vi", articleHidden);
      artToggle.textContent = articleHidden ? "👁 Hiện dịch" : "👁 Ẩn dịch";
    });

    artClear.addEventListener("click", () => {
      clearArticleBilingual(true);
    });
  }

  function hideChip() {
    if (chipEl) chipEl.style.display = "none";
  }

  function closeCard() {
    if (cardEl) cardEl.style.display = "none";
    activeSelectionData = null;
    try {
      window.speechSynthesis.cancel();
    } catch (e) {}
  }

  function showChipNearRect(rect) {
    ensureShadowUi();
    applyHostTheme();
    const left = Math.max(10, Math.min(window.innerWidth - 155, rect.right - 20));
    const preferBottom = rect.bottom + 8;
    const top =
      preferBottom + 36 < window.innerHeight
        ? preferBottom
        : Math.max(10, rect.top - 38);
    chipEl.style.left = `${Math.round(left)}px`;
    chipEl.style.top = `${Math.round(top)}px`;
    chipEl.style.display = "inline-flex";
  }

  function positionCardInitial(anchorRect) {
    const w = Math.min(540, window.innerWidth - 24);
    if (cardPos) {
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, cardPos.left));
      const top = Math.max(8, Math.min(window.innerHeight - 160, cardPos.top));
      cardEl.style.left = `${left}px`;
      cardEl.style.top = `${top}px`;
      return;
    }
    let left = Math.round((window.innerWidth - w) / 2);
    let top = 72;
    if (anchorRect && (anchorRect.width > 0 || anchorRect.height > 0)) {
      left = Math.max(12, Math.min(window.innerWidth - w - 12, Math.round(anchorRect.left)));
      top =
        anchorRect.bottom + 280 < window.innerHeight
          ? Math.max(12, Math.round(anchorRect.bottom + 10))
          : Math.max(16, Math.min(window.innerHeight - 360, Math.round(anchorRect.top - 260)));
    }
    cardEl.style.left = `${left}px`;
    cardEl.style.top = `${top}px`;
  }

  function providerBadgeLabel(provider, model) {
    if (provider === "openrouter") {
      const shortModel = String(model || "openrouter/free").split("/").pop();
      return `OpenRouter · ${shortModel}`;
    }
    if (provider === "gemini") {
      return `Gemini · ${model || "flash"}`;
    }
    if (provider === "google") return "Google (dự phòng)";
    if (provider === "mymemory") return "MyMemory";
    return "AI Ngữ cảnh";
  }

  async function openSelectionCard(selData) {
    await loadSettings();
    ensureShadowUi();
    applyHostTheme();
    activeSelectionData = selData;

    const styleSel = shadow.getElementById("meReadStyle");
    if (styleSel) styleSel.value = localSettings.readingStyle || "natural";

    const ctxEl = shadow.getElementById("meReadCtx");
    const ctxParts = [
      selData.context && selData.context.courseTitle,
      selData.context && selData.context.pageTitle,
      selData.context && selData.context.sectionHeading,
    ].filter(Boolean);
    ctxEl.textContent = ctxParts.length
      ? `📚 Ngữ cảnh: ${ctxParts.join(" › ")}`
      : `🌐 Trang: ${location.hostname}`;

    cardEl.style.display = "flex";
    positionCardInitial(selData.rect);
    await runSelectionTranslate(selData, false);
  }

  async function runSelectionTranslate(selData, forceRefresh) {
    const bodyEl = shadow.getElementById("meReadBody");
    const badgeEl = shadow.getElementById("meReadProvider");
    const styleVal = (shadow.getElementById("meReadStyle") || {}).value || localSettings.readingStyle || "natural";

    badgeEl.textContent = "⏳ Đang dịch…";
    cardEl.dataset.latestTranslation = "";
    bodyEl.replaceChildren();
    const loading = document.createElement("div");
    loading.style.color = "var(--muted)";
    loading.textContent = "⏳ Đang phân tích ngữ cảnh bài viết & dịch tự nhiên…";
    bodyEl.appendChild(loading);

    const res = await sendBg({
      type: "reading-translate-selection",
      text: selData.text,
      from: localSettings.sourceLang || "auto",
      to: localSettings.targetLang || "vi",
      style: styleVal,
      engine: localSettings.translateEngine || "auto",
      geminiModel: localSettings.geminiModel || "gemini-2.5-flash",
      openrouterModel: localSettings.openrouterModel || "openrouter/free",
      context: selData.context || {},
      forceRefresh: !!forceRefresh,
    });

    if (activeSelectionData !== selData) return;
    bodyEl.replaceChildren();

    if (!res || !res.ok) {
      badgeEl.textContent = "Lỗi";
      const errDiv = document.createElement("div");
      errDiv.className = "err-box";
      errDiv.textContent = `⚠️ ${(res && res.error) || "Không dịch được đoạn văn này."}`;
      bodyEl.appendChild(errDiv);
      return;
    }

    badgeEl.textContent = providerBadgeLabel(res.provider, res.model);
    cardEl.dataset.latestTranslation = res.translatedText || "";

    if (res.summary) {
      const sumBox = document.createElement("div");
      sumBox.className = "summary-box";
      const b = document.createElement("b");
      b.textContent = "💡 Ý chính: ";
      sumBox.append(b, document.createTextNode(res.summary));
      bodyEl.appendChild(sumBox);
    }

    const paras = Array.isArray(res.paragraphs) && res.paragraphs.length
      ? res.paragraphs
      : [res.translatedText || ""];
    for (const pText of paras) {
      if (!pText) continue;
      const p = document.createElement("p");
      p.className = "para";
      p.textContent = pText;
      bodyEl.appendChild(p);
    }

    if (Array.isArray(res.keyTerms) && res.keyTerms.length) {
      const wrap = document.createElement("div");
      wrap.className = "terms-wrap";
      const title = document.createElement("div");
      title.className = "terms-title";
      title.textContent = "🔑 Thuật ngữ & cụm từ đáng chú ý trong đoạn:";
      wrap.appendChild(title);

      for (const kt of res.keyTerms) {
        const row = document.createElement("div");
        row.className = "term-row";

        const info = document.createElement("div");
        const termB = document.createElement("b");
        termB.textContent = kt.term;
        info.append(termB, document.createTextNode(" — " + kt.meaning));

        const acts = document.createElement("div");
        acts.className = "term-actions";

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "mini-btn";
        saveBtn.textContent = "⭐ Lưu từ";
        saveBtn.addEventListener("click", async () => {
          const saved = await sendBg({
            type: "vocab-save",
            item: {
              word: kt.term,
              meaning_vi: kt.meaning,
              pos: "thuật ngữ bài đọc",
              sentence_en: selData.text.slice(0, 240),
              sentence_vi: (paras[0] || "").slice(0, 240),
              courseTitle:
                (selData.context && (selData.context.courseTitle || selData.context.pageTitle)) ||
                document.title,
              courseUrl: location.href,
            },
          });
          if (saved && saved.ok) {
            saveBtn.textContent = "✓ Đã lưu";
            saveBtn.disabled = true;
          }
        });

        const keepBtn = document.createElement("button");
        keepBtn.type = "button";
        keepBtn.className = "mini-btn";
        keepBtn.title = "Giữ nguyên không dịch thuật ngữ này ở các bài sau";
        keepBtn.textContent = "🚫 Giữ gốc";
        keepBtn.addEventListener("click", async () => {
          const gRes = await sendBg({
            type: "glossary-upsert",
            entry: { source: kt.term, mode: "keep", target: "", scope: "" },
          });
          if (gRes && gRes.ok) {
            keepBtn.textContent = "✓ Đã ghim";
            keepBtn.disabled = true;
          }
        });

        acts.append(saveBtn, keepBtn);
        row.append(info, acts);
        wrap.appendChild(row);
      }
      bodyEl.appendChild(wrap);
    }

    if (res.fallbackNotice) {
      const tip = document.createElement("div");
      tip.className = "tip-note";
      tip.textContent = res.fallbackNotice;
      bodyEl.appendChild(tip);
    }
  }

  // --- Chế độ Dịch Song Ngữ Cả Bài Viết (Immersive Bilingual Reading) ---
  function ensureArticleStyle() {
    if (document.getElementById(ARTICLE_STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = ARTICLE_STYLE_ID;
    st.textContent = `
      .${BILINGUAL_CLASS} {
        display: block;
        margin: 6px 0 12px 0;
        padding: 6px 12px;
        border-left: 3px solid #6a4cff;
        background: rgba(106, 76, 255, 0.06);
        border-radius: 0 8px 8px 0;
        color: inherit;
        font-size: 0.96em;
        line-height: 1.6;
        font-weight: 400;
      }
      .${BILINGUAL_CLASS}[data-loading="1"] {
        opacity: 0.65;
        font-style: italic;
      }
      html.mini-ejoy-hide-article-vi .${BILINGUAL_CLASS} {
        display: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function findBestArticleRoot() {
    const knownSelectors = [
      ".rc-CML",
      '[data-testid="cml-viewer"]',
      ".rc-ReadingItem",
      '[data-purpose="article-container"]',
      '[class*="text-viewer--content"]',
      '[class*="article-asset--content"]',
      "article",
      '[role="article"]',
      "main article",
      ".markdown-body",
      ".post-content",
      ".article-content",
      ".entry-content",
      "main",
      '[role="main"]',
    ];
    for (const sel of knownSelectors) {
      const candidates = [...document.querySelectorAll(sel)];
      let best = null;
      let bestLen = 0;
      for (const el of candidates) {
        const len = cleanText(el.innerText || el.textContent).length;
        if (len > bestLen && len >= 80) {
          best = el;
          bestLen = len;
        }
      }
      if (best) return best;
    }

    // Chấm điểm heuristic các vùng chứa nhiều thẻ <p> nhất trên trang bất kỳ
    let bestBox = document.body;
    let bestScore = 0;
    for (const p of document.querySelectorAll("p")) {
      const parent = p.parentElement;
      if (!parent || parent.closest("nav, header, footer, aside")) continue;
      const textLen = [...parent.querySelectorAll(":scope > p")].reduce(
        (acc, node) => acc + cleanText(node.textContent).length,
        0
      );
      if (textLen > bestScore) {
        bestScore = textLen;
        bestBox = parent;
      }
    }
    return bestBox || document.body;
  }

  function collectArticleBlocks(root) {
    const container = root || findBestArticleRoot();
    if (!container) return [];
    const nodes = container.querySelectorAll("h1, h2, h3, h4, p, li, blockquote");
    const out = [];

    for (const el of nodes) {
      if (out.length >= MAX_ARTICLE_BLOCKS) break;
      if (
        el.closest(
          `pre, code, script, style, nav, header, footer, aside, button, form, svg, [aria-hidden="true"], .${BILINGUAL_CLASS}, #mini-ejoy-root, #mini-ejoy-reading-host`
        )
      ) {
        continue;
      }
      // Tránh dịch lặp thẻ <li> hoặc <blockquote> bên ngoài nếu bên trong nó đã có thẻ <p> con
      if ((el.tagName === "LI" || el.tagName === "BLOCKQUOTE") && el.querySelector("p")) {
        continue;
      }
      const rects = el.getClientRects ? el.getClientRects() : [{ width: 1, height: 1 }];
      if (!rects || !rects.length) continue;

      const text = cleanText(el.innerText || el.textContent);
      const isHeading = /^H[1-4]$/.test(el.tagName);
      if (!text || (isHeading ? text.length < 3 : text.length < 12)) continue;
      // Bỏ qua khối thuần số/ký hiệu
      if (!/\p{L}/u.test(text)) continue;

      out.push({ el, text, isHeading });
    }

    // Ưu tiên các đoạn đang nằm trong khung nhìn (viewport) lên đầu hàng đợi dịch để mắt đọc tới đâu có ngay tới đó!
    const vh = window.innerHeight || 800;
    const inView = [];
    const rest = [];
    for (const item of out) {
      const r = item.el.getBoundingClientRect
        ? item.el.getBoundingClientRect()
        : { top: 0, bottom: 100 };
      if (r.bottom >= -100 && r.top <= vh + 250) inView.push(item);
      else rest.push(item);
    }
    return [...inView, ...rest];
  }

  function insertOrUpdateBilingualNode(targetEl, translatedText, isLoading = false) {
    let sib = targetEl.nextElementSibling;
    if (!sib || !sib.classList || !sib.classList.contains(BILINGUAL_CLASS)) {
      sib = document.createElement("div");
      sib.className = BILINGUAL_CLASS;
      targetEl.insertAdjacentElement("afterend", sib);
    }
    if (isLoading) {
      sib.setAttribute("data-loading", "1");
      sib.textContent = "⏳ Đang dịch ngữ cảnh…";
    } else {
      sib.removeAttribute("data-loading");
      sib.textContent = translatedText;
    }
    return sib;
  }

  function clearArticleBilingual(hideBar = true) {
    articleRunId++;
    articleActive = false;
    articleHidden = false;
    document.documentElement.classList.remove("mini-ejoy-hide-article-vi");
    for (const node of document.querySelectorAll(`.${BILINGUAL_CLASS}`)) {
      node.remove();
    }
    if (hideBar && barEl) {
      barEl.style.display = "none";
    }
  }

  async function translateFullArticle() {
    await loadSettings();
    ensureShadowUi();
    applyHostTheme();
    ensureArticleStyle();

    clearArticleBilingual(false);
    const myRun = ++articleRunId;
    articleActive = true;

    const blocks = collectArticleBlocks();
    const statusEl = shadow.getElementById("meArtStatus");
    const artStyleEl = shadow.getElementById("meArtStyle");
    const artToggle = shadow.getElementById("meArtToggle");
    if (artStyleEl) artStyleEl.value = localSettings.readingStyle || "natural";
    if (artToggle) artToggle.textContent = "👁 Ẩn dịch";
    barEl.style.display = "inline-flex";

    if (!blocks.length) {
      statusEl.textContent = "⚠️ Không tìm thấy đoạn bài đọc nào trên trang này.";
      return { ok: false, count: 0 };
    }

    const baseCtx = extractPageContext(blocks[0].el);
    let doneCount = 0;
    let lastProvider = "";
    let prevTexts = [];

    statusEl.textContent = `📰 Đang dịch 0/${blocks.length} đoạn…`;
    // Đánh dấu đang dịch cho lô đầu tiên trong khung nhìn
    for (const item of blocks.slice(0, BATCH_SIZE)) {
      insertOrUpdateBilingualNode(item.el, "", true);
    }

    for (let offset = 0; offset < blocks.length; offset += BATCH_SIZE) {
      if (myRun !== articleRunId) return { ok: false, aborted: true };
      const slice = blocks.slice(offset, offset + BATCH_SIZE);
      for (const item of slice) {
        insertOrUpdateBilingualNode(item.el, "", true);
      }

      const res = await sendBg({
        type: "reading-translate-article-batch",
        blocks: slice.map((x) => x.text),
        from: localSettings.sourceLang || "auto",
        to: localSettings.targetLang || "vi",
        style: localSettings.readingStyle || "natural",
        engine: localSettings.translateEngine || "auto",
        geminiModel: localSettings.geminiModel || "gemini-2.5-flash",
        openrouterModel: localSettings.openrouterModel || "openrouter/free",
        context: {
          ...baseCtx,
          previousBlocks: prevTexts.slice(-2),
        },
      });

      if (myRun !== articleRunId) return { ok: false, aborted: true };

      if (res && res.ok && Array.isArray(res.translations)) {
        lastProvider = providerBadgeLabel(res.provider, res.model);
        for (let k = 0; k < slice.length; k++) {
          const tr = res.translations[k] || "";
          if (tr) {
            insertOrUpdateBilingualNode(slice[k].el, tr, false);
          }
          doneCount++;
        }
        prevTexts = slice.map((x) => x.text);
        statusEl.textContent = `📰 Đang dịch ${doneCount}/${blocks.length} đoạn (${lastProvider})…`;
      } else {
        for (const item of slice) {
          const sib = item.el.nextElementSibling;
          if (sib && sib.classList.contains(BILINGUAL_CLASS) && sib.hasAttribute("data-loading")) {
            sib.remove();
          }
        }
        statusEl.textContent = `⚠️ Lỗi dịch bài: ${(res && res.error) || "Kiểm tra kết nối"}`;
        break;
      }
    }

    if (myRun === articleRunId && doneCount > 0) {
      statusEl.textContent = `✓ Đã dịch song ngữ ${doneCount} đoạn (${lastProvider || "AI"})`;
    }
    return { ok: doneCount > 0, count: doneCount };
  }

  function captureCurrentSelection(fallbackText = "") {
    const sel = window.getSelection ? window.getSelection() : null;
    const raw = sel ? String(sel.toString() || "").trim() : "";
    const text = raw || String(fallbackText || "").trim();
    if (!text) return null;

    let rect = { left: window.innerWidth / 2 - 200, top: 90, right: window.innerWidth / 2, bottom: 110, width: 100, height: 20 };
    let anchorNode = document.body;

    if (sel && sel.rangeCount > 0 && raw) {
      try {
        const range = sel.getRangeAt(0);
        const r = range.getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) rect = r;
        anchorNode = range.commonAncestorContainer || sel.anchorNode || document.body;
      } catch (e) {}
    }

    return {
      text,
      rect,
      context: extractPageContext(anchorNode),
    };
  }

  // --- Sự kiện chuột bôi đen & phím tắt trên trang ---
  if (document && document.addEventListener) {
    document.addEventListener("mouseup", (e) => {
    if (isEditableOrInternal(e.target)) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      if (localSettings.selectionTranslate === false) {
        hideChip();
        return;
      }
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed) {
        hideChip();
        return;
      }
      if (isEditableOrInternal(sel.anchorNode)) {
        hideChip();
        return;
      }
      const text = String(sel.toString() || "").trim();
      // Chỉ hiện nút nổi dịch đoạn khi bôi đen từ cụm/câu (>= 12 ký tự hoặc >= 3 từ)
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (text.length < 12 && wordCount < 3) {
        hideChip();
        return;
      }
      const captured = captureCurrentSelection();
      if (!captured) {
        hideChip();
        return;
      }
      pendingSelection = captured;
      showChipNearRect(captured.rect);
    }, 140);
  });

    document.addEventListener("mousedown", (e) => {
      if (hostEl && (e.target === hostEl || hostEl.contains(e.target))) return;
      hideChip();
    });
  }

  if (window && window.addEventListener) {
    window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideChip();
      if (cardEl && cardEl.style.display !== "none") {
        closeCard();
      }
      return;
    }
    // Alt + D: dịch ngay đoạn đang bôi đen; Alt + Shift + D: dịch song ngữ cả bài viết
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyD") {
      if (isEditableOrInternal(e.target)) return;
      if (e.shiftKey) {
        e.preventDefault();
        translateFullArticle();
      } else {
        const cap = captureCurrentSelection();
        if (cap && cap.text) {
          e.preventDefault();
          hideChip();
          openSelectionCard(cap);
        }
      }
    }
    });
  }

  // Lắng nghe lệnh từ Menu chuột phải (service worker) hoặc từ Popup
  try {
    if (chrome && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || msg.type !== "reading-command") return false;
        if (msg.action === "translate-selection") {
          const cap = captureCurrentSelection(msg.fallbackText || "");
          if (!cap || !cap.text) {
            ensureShadowUi();
            openSelectionCard({
              text: "",
              rect: null,
              context: extractPageContext(document.body),
            });
            sendResponse({ ok: true, empty: true });
            return false;
          }
          hideChip();
          openSelectionCard(cap);
          sendResponse({ ok: true });
          return false;
        }
        if (msg.action === "translate-article") {
          if (articleActive) {
            clearArticleBilingual(true);
            sendResponse({ ok: true, toggledOff: true });
          } else {
            translateFullArticle();
            sendResponse({ ok: true, started: true });
          }
          return false;
        }
        return false;
      });
    }
  } catch (e) {}

  loadSettings();

  const api = {
    translateSelection: (fallbackText) => {
      const cap = captureCurrentSelection(fallbackText);
      if (cap) openSelectionCard(cap);
      return !!cap;
    },
    translateFullArticle,
    clearArticleBilingual,
    collectArticleBlocks,
  };

  window.__miniEjoyReadingTranslator = api;
  if (window.MiniEjoy) {
    window.MiniEjoy.readingTranslator = api;
  }
})();
