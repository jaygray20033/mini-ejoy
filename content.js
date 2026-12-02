// Chạy trong trang Udemy / Coursera: đọc phụ đề tiếng Anh, hiện bản dịch tiếng Việt.
(() => {
  if (window.__miniEjoyLoaded) return;
  window.__miniEjoyLoaded = true;

  // ===== CÀI ĐẶT (sửa ở đây nếu muốn) =====
  const TARGET_LANG = "vi";
  const VI_FONT_SIZE = "22px";
  const VI_COLOR = "#ffe27a";
  const EN_FONT_SIZE = "20px";
  const UDEMY_CUE_SELECTOR = '[data-purpose="captions-cue-text"]'; // "địa chỉ" phụ đề Udemy
  const COURSERA_BOTTOM_OFFSET = 64; // px: khoảng cách từ đáy video lên (tránh thanh điều khiển)
  // ========================================

  const hostname = location.hostname;
  const SITE = /udemy\.com$/.test(hostname)
    ? "udemy"
    : /coursera\.org$/.test(hostname)
    ? "coursera"
    : null;
  if (!SITE) return;

  const cache = new Map();
  let enabled = true;
  let currentText = "";
  let viText = "";
  let lastCheck = 0;

  // Bỏ thẻ HTML trong phụ đề (<i>, <b>...), đổi xuống dòng thành khoảng trắng
  function cleanCue(text) {
    const doc = new DOMParser().parseFromString(text || "", "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  // ---------- Bộ đọc phụ đề riêng cho từng trang ----------
  function courseraEnTrack() {
    const v = document.querySelector("video");
    if (!v) return null;
    const tracks = [...v.textTracks];
    return (
      tracks.find((t) => t.language === "en") ||
      tracks.find((t) => /^en/i.test(t.language)) ||
      null
    );
  }

  const adapters = {
    udemy: {
      showEnglish: false, // Udemy đã tự hiện chữ Anh, mình chỉ thêm chữ Việt phía trên
      getText() {
        return [...document.querySelectorAll(UDEMY_CUE_SELECTOR)]
          .map((e) => e.textContent.trim())
          .filter(Boolean)
          .join(" ");
      },
      anchor() {
        const el = document.querySelector(UDEMY_CUE_SELECTOR);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top - 6 };
      },
    },
    coursera: {
      showEnglish: true, // Coursera: mình tự vẽ cả chữ Anh lẫn chữ Việt
      getText() {
        if (!enabled) return "";
        const t = courseraEnTrack();
        if (!t) return "";
        // "hidden" = trình duyệt vẫn nạp phụ đề nhưng không tự vẽ
        if (t.mode !== "hidden") t.mode = "hidden";
        const cues = t.activeCues ? [...t.activeCues] : [];
        return cues.map((c) => cleanCue(c.text)).filter(Boolean).join(" ");
      },
      anchor() {
        const v = document.querySelector("video");
        if (!v) return null;
        const r = v.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.bottom - COURSERA_BOTTOM_OFFSET };
      },
    },
  };
  const adapter = adapters[SITE];

  // ---------- Khung hiển thị (Shadow DOM để CSS của trang không ảnh hưởng) ----------
  const host = document.createElement("div");
  host.style.cssText =
    "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .box{position:fixed;display:none;transform:translateX(-50%);
        max-width:min(85vw,1000px);padding:6px 14px;border-radius:6px;
        background:rgba(0,0,0,.75);text-align:center;
        font-family:system-ui,Arial,sans-serif;text-shadow:0 1px 2px #000;}
      .en{display:none;color:#fff;font-size:${EN_FONT_SIZE};font-weight:500;line-height:1.35;margin-bottom:2px}
      .vi{color:${VI_COLOR};font-size:${VI_FONT_SIZE};font-weight:600;line-height:1.35}
    </style>
    <div class="box"><div class="en"></div><div class="vi"></div></div>`;
  const box = shadow.querySelector(".box");
  const enEl = shadow.querySelector(".en");
  const viEl = shadow.querySelector(".vi");

  // Vào toàn màn hình: khung phải nằm trong phần tử toàn màn hình thì mới thấy
  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (host.parentNode !== parent) parent.appendChild(host);
  }
  mount();
  document.addEventListener("fullscreenchange", mount);

  function render() {
    const showEn = adapter.showEnglish && !!currentText;
    enEl.textContent = showEn ? currentText : "";
    enEl.style.display = showEn ? "block" : "none";
    viEl.textContent = viText;
    box.style.display = enabled && currentText ? "block" : "none";
  }

  async function translate(text) {
    if (cache.has(text)) return cache.get(text);
    try {
      const res = await chrome.runtime.sendMessage({
        type: "translate", text, to: TARGET_LANG,
      });
      if (res && res.ok) {
        cache.set(text, res.text);
        if (cache.size > 500) cache.delete(cache.keys().next().value);
        return res.text;
      }
    } catch (e) {
      /* extension vừa được tải lại: F5 trang là hết */
    }
    return null;
  }

  async function onNewText(text) {
    currentText = text;
    if (!text) {
      viText = "";
      render();
      return;
    }
    const cached = cache.get(text);
    if (cached) {
      viText = cached;
      render();
      return;
    }
    viText = "…";
    render();
    const t = await translate(text);
    if (currentText !== text) return; // câu đã đổi trong lúc chờ dịch
    viText = t || "(không dịch được)";
    render();
  }

  function tick(now) {
    if (now - lastCheck > 100) {
      lastCheck = now;
      const text = adapter.getText();
      if (text !== currentText) onNewText(text);
    }
    if (box.style.display !== "none") {
      const a = adapter.anchor();
      if (a) {
        box.style.left = a.x + "px";
        box.style.bottom = window.innerHeight - a.y + "px";
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // Phím tắt Alt + T: bật/tắt phụ đề tiếng Việt
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey && e.code === "KeyT") {
        enabled = !enabled;
        if (SITE === "coursera") {
          const t = courseraEnTrack();
          if (t) t.mode = enabled ? "hidden" : "showing"; // tắt thì trả phụ đề Anh gốc về
        }
        currentText = ""; // ép đọc lại câu hiện tại ở lần kiểm tra kế tiếp
        viText = "";
        render();
      }
    },
    true
  );
})();
