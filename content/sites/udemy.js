// Adapter Udemy & Udemy Business.
// - Hỗ trợ cả *.udemy.com lẫn *.udemybusiness.com.
// - Ưu tiên đọc DOM phụ đề của player Udemy (gồm cả biến thể class trên Udemy Business);
//   nếu khoá doanh nghiệp dùng thẻ <track> chuẩn HTML5 thì tự động rơi về đọc textTracks.
(() => {
  const ME = window.MiniEjoy;
  const { findVideo, pickEnglishTrack, activeTrackCues, allTrackCues } = ME.util;

  const SELECTORS = {
    cuePrimary: '[data-purpose="captions-cue-text"]',
    cueFallbacks:
      '[data-purpose="captions-cue-text"], [class*="captions-display--captions-cue-text"], .vjs-text-track-display .vjs-text-track-cue',
  };

  function findDomCueElements() {
    const primary = document.querySelectorAll(SELECTORS.cuePrimary);
    if (primary && primary.length) return [...primary];
    return [...document.querySelectorAll(SELECTORS.cueFallbacks)];
  }

  ME.sites.udemy = {
    id: "udemy",
    showEnglish: false, // Udemy đã tự hiện chữ Anh; bật "Ẩn phụ đề gốc" / "Tra từ" thì overlay tự vẽ cả EN + VI
    captionHint:
      "Hãy bật phụ đề tiếng Anh (CC) trong player Udemy để Mini Ejoy hiển thị bản dịch.",
    match: (host) => /(^|\.)(udemy|udemybusiness)\.com$/i.test(host),

    findVideo,

    getText(state) {
      if (state && !state.enabled) return "";
      const els = findDomCueElements();
      if (els.length) {
        return els
          .map((e) => (e.innerText || e.textContent || "").trim())
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      }

      // Dự phòng cho một số bài Udemy Business nhúng video có textTracks thay vì DOM cue.
      const v = findVideo();
      const track = v ? pickEnglishTrack(v) : null;
      if (track && track.mode === "showing") {
        return activeTrackCues(track).join(" ");
      }
      return "";
    },

    getCues() {
      const v = findVideo();
      const track = v ? pickEnglishTrack(v) : null;
      return track ? allTrackCues(track) : [];
    },

    anchor() {
      const els = findDomCueElements();
      const el = els[0] || null;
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
