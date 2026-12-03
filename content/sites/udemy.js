// Adapter Udemy. Udemy KHÔNG dùng video.textTracks mà tự vẽ chữ phụ đề bằng DOM.
// Nếu Udemy đổi giao diện làm mất phụ đề, chỉ cần sửa SELECTOR dưới đây.
(() => {
  const ME = window.MiniEjoy;
  const SELECTOR = '[data-purpose="captions-cue-text"]';

  ME.sites.udemy = {
    id: "udemy",
    showEnglish: false, // Udemy đã tự hiện chữ Anh; mình chỉ thêm chữ Việt phía trên
    match: (host) => /udemy\.com$/.test(host),
    getText() {
      return [...document.querySelectorAll(SELECTOR)]
        .map((e) => e.textContent.trim())
        .filter(Boolean)
        .join(" ");
    },
    anchor() {
      const el = document.querySelector(SELECTOR);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top - 6 };
    },
  };
})();
