// Vẽ khung phụ đề + thanh nút điều khiển học tập nhỏ (Shadow DOM để CSS trang không ảnh hưởng).
// - Hai dòng EN/VI bật/tắt độc lập; bọc <span class="word"> (và .saved) khi bật tra từ.
// - Thanh điều khiển nhỏ (.ctrl-bar): Câu trước, Lặp câu, Câu sau, Shadowing, Bookmark, EN/VI, Tốc độ, Transcript.
// - Chỉ ghi DOM khi nội dung/trạng thái/vị trí thật sự đổi.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;
  let host, shadow, stack, box, readingEl, enEl, viEl, ctrlBar, toastEl, adapter;
  let ctrlBtns = {};
  let lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
  let lastRender = {
    reading: null,
    en: null,
    vi: null,
    showReading: null,
    showEn: null,
    showVi: null,
    visible: null,
    lookup: null,
    ctrlKey: null,
  };
  let toastTimer = 0;
  let savedWords = new Set();
  let globalListenersBound = false;

  function removeStaleHosts(tag) {
    try {
      for (const old of document.querySelectorAll(`[data-mini-ejoy-host="${tag}"]`)) {
        if (old !== host && old.parentNode) old.parentNode.removeChild(old);
      }
    } catch (e) {}
  }

  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent || !host) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  function ensureMounted() {
    if (!host.parentNode) mount();
  }

  function settings() {
    return (ME.settings && ME.settings.get()) || {};
  }

  function applySettings() {
    if (!host) return;
    const s = settings();
    const px = (v, fallback) => Math.round(Number(v) || fallback) + "px";
    const st = host.style;
    st.setProperty("--me-vi-size", px(s.viFontSize, 22));
    st.setProperty("--me-en-size", px(s.enFontSize, 20));
    st.setProperty("--me-vi-color", s.viColor || "#ffe27a");
    st.setProperty("--me-en-color", s.enColor || "#ffffff");
    st.setProperty("--me-vi-weight", String(s.viFontWeight || 600));
    st.setProperty("--me-en-weight", String(s.enFontWeight || 500));
    st.setProperty("--me-bg-alpha", String(s.bgOpacity == null ? 0.78 : s.bgOpacity));
    st.setProperty("--me-max-width", px(s.maxWidth, 1100));
    lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
    lastRender.en = null;
    lastRender.lookup = null;
    lastRender.ctrlKey = null;
  }

  function init(a) {
    adapter = a;
    if (host) {
      applySettings();
      return;
    }
    removeStaleHosts("overlay");
    host = document.createElement("div");
    host.setAttribute("data-mini-ejoy-host", "overlay");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .stack{position:fixed;left:50%;transform:translateX(-50%);display:none;
          flex-direction:column;align-items:center;gap:5px;pointer-events:none;
          will-change:left,top,bottom;}
        .box{display:none;width:max-content;box-sizing:border-box;
          max-width:min(90vw,var(--me-max-width,1100px));padding:6px 14px;border-radius:6px;
          background:rgba(0,0,0,var(--me-bg-alpha,.78));text-align:center;
          font-family:system-ui,"Segoe UI","Hiragino Kaku Gothic ProN","Yu Gothic UI","Meiryo","Microsoft YaHei","PingFang SC","Noto Sans CJK JP","Malgun Gothic",Arial,sans-serif;
          text-shadow:0 1px 2px #000;transition:opacity .12s ease;pointer-events:none;}
        .box.interactive{pointer-events:auto;}
        .box.compact{padding:4px 9px;border-radius:5px;}
        .box.compact .reading{font-size:11px;}
        .box.compact .en{font-size:max(12px,calc(var(--me-en-size,20px) * .68));}
        .box.compact .vi{font-size:max(13px,calc(var(--me-vi-size,22px) * .68));}
        .reading{display:none;color:#a5f3fc;font-size:max(12px,calc(var(--me-en-size,20px) * .66));
          font-weight:500;line-height:1.25;margin-bottom:1px;letter-spacing:.2px;
          pointer-events:none;user-select:none;}
        .en{display:none;color:var(--me-en-color,#fff);font-size:var(--me-en-size,20px);
          font-weight:var(--me-en-weight,500);line-height:1.38;margin-bottom:2px;
          overflow-wrap:anywhere;line-break:strict;
          pointer-events:none;user-select:none;}
        .en.interactive{pointer-events:auto;user-select:text;cursor:text;}
        .en ::selection,.en::selection{background:rgba(106,76,255,.6);color:#fff}
        .word{pointer-events:auto;cursor:pointer;border-radius:3px;padding:0 1px;
          transition:background .12s ease,color .12s ease;}
        .word:hover{background:rgba(255,226,122,.28);}
        .word.saved{color:#86efac;border-bottom:1.5px dashed rgba(134,239,172,.85);}
        .word.saved:hover{background:rgba(134,239,172,.24);}
        .vi{display:none;color:var(--me-vi-color,#ffe27a);font-size:var(--me-vi-size,22px);
          font-weight:var(--me-vi-weight,600);line-height:1.35;pointer-events:none;user-select:none;}

        .ctrl-bar{display:none;align-items:center;gap:3px;padding:3px 7px;border-radius:999px;
          background:rgba(18,20,30,.72);backdrop-filter:blur(6px);
          border:1px solid rgba(255,255,255,.14);pointer-events:auto;
          opacity:.38;transition:opacity .16s ease,background .16s ease;
          font:600 11.5px/1 system-ui,"Segoe UI",Arial,sans-serif;user-select:none;}
        .ctrl-bar:hover,.ctrl-bar.pinned{opacity:.96;background:rgba(18,20,30,.92);}
        .cbtn{border:0;background:transparent;color:rgba(255,255,255,.88);cursor:pointer;
          padding:4px 6px;border-radius:999px;font:inherit;line-height:1;
          display:inline-flex;align-items:center;gap:3px;transition:background .12s,color .12s;}
        .cbtn:hover{background:rgba(255,255,255,.16);color:#fff;}
        .cbtn.on{background:rgba(106,76,255,.78);color:#fff;}
        .cbtn.warn{background:rgba(245,158,11,.85);color:#111;}
        .cbtn.off{opacity:.48;}
        .sep{width:1px;height:12px;background:rgba(255,255,255,.18);margin:0 2px;}

        .toast{position:fixed;display:none;left:50%;top:14%;transform:translateX(-50%);
          max-width:min(80vw,640px);padding:9px 16px;border-radius:8px;
          background:rgba(17,17,17,.92);color:#fff;font:500 15px/1.4 system-ui,Arial,sans-serif;
          box-shadow:0 4px 18px rgba(0,0,0,.35);text-align:center;}
      </style>
      <div class="stack">
        <div class="box" role="region" aria-live="polite">
          <div class="reading"></div><div class="en"></div><div class="vi"></div>
        </div>
        <div class="ctrl-bar" role="toolbar" aria-label="Điều khiển học tập Mini Ejoy">
          <button class="cbtn" data-cmd="prev-subtitle" type="button" title="Câu trước (Alt + ,)">⏮</button>
          <button class="cbtn" data-cmd="repeat-subtitle" type="button" title="Lặp lại câu hiện tại (Alt + R)">🔁</button>
          <button class="cbtn" data-cmd="next-subtitle" type="button" title="Câu sau (Alt + .)">⏭</button>
          <span class="sep"></span>
          <button class="cbtn" data-cmd="toggle-shadowing" type="button" title="Shadowing: tự dừng cuối mỗi câu (Alt + S)">🗣</button>
          <button class="cbtn" data-cmd="bookmark-subtitle" type="button" title="Lưu Bookmark câu hiện tại (Alt + B)">🔖</button>
          <button class="cbtn" data-cmd="explain-sentence" type="button" title="💡 Giải thích câu bằng AI (Alt + G)">💡</button>
          <span class="sep"></span>
          <button class="cbtn" data-cmd="toggle-english" type="button" title="Bật/tắt dòng Anh (Alt + 1)">EN</button>
          <button class="cbtn" data-cmd="toggle-vietnamese" type="button" title="Bật/tắt dòng Việt (Alt + 2)">VI</button>
          <button class="cbtn" data-cmd="cycle-speed" type="button" title="Đổi tốc độ phát video">1x</button>
          <button class="cbtn" data-cmd="toggle-transcript" type="button" title="Mở bảng Transcript song ngữ (Alt + H)">📜</button>
        </div>
      </div>
      <div class="toast" role="status" aria-live="polite"></div>`;

    stack = shadow.querySelector(".stack");
    box = shadow.querySelector(".box");
    readingEl = shadow.querySelector(".reading");
    enEl = shadow.querySelector(".en");
    viEl = shadow.querySelector(".vi");
    ctrlBar = shadow.querySelector(".ctrl-bar");
    toastEl = shadow.querySelector(".toast");

    if (ctrlBar && ctrlBar.querySelectorAll) {
      ctrlBtns = {};
      for (const b of ctrlBar.querySelectorAll(".cbtn")) {
        const cmd = b.getAttribute("data-cmd");
        if (cmd) ctrlBtns[cmd] = b;
      }
      ctrlBar.addEventListener("click", (e) => {
        const path = e.composedPath ? e.composedPath() : [e.target];
        const btn = path.find((el) => el && el.getAttribute && el.getAttribute("data-cmd"));
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const cmd = btn.getAttribute("data-cmd");
        if (ME.playerControls && ME.playerControls.executeCommand) {
          ME.playerControls.executeCommand(cmd, "toolbar");
        }
      });
    }

    if (box) {
      box.addEventListener("mouseenter", () => {
        if (C.wordLookup && ME.playerControls && ME.playerControls.onHoverEnter) {
          ME.playerControls.onHoverEnter("overlay");
        }
      });
      box.addEventListener("mouseleave", () => {
        if (ME.playerControls && ME.playerControls.onHoverLeave) {
          ME.playerControls.onHoverLeave("overlay");
        }
      });
    }

    applySettings();

    if (!globalListenersBound) {
      globalListenersBound = true;
      document.addEventListener("fullscreenchange", () => {
        lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
        if (host && host.parentNode) mount();
        position();
      });
      document.addEventListener("webkitfullscreenchange", () => {
        lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
        if (host && host.parentNode) mount();
        position();
      });
      if (window.addEventListener) {
        window.addEventListener(
          "resize",
          () => {
            lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
            position();
          },
          { passive: true }
        );
      }
    }
  }

  function isShowOriginalSettingOn() {
    return C.showOriginal != null ? !!C.showOriginal : !!C.showEnglish;
  }

  function drawEnglish(state) {
    if (!state.enabled) return false;
    const adapterDrawsOrig = !!(adapter && (adapter.showOriginal || adapter.showEnglish));
    if (!isShowOriginalSettingOn()) {
      return !!(state.networkDegraded && adapterDrawsOrig);
    }
    return !!(adapterDrawsOrig || C.hideNativeCaptions || C.wordLookup);
  }

  function renderControlBar(state, isCompact) {
    if (!ctrlBar) return false;
    const showCtrl = !!(
      state.enabled &&
      C.showControlBar !== false &&
      state.video &&
      !isCompact
    );

    const loop = state.loop || {};
    const loopLabel = !loop.active
      ? "🔁"
      : loop.infinite
      ? "🔁 ∞"
      : `🔁 ${loop.remaining}/${loop.total}`;
    const shadowLabel = state.shadowPaused ? "⏸ Tiếp" : "🗣";
    const bmLabel = state.bookmarkedCurrent ? "★" : "🔖";
    const rate = Number(state.playbackRate) || 1;
    const rateLabel = (Math.round(rate * 100) / 100) + "x";
    const transcriptOpen = !!(
      ME.transcriptPanel &&
      ME.transcriptPanel.isOpen &&
      ME.transcriptPanel.isOpen()
    );

    const origCode = String(
      (state && state.detectedLang) || C.sourceLang || "en"
    )
      .split(/[-_]/)[0]
      .toUpperCase();
    const origBtnLabel = origCode && origCode !== "AUTO" ? origCode : "GỐC";
    const tgtBtnLabel = String(C.targetLang || "vi")
      .split(/[-_]/)[0]
      .toUpperCase();
    const showOrigOn = isShowOriginalSettingOn();

    const key = [
      showCtrl ? 1 : 0,
      loopLabel,
      C.shadowingMode ? 1 : 0,
      state.shadowPaused ? 1 : 0,
      bmLabel,
      showOrigOn ? 1 : 0,
      origBtnLabel,
      C.showVietnamese ? 1 : 0,
      tgtBtnLabel,
      rateLabel,
      transcriptOpen ? 1 : 0,
    ].join("|");

    if (lastRender.ctrlKey === key) return showCtrl;
    lastRender.ctrlKey = key;

    ctrlBar.style.display = showCtrl ? "inline-flex" : "none";
    ctrlBar.classList.toggle("pinned", !!(loop.active || state.shadowPaused || transcriptOpen));

    if (ctrlBtns["repeat-subtitle"]) {
      ctrlBtns["repeat-subtitle"].textContent = loopLabel;
      ctrlBtns["repeat-subtitle"].classList.toggle("on", !!loop.active);
    }
    if (ctrlBtns["toggle-shadowing"]) {
      ctrlBtns["toggle-shadowing"].textContent = shadowLabel;
      ctrlBtns["toggle-shadowing"].classList.toggle("on", !!C.shadowingMode && !state.shadowPaused);
      ctrlBtns["toggle-shadowing"].classList.toggle("warn", !!state.shadowPaused);
    }
    if (ctrlBtns["bookmark-subtitle"]) {
      ctrlBtns["bookmark-subtitle"].textContent = bmLabel;
      ctrlBtns["bookmark-subtitle"].classList.toggle("on", !!state.bookmarkedCurrent);
    }
    if (ctrlBtns["toggle-english"]) {
      ctrlBtns["toggle-english"].textContent = origBtnLabel;
      ctrlBtns["toggle-english"].classList.toggle("on", showOrigOn);
      ctrlBtns["toggle-english"].classList.toggle("off", !showOrigOn);
    }
    if (ctrlBtns["toggle-vietnamese"]) {
      ctrlBtns["toggle-vietnamese"].textContent = tgtBtnLabel;
      ctrlBtns["toggle-vietnamese"].classList.toggle("on", !!C.showVietnamese);
      ctrlBtns["toggle-vietnamese"].classList.toggle("off", !C.showVietnamese);
    }
    if (ctrlBtns["cycle-speed"]) {
      ctrlBtns["cycle-speed"].textContent = rateLabel;
      ctrlBtns["cycle-speed"].classList.toggle("on", Math.abs(rate - 1) > 0.03);
    }
    if (ctrlBtns["toggle-transcript"]) {
      ctrlBtns["toggle-transcript"].classList.toggle("on", transcriptOpen);
    }

    return showCtrl;
  }

  function render(state) {
    if (!box) return;
    const showEn = drawEnglish(state);
    const showVi = !!(state.enabled && C.showVietnamese);
    const enText = showEn ? state.currentText || "" : "";
    const viText = showVi ? state.viText || "" : "";
    const readingText =
      showEn && C.showReading !== false && state.readingText ? state.readingText : "";
    const showReading = !!readingText;
    const textVisible = !!(state.enabled && (enText || viText));
    const lookupActive = !!(C.wordLookup && showEn && enText);

    if (lastRender.lookup !== lookupActive) {
      box.classList.toggle("interactive", lookupActive);
      enEl.classList.toggle("interactive", lookupActive);
      lastRender.lookup = lookupActive;
      lastRender.en = null;
    }

    if (readingEl) {
      if (lastRender.reading !== readingText) {
        readingEl.textContent = readingText;
        lastRender.reading = readingText;
      }
      if (lastRender.showReading !== showReading) {
        readingEl.style.display = showReading ? "block" : "none";
        lastRender.showReading = showReading;
      }
    }

    if (lastRender.en !== enText) {
      const langHint = (state && state.detectedLang) || C.sourceLang || "auto";
      if (C.wordLookup && ME.words && ME.words.tokenize) {
        enEl.replaceChildren(ME.words.tokenize(enText, savedWords, langHint));
      } else {
        enEl.textContent = enText;
      }
      lastRender.en = enText;
    }
    if (lastRender.vi !== viText) {
      viEl.textContent = viText;
      lastRender.vi = viText;
    }
    if (lastRender.showEn !== showEn) {
      enEl.style.display = showEn ? "block" : "none";
      lastRender.showEn = showEn;
    }
    if (lastRender.showVi !== showVi) {
      viEl.style.display = showVi ? "block" : "none";
      lastRender.showVi = showVi;
    }
    if (lastRender.visible !== textVisible) {
      box.style.display = textVisible ? "block" : "none";
      lastRender.visible = textVisible;
    }

    const ctrlVisible = renderControlBar(state, !!lastPos.compact);
    const anyVisible = textVisible || ctrlVisible;

    if (stack) {
      stack.style.display = anyVisible ? "flex" : "none";
    }

    if (anyVisible) ensureMounted();
    else lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
  }

  function setSavedWords(keys) {
    savedWords = new Set(
      (Array.isArray(keys) ? keys : [])
        .map((k) => String(k || "").trim().toLowerCase())
        .filter(Boolean)
    );
    if (enEl && lastRender.en && C.wordLookup && ME.words && ME.words.tokenize) {
      enEl.replaceChildren(ME.words.tokenize(lastRender.en, savedWords));
    }
  }

  function position() {
    const targetEl = stack || box;
    if (!targetEl || targetEl.style.display === "none") return;
    const a = adapter.anchor();
    if (!a) return;

    const s = settings();
    const configuredMax = Math.round(Number(s.maxWidth) || 1100);
    const edgeDist = Math.min(a.x, window.innerWidth - a.x);
    const viewportSafeMax = Math.max(160, Math.floor(edgeDist * 2 - 16));
    const adapterMax = a.maxWidth ? Math.round(a.maxWidth) : Infinity;
    const effectiveMax = Math.min(configuredMax, viewportSafeMax, adapterMax);

    const margin = Math.round(Number(C.marginPx) || 0);
    const left = Math.round(a.x) + "px";
    const maxWidth = effectiveMax + "px";
    const compact = !!(a.compact || window.innerWidth < 520);
    let top = "auto";
    let bottom = "auto";

    if ((C.position || "bottom") === "top") {
      const video = adapter.findVideo ? adapter.findVideo() : null;
      const rect = video ? video.getBoundingClientRect() : null;
      const base = rect ? rect.top : 0;
      top = Math.round(base + 12 + margin) + "px";
    } else {
      bottom = Math.round(window.innerHeight - a.y + margin) + "px";
    }

    const compactChanged = compact !== lastPos.compact;
    if (
      left === lastPos.left &&
      top === lastPos.top &&
      bottom === lastPos.bottom &&
      maxWidth === lastPos.maxWidth &&
      !compactChanged
    ) {
      return;
    }
    lastPos = { left, top, bottom, maxWidth, compact };
    targetEl.style.left = left;
    targetEl.style.top = top;
    targetEl.style.bottom = bottom;
    box.style.maxWidth = maxWidth;
    box.classList.toggle("compact", compact);
    if (compactChanged && ME.engine && ME.engine.state) {
      renderControlBar(ME.engine.state, compact);
    }
  }

  function toast(text, ms = 6000) {
    if (!toastEl || !text) return;
    toastEl.textContent = text;
    toastEl.style.display = "block";
    ensureMounted();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.style.display = "none";
    }, ms);
  }

  ME.overlay = {
    init,
    render,
    position,
    toast,
    applySettings,
    setSavedWords,
    getShadowRoot: () => shadow || null,
    getEnglishElement: () => enEl || null,
    getEnglishText: () => lastRender.en || "",
    getSentenceText: () =>
      (ME.engine && ME.engine.state && ME.engine.state.sentenceText) || lastRender.en || "",
  };
})();
