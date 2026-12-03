// Vẽ khung phụ đề (Shadow DOM để CSS của trang không ảnh hưởng).
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;
  let host, box, enEl, viEl, toastEl, adapter;
  let lastPos = { left: "", bottom: "" };
  let toastTimer = 0;

  // Toàn màn hình: khung phải nằm trong phần tử toàn màn hình mới thấy được.
  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  // Chỉ gắn vào DOM khi thật sự cần -> không tạo overlay rỗng ở mọi iframe.
  function ensureMounted() {
    if (!host.parentNode) mount();
  }

  function init(a) {
    adapter = a;
    host = document.createElement("div");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .box{position:fixed;display:none;transform:translateX(-50%);
          max-width:min(90vw,1100px);padding:6px 14px;border-radius:6px;
          background:rgba(0,0,0,.78);text-align:center;
          font-family:system-ui,Arial,sans-serif;text-shadow:0 1px 2px #000;}
        .en{display:none;color:#fff;font-size:${C.enFontSize};font-weight:500;line-height:1.35;margin-bottom:2px}
        .vi{color:${C.viColor};font-size:${C.viFontSize};font-weight:600;line-height:1.35}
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

    document.addEventListener("fullscreenchange", () => {
      // Đang hiện overlay thì chuyển theo element fullscreen; chưa hiện thì thôi.
      if (host.parentNode) mount();
    });
    // Safari/Edge cũ có thể chỉ bắn tiền tố webkit.
    document.addEventListener("webkitfullscreenchange", () => {
      if (host.parentNode) mount();
    });
  }

  function render(state) {
    const show = !!(state.enabled && state.currentText);
    const showEn = adapter.showEnglish && !!state.currentText;
    enEl.textContent = showEn ? state.currentText : "";
    enEl.style.display = showEn ? "block" : "none";
    viEl.textContent = state.viText || "";
    box.style.display = show ? "block" : "none";
    if (show) ensureMounted();
    else lastPos = { left: "", bottom: "" };
  }

  function position() {
    if (box.style.display !== "block") return;
    const a = adapter.anchor();
    if (!a) return;
    const left = Math.round(a.x) + "px";
    const bottom = Math.round(window.innerHeight - a.y) + "px";
    // Chỉ ghi style khi vị trí đổi -> giảm layout thrashing mỗi frame.
    if (left === lastPos.left && bottom === lastPos.bottom) return;
    lastPos = { left, bottom };
    box.style.left = left;
    box.style.bottom = bottom;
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

  ME.overlay = { init, render, position, toast };
})();
