// Vẽ khung phụ đề (Shadow DOM để CSS của trang không ảnh hưởng).
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;
  let host, box, enEl, viEl, adapter;

  function mount() {
    // Toàn màn hình: khung phải nằm trong phần tử toàn màn hình mới thấy được
    const parent = document.fullscreenElement || document.body;
    if (host && host.parentNode !== parent) parent.appendChild(host);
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
          max-width:min(85vw,1000px);padding:6px 14px;border-radius:6px;
          background:rgba(0,0,0,.75);text-align:center;
          font-family:system-ui,Arial,sans-serif;text-shadow:0 1px 2px #000;}
        .en{display:none;color:#fff;font-size:${C.enFontSize};font-weight:500;line-height:1.35;margin-bottom:2px}
        .vi{color:${C.viColor};font-size:${C.viFontSize};font-weight:600;line-height:1.35}
      </style>
      <div class="box"><div class="en"></div><div class="vi"></div></div>`;
    box = shadow.querySelector(".box");
    enEl = shadow.querySelector(".en");
    viEl = shadow.querySelector(".vi");
    mount();
    document.addEventListener("fullscreenchange", mount);
  }

  function render(state) {
    const showEn = adapter.showEnglish && !!state.currentText;
    enEl.textContent = showEn ? state.currentText : "";
    enEl.style.display = showEn ? "block" : "none";
    viEl.textContent = state.viText;
    box.style.display = state.enabled && state.currentText ? "block" : "none";
  }

  function position() {
    if (box.style.display === "none") return;
    const a = adapter.anchor();
    if (!a) return;
    box.style.left = a.x + "px";
    box.style.bottom = window.innerHeight - a.y + "px";
  }

  ME.overlay = { init, render, position };
})();
