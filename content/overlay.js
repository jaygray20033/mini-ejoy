// Vẽ khung phụ đề + thanh nút điều khiển học tập nhỏ (Shadow DOM để CSS trang không ảnh hưởng).
// - Hai dòng gốc/dịch bật/tắt độc lập; bọc <span class="word"> (và .saved) khi bật tra từ.
// - Hỗ trợ KÉO THẢ tự do (nắm nút ⠿ trên thanh điều khiển, hoặc kéo từ dòng tiếng Việt / viền hộp phụ đề;
//   nhấp đúp nút ⠿ hoặc bấm ↺ để trả về vị trí tự động).
// - Luôn kẹp chặt toạ độ nằm gọn bên trong khung <video> & màn hình, tuyệt đối không bay ra ngoài đỉnh video.
(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.overlay) return;
  const C = ME.config;
  const DRAG_STORAGE_KEY = "miniEjoyOverlayDragV1";

  let host, shadow, stack, box, readingEl, enEl, viEl, ctrlBar, dragHandleBtn, resetPosBtn, toastEl, adapter;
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

  // Vị trí người dùng tự kéo (tính theo tỷ lệ tương đối trong khung video: rx 0..1, ry 0..1 từ đỉnh video xuống)
  let customPos = loadSavedDragPos();
  let dragState = null; // { pointerId, startX, startY, origCenterX, origBottomY, moved }

  function loadSavedDragPos() {
    try {
      const raw = window.sessionStorage && window.sessionStorage.getItem(DRAG_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        Number.isFinite(parsed.rx) &&
        Number.isFinite(parsed.ry) &&
        parsed.rx >= 0.05 &&
        parsed.rx <= 0.95 &&
        parsed.ry >= 0.05 &&
        parsed.ry <= 0.98
      ) {
        return { rx: parsed.rx, ry: parsed.ry };
      }
    } catch (e) {}
    return null;
  }

  function saveDragPos(pos) {
    customPos = pos;
    try {
      if (!window.sessionStorage) return;
      if (pos) window.sessionStorage.setItem(DRAG_STORAGE_KEY, JSON.stringify(pos));
      else window.sessionStorage.removeItem(DRAG_STORAGE_KEY);
    } catch (e) {}
    if (resetPosBtn) {
      resetPosBtn.style.display = pos ? "inline-flex" : "none";
    }
  }

  function resetCustomPosition(showNotice = true) {
    saveDragPos(null);
    lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
    position();
    if (showNotice) {
      toast("↺ Đã đặt lại vị trí phụ đề mặc định", 1800);
    }
  }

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

  function getActiveVideoFrameRect() {
    const video = adapter && adapter.findVideo ? adapter.findVideo() : ME.util.findVideo();
    if (!video || !video.getBoundingClientRect) return null;
    const r = video.getBoundingClientRect();
    if (!r || r.width < 80 || r.height < 60) return null;
    return r;
  }

  // Bắt đầu kéo thả khi người dùng nắm vào nút ⠿, thanh ctrl-bar (vùng trống), viền hộp .box, hoặc dòng dịch .vi
  function canStartDragFromEvent(e) {
    if (e.button != null && e.button !== 0) return false;
    const path = e.composedPath ? e.composedPath() : [e.target];
    for (const node of path) {
      if (!node || !node.classList) continue;
      if (node.classList.contains("drag-handle")) return true;
      // Không chặn click vào các nút chức năng trên thanh điều khiển hoặc click/bôi đen từ gốc trên dòng .en
      if (node.classList.contains("cbtn") || node.classList.contains("word")) return false;
      if (node.classList.contains("en")) return false;
      if (node.classList.contains("vi") || node.classList.contains("box-grip")) return true;
    }
    // Cho phép kéo từ phần nền padding của .box hoặc .ctrl-bar
    return path.includes(ctrlBar) || path.includes(box);
  }

  function onPointerDown(e) {
    if (!canStartDragFromEvent(e)) return;
    const targetEl = stack || box;
    if (!targetEl) return;

    const sr = targetEl.getBoundingClientRect();
    const origCenterX = sr.width > 0 ? sr.left + sr.width / 2 : e.clientX;
    const origBottomY = sr.height > 0 ? sr.bottom : e.clientY;

    dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origCenterX,
      origBottomY,
      boxWidth: sr.width || 260,
      boxHeight: sr.height || 64,
      moved: false,
    };

    if (stack) stack.classList.add("dragging");
    e.preventDefault();
    e.stopPropagation();
  }

  function onPointerMove(e) {
    if (!dragState) return;
    if (dragState.pointerId != null && e.pointerId != null && e.pointerId !== dragState.pointerId) {
      return;
    }
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < 3) return;
    dragState.moved = true;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const vr = getActiveVideoFrameRect();

    // Giới hạn kéo trong khung video nếu video đang hiển thị rõ, ngược lại kẹp trong viewport
    const minX = vr && vr.width > 160 ? Math.max(40, vr.left + 40) : 60;
    const maxX = vr && vr.width > 160 ? Math.min(vw - 40, vr.right - 40) : vw - 60;
    const minTopY = vr && vr.bottom > 80 && vr.top < vh - 80 ? Math.max(8, vr.top + 8) : 8;
    const maxBottomY =
      vr && vr.bottom > 80 && vr.top < vh - 80 ? Math.min(vh - 8, vr.bottom - 8) : vh - 8;

    const halfH = Math.min(dragState.boxHeight, Math.max(36, (maxBottomY - minTopY) * 0.6));
    const nextCenterX = Math.min(maxX, Math.max(minX, dragState.origCenterX + dx));
    const nextBottomY = Math.min(
      maxBottomY,
      Math.max(minTopY + halfH, dragState.origBottomY + dy)
    );

    if (vr && vr.width > 120 && vr.height > 90) {
      const rx = Math.min(0.95, Math.max(0.05, (nextCenterX - vr.left) / vr.width));
      const ry = Math.min(0.98, Math.max(0.08, (nextBottomY - vr.top) / vr.height));
      customPos = { rx, ry };
    } else {
      customPos = {
        rx: Math.min(0.95, Math.max(0.05, nextCenterX / vw)),
        ry: Math.min(0.98, Math.max(0.08, nextBottomY / vh)),
      };
    }

    lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: lastPos.compact };
    position();
  }

  function onPointerUp(e) {
    if (!dragState) return;
    if (dragState.pointerId != null && e.pointerId != null && e.pointerId !== dragState.pointerId) {
      return;
    }
    const wasMoved = dragState.moved;
    dragState = null;
    if (stack) stack.classList.remove("dragging");
    if (wasMoved && customPos) {
      saveDragPos(customPos);
    }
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
        .stack{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);display:none;
          flex-direction:column;align-items:center;gap:5px;pointer-events:none;
          will-change:left,top,bottom;touch-action:none;}
        .stack.dragging,.stack.dragging *{cursor:grabbing !important;user-select:none !important;}
        .box{position:relative;display:none;width:max-content;box-sizing:border-box;
          max-width:min(90vw,var(--me-max-width,1100px));padding:6px 14px;border-radius:6px;
          background:rgba(0,0,0,var(--me-bg-alpha,.78));text-align:center;
          font-family:system-ui,"Segoe UI","Hiragino Kaku Gothic ProN","Yu Gothic UI","Meiryo","Microsoft YaHei","PingFang SC","Noto Sans CJK JP","Malgun Gothic",Arial,sans-serif;
          text-shadow:0 1px 2px #000;transition:opacity .12s ease;pointer-events:auto;cursor:grab;}
        .box-grip{position:absolute;top:2px;left:50%;transform:translateX(-50%);width:28px;height:4px;
          border-radius:999px;background:rgba(255,255,255,.28);opacity:0;transition:opacity .15s;cursor:grab;}
        .box:hover .box-grip{opacity:1;}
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
          font-weight:var(--me-vi-weight,600);line-height:1.35;pointer-events:auto;user-select:none;cursor:grab;}

        .ctrl-bar{display:none;align-items:center;gap:3px;padding:3px 7px;border-radius:999px;
          background:rgba(18,20,30,.72);backdrop-filter:blur(6px);
          border:1px solid rgba(255,255,255,.14);pointer-events:auto;
          opacity:.42;transition:opacity .16s ease,background .16s ease;
          font:600 11.5px/1 system-ui,"Segoe UI",Arial,sans-serif;user-select:none;cursor:grab;}
        .ctrl-bar:hover,.ctrl-bar.pinned,.stack.dragging .ctrl-bar{opacity:.96;background:rgba(18,20,30,.92);}
        .drag-handle{border:0;background:transparent;color:rgba(255,255,255,.72);cursor:grab;
          padding:4px 5px;border-radius:999px;font:700 12px/1 system-ui,sans-serif;letter-spacing:-1px;}
        .drag-handle:hover{background:rgba(255,255,255,.16);color:#fff;}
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
          <div class="box-grip" title="Kéo để di chuyển vị trí phụ đề (nhấp đúp để đặt lại)"></div>
          <div class="reading"></div><div class="en"></div><div class="vi"></div>
        </div>
        <div class="ctrl-bar" role="toolbar" aria-label="Điều khiển học tập Mini Ejoy">
          <button class="drag-handle" type="button" title="Giữ chuột để kéo phụ đề tới vị trí bất kỳ (nhấp đúp để đặt lại)">⠿</button>
          <button class="cbtn reset-pos" type="button" title="Đặt lại vị trí phụ đề mặc định" style="display:none">↺</button>
          <span class="sep"></span>
          <button class="cbtn" data-cmd="prev-subtitle" type="button" title="Câu trước (Alt + ,)">⏮</button>
          <button class="cbtn" data-cmd="repeat-subtitle" type="button" title="Lặp lại câu hiện tại (Alt + R)">🔁</button>
          <button class="cbtn" data-cmd="next-subtitle" type="button" title="Câu sau (Alt + .)">⏭</button>
          <span class="sep"></span>
          <button class="cbtn" data-cmd="toggle-dubbing" type="button" title="🎧 Thuyết minh tiếng Việt — vừa nghe vừa gõ code (Alt + V)">🎧 Dub</button>
          <button class="cbtn" data-cmd="toggle-shadowing" type="button" title="Shadowing: tự dừng cuối mỗi câu (Alt + S)">🗣</button>
          <button class="cbtn" data-cmd="bookmark-subtitle" type="button" title="Lưu Bookmark câu hiện tại (Alt + B)">🔖</button>
          <button class="cbtn" data-cmd="explain-sentence" type="button" title="💡 Giải thích câu bằng AI (Alt + G)">💡</button>
          <span class="sep"></span>
          <button class="cbtn" data-cmd="toggle-english" type="button" title="Bật/tắt dòng gốc (Alt + 1)">EN</button>
          <button class="cbtn" data-cmd="toggle-vietnamese" type="button" title="Bật/tắt dòng dịch (Alt + 2)">VI</button>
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
    dragHandleBtn = shadow.querySelector(".drag-handle");
    resetPosBtn = shadow.querySelector(".reset-pos");
    toastEl = shadow.querySelector(".toast");

    if (resetPosBtn) {
      resetPosBtn.style.display = customPos ? "inline-flex" : "none";
      resetPosBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        resetCustomPosition(true);
      });
    }

    if (dragHandleBtn) {
      dragHandleBtn.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        resetCustomPosition(true);
      });
    }

    const boxGrip = shadow.querySelector(".box-grip");
    if (boxGrip) {
      boxGrip.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        resetCustomPosition(true);
      });
    }

    if (stack) {
      stack.addEventListener("pointerdown", onPointerDown);
      stack.addEventListener("mousedown", onPointerDown);
    }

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
      if (window.addEventListener) {
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        window.addEventListener("mousemove", onPointerMove, { passive: true });
        window.addEventListener("pointerup", onPointerUp, { passive: true });
        window.addEventListener("mouseup", onPointerUp, { passive: true });
        window.addEventListener("pointercancel", onPointerUp, { passive: true });
        window.addEventListener(
          "resize",
          () => {
            lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
            position();
          },
          { passive: true }
        );
        window.addEventListener(
          "scroll",
          () => {
            lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
            position();
          },
          { passive: true }
        );
      }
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
    const dubSupported = !!(
      ME.dubbing &&
      ME.dubbing.isSupportedSite &&
      ME.dubbing.isSupportedSite()
    );
    const dubOn = !!(dubSupported && C.dubbingEnabled);

    const key = [
      showCtrl ? 1 : 0,
      loopLabel,
      dubSupported ? 1 : 0,
      dubOn ? 1 : 0,
      C.shadowingMode ? 1 : 0,
      state.shadowPaused ? 1 : 0,
      bmLabel,
      showOrigOn ? 1 : 0,
      origBtnLabel,
      C.showVietnamese ? 1 : 0,
      tgtBtnLabel,
      rateLabel,
      transcriptOpen ? 1 : 0,
      customPos ? 1 : 0,
    ].join("|");

    if (lastRender.ctrlKey === key) return showCtrl;
    lastRender.ctrlKey = key;

    ctrlBar.style.display = showCtrl ? "inline-flex" : "none";
    ctrlBar.classList.toggle("pinned", !!(loop.active || state.shadowPaused || transcriptOpen || dubOn));
    if (resetPosBtn) {
      resetPosBtn.style.display = customPos ? "inline-flex" : "none";
    }

    if (ctrlBtns["toggle-dubbing"]) {
      ctrlBtns["toggle-dubbing"].style.display = dubSupported ? "inline-flex" : "none";
      ctrlBtns["toggle-dubbing"].classList.toggle("on", dubOn);
    }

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
    if (!a) {
      targetEl.style.visibility = "hidden";
      return;
    }
    targetEl.style.visibility = "visible";

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const vr = getActiveVideoFrameRect();

    // Tính toạ độ tâm ngang (centerX) và đáy hộp phụ đề (bottomY tính từ đỉnh viewport xuống)
    let centerX = a.x;
    let bottomY = a.y;

    if (customPos) {
      if (vr && vr.width > 120 && vr.height > 90) {
        centerX = vr.left + customPos.rx * vr.width;
        bottomY = vr.top + customPos.ry * vr.height;
      } else {
        centerX = customPos.rx * vw;
        bottomY = customPos.ry * vh;
      }
    }

    const s = settings();
    const configuredMax = Math.round(Number(s.maxWidth) || 1100);
    const edgeDist = Math.min(centerX, vw - centerX);
    const viewportSafeMax = Math.max(160, Math.floor(edgeDist * 2 - 16));
    const adapterMax = a.maxWidth ? Math.round(a.maxWidth) : Infinity;
    const effectiveMax = Math.min(configuredMax, viewportSafeMax, adapterMax);

    const margin = customPos ? 0 : Math.round(Number(C.marginPx) || 0);
    const compact = !!(a.compact || vw < 520);

    // Chiều cao ước tính của stack để kẹp chặt không bao giờ tràn vượt quá đỉnh video / đỉnh màn hình
    const stackRect = targetEl.getBoundingClientRect ? targetEl.getBoundingClientRect() : null;
    const stackH = Math.min(220, Math.max(48, (stackRect && stackRect.height) || 72));

    // Biên trên & biên dưới cho phép trên màn hình (ưu tiên kẹp gọn trong khung <video> đang xem)
    let minTopBound = 8;
    let maxBottomBound = vh - 8;
    if (vr && vr.bottom > 70 && vr.top < vh - 70) {
      minTopBound = Math.max(8, vr.top + 8);
      maxBottomBound = Math.min(vh - 8, vr.bottom - 8);
    }

    let top = "auto";
    let bottom = "auto";

    if (!customPos && (C.position || "bottom") === "top") {
      const rawTop = Math.round((vr ? vr.top : 0) + 12 + margin);
      const clampedTop = Math.min(Math.max(minTopBound, rawTop), Math.max(minTopBound, maxBottomBound - stackH));
      top = clampedTop + "px";
    } else {
      // bottom CSS = khoảng cách từ đáy viewport lên đáy .stack
      const desiredBottomY = bottomY - margin;
      const minBottomY = Math.min(maxBottomBound, minTopBound + stackH);
      const clampedBottomY = Math.min(maxBottomBound, Math.max(minBottomY, desiredBottomY));
      bottom = Math.round(vh - clampedBottomY) + "px";
    }

    // Kẹp ngang tâm phụ đề luôn nằm gọn trong khung video / viewport
    const minCenterX = vr && vr.width > 160 ? Math.max(60, vr.left + 60) : 60;
    const maxCenterX = vr && vr.width > 160 ? Math.min(vw - 60, vr.right - 60) : vw - 60;
    const clampedX = Math.round(Math.min(maxCenterX, Math.max(minCenterX, centerX)));

    const left = clampedX + "px";
    const maxWidth = effectiveMax + "px";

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
    resetCustomPosition,
    getCustomPosition: () => (customPos ? { ...customPos } : null),
    getShadowRoot: () => shadow || null,
    getEnglishElement: () => enEl || null,
    getEnglishText: () => lastRender.en || "",
    getSentenceText: () =>
      (ME.engine && ME.engine.state && ME.engine.state.sentenceText) || lastRender.en || "",
  };
})();
