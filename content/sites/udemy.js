// Adapter Udemy. Udemy KHÔNG dùng video.textTracks mà tự vẽ chữ phụ đề bằng DOM.
// Nếu Udemy đổi giao diện làm mất phụ đề, chỉ cần sửa SELECTOR dưới đây.
(() => {
  const ME = window.MiniEjoy;
  const { findVideo } = ME.util;
  const SELECTOR = '[data-purpose="captions-cue-text"]';

  ME.sites.udemy = {
    id: "udemy",
    showEnglish: false, // Udemy đã tự hiện chữ Anh; mình chỉ thêm chữ Việt phía trên
    captionHint:
      "Hãy bật phụ đề tiếng Anh (CC) trong player để Mini Ejoy hiển thị bản dịch.",
    match: (host) => /(^|\.)udemy\.com$/i.test(host),

    findVideo,

    getText() {
      // innerText giữ khoảng trắng giữa các dòng tốt hơn textContent.
      return [...document.querySelectorAll(SELECTOR)]
        .map((e) => (e.innerText || e.textContent || "").trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    },

    // Udemy không có danh sách cue đầy đủ -> không prefetch được.
    getCues() {
      return [];
    },

    anchor() {
      const el = document.querySelector(SELECTOR);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top - 6 };
      }
      const v = findVideo();
      if (!v) return null;
      const r = v.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom - ME.config.udemyBottomOffset };
    },
  };
})();
