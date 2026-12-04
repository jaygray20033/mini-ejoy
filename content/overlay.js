// Vẽ khung phụ đề (Shadow DOM để CSS của trang không ảnh hưởng).
// - Hai dòng EN/VI bật/tắt độc lập.
// - Màu, cỡ chữ, độ đậm, nền mờ, độ rộng, vị trí trên/dưới lấy từ ME.settings.
// - Khi bật tra từ, dòng EN được bọc <span class="word"> để hover/click.
// - Chỉ ghi DOM khi nội dung/vị trí thật sự đổi -> không chớp, không layout thrashing.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;
  let host, box, enEl, viEl, toastEl, adapter;
  let lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
  let lastRender = { en: null, vi: null, showEn: null, showVi: null, visible: null };
  let toastTimer = 0;

  // Toàn màn hình: khung phải nằm trong phần tử toàn màn hình mới thấy được.
  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent || !host) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  // Chỉ gắn vào DOM khi thật sự cần -> không tạo overlay rỗng ở mọi iframe.
  function ensureMounted() {
    if (!host.parentNode) mount();
  }

  function settings() {
    return (ME.settings && ME.settings.get()) || {};
  }

  // Áp cài đặt vào CSS custom properties của host (Shadow DOM kế thừa biến này).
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
    // Đổi cỡ/vị trí -> cần đặt lại vị trí ở lần vẽ kế tiếp.
    lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
    // Bật/tắt tra từ -> vẽ lại dòng EN (có/không bọc <span class="word">).
    lastRender.en = null;
  }

  function init(a) {
    adapter = a;
    host = document.createElement("div");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .box{position:fixed;display:none;left:50%;transform:translateX(-50%);
          width:max-content;box-sizing:border-box;
          max-width:min(90vw,var(--me-max-width,1100px));padding:6px 14px;border-radius:6px;
          background:rgba(0,0,0,var(--me-bg-alpha,.78));text-align:center;
          font-family:system-ui,Arial,sans-serif;text-shadow:0 1px 2px #000;
          transition:opacity .12s ease;will-change:left,top,bottom;}
        .box.compact{padding:4px 9px;border-radius:5px;}
        .box.compact .en{font-size:max(12px,calc(var(--me-en-size,20px) * .68));}
        .box.compact .vi{font-size:max(13px,calc(var(--me-vi-size,22px) * .68));}
        .en{display:none;color:var(--me-en-color,#fff);font-size:var(--me-en-size,20px);
          font-weight:var(--me-en-weight,500);line-height:1.35;margin-bottom:2px;
          pointer-events:none}
        .en ::selection{background:rgba(106,76,255,.55);color:#fff}
        .word{pointer-events:auto;cursor:help;border-radius:3px;
          transition:background .12s ease}
        .word:hover{background:rgba(255,226,122,.28)}
        .vi{display:none;color:var(--me-vi-color,#ffe27a);font-size:var(--me-vi-size,22px);
          font-weight:var(--me-vi-weight,600);line-height:1.35;pointer-events:none}
        .toast{position:fixed;display:none;left:50%;top:14%;transform:translateX(-50%);
          max-width:min(80vw,640px);padding:9px 16px;border-radius:8px;
          background:rgba(17,17,17,.92);color:#fff;font:500 15px/1.4 system-ui,Arial,sans-serif;
          box-shadow:0 4px 18px rgba(0,0,0,.35);text-align:center;}
      </style>
      <div class="box" role="region" aria-live="polite">
        <div class="en"></div><div class="vi"></div>
      </div>
      <div class="toast" role="status" aria-live="polite"></div>`;
    box = shadow.querySelector(".box");
    enEl = shadow.querySelector(".en");
    viEl = shadow.querySelector(".vi");
    toastEl = shadow.querySelector(".toast");

    applySettings();

    document.addEventListener("fullscreenchange", () => {
      // Đang hiện overlay thì chuyển theo element fullscreen; chưa hiện thì thôi.
      if (host.parentNode) mount();
    });
    // Safari/Edge cũ có thể chỉ bắn tiền tố webkit.
    document.addEventListener("webkitfullscreenchange", () => {
      if (host.parentNode) mount();
    });
  }

  // Udemy tự vẽ chữ Anh, trừ khi ta ẩn nó đi thì overlay phải tự vẽ EN.
  // Coursera adapter.showEnglish = true vì chữ Anh do chính overlay vẽ.
  // Bật tra từ cũng cần overlay vẽ EN để bọc được từng từ.
  function drawEnglish(state) {
    if (!state.enabled || !C.showEnglish) return false;
    return !!(adapter.showEnglish || C.hideNativeCaptions || C.wordLookup);
  }

  // Udemy đang bị ẩn phụ đề gốc -> neo theo đáy câu gốc thay vì mép trên.
  function nativeHidden() {
    return !adapter.showEnglish && !!(C.wordLookup || C.hideNativeCaptions || !C.showEnglish);
  }

  function render(state) {
    if (!box) return;
    const showEn = drawEnglish(state);
    const showVi = !!(state.enabled && C.showVietnamese);
    const enText = showEn ? state.currentText || "" : "";
    const viText = showVi ? state.viText || "" : "";
    const visible = !!(state.enabled && (enText || viText));

    if (lastRender.en !== enText) {
      if (C.wordLookup && ME.words && ME.words.tokenize) {
        enEl.replaceChildren(ME.words.tokenize(enText));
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
    if (lastRender.visible !== visible) {
      box.style.display = visible ? "block" : "none";
      lastRender.visible = visible;
    }

    if (visible) ensureMounted();
    else lastPos = { left: "", top: "", bottom: "", maxWidth: "", compact: null };
  }

  function position() {
    if (!box || box.style.display !== "block") return;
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
    const compact = !!a.compact;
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

    // Chỉ ghi style khi vị trí đổi -> giảm layout thrashing mỗi frame.
    if (
      left === lastPos.left &&
      top === lastPos.top &&
      bottom === lastPos.bottom &&
      maxWidth === lastPos.maxWidth &&
      compact === lastPos.compact
    ) {
      return;
    }
    lastPos = { left, top, bottom, maxWidth, compact };
    box.style.left = left;
    box.style.top = top;
    box.style.bottom = bottom;
    box.style.maxWidth = maxWidth;
    box.classList.toggle("compact", compact);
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

  ME.overlay = { init, render, position, toast, applySettings };
})();
