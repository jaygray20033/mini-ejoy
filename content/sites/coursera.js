// Adapter Coursera. Coursera dùng thẻ <track> (file .vtt), track tiếng Anh có language "en".
// Ban đầu track ở mode "disabled"; ta đặt "hidden" để trình duyệt nạp cue mà không tự vẽ.
(() => {
  const ME = window.MiniEjoy;
  const { findVideo, pickEnglishTrack, activeTrackCues, allTrackCues } = ME.util;

  function enTrack() {
    const v = findVideo();
    if (!v) return null;
    return pickEnglishTrack(v);
  }

  function enTrackElement(track) {
    const v = findVideo();
    if (!v) return null;
    const els = [...v.querySelectorAll('track[kind="captions"], track[kind="subtitles"]')];
    if (track) {
      const exact = els.find(
        (el) =>
          (el.srclang || el.getAttribute("srclang") || "") === track.language &&
          (el.label || el.getAttribute("label") || "") === track.label
      );
      if (exact) return exact;
    }
    return (
      els.find((el) => /^en(-|$)/i.test(el.srclang || el.getAttribute("srclang") || "")) ||
      els[0] ||
      null
    );
  }

  function setTrackMode(track, mode) {
    if (!track || track.mode === mode) return;
    try {
      track.mode = mode;
    } catch (e) {
      ME.warn("Không đổi được mode track Coursera:", e);
    }
  }

  ME.sites.coursera = {
    id: "coursera",
    showEnglish: true, // Coursera: mình tự vẽ cả chữ Anh lẫn chữ Việt
    captionHint:
      "Chưa thấy phụ đề tiếng Anh. Hãy thử bật CC hoặc kiểm tra bài học có phụ đề EN.",
    match: (host) => /(^|\.)coursera\.org$/i.test(host),

    findVideo,

    prepare() {
      // Gọi khi bắt đầu / đổi video: nạp cue ngay cả khi video chưa play.
      // Nếu người dùng đang tắt phụ đề thì trả track về "showing" như onToggle.
      const enabled = !ME.engine || !ME.engine.state || ME.engine.state.enabled;
      setTrackMode(enTrack(), enabled ? "hidden" : "showing");
    },

    getText(state) {
      if (state && !state.enabled) return "";
      const t = enTrack();
      if (!t) return "";
      setTrackMode(t, "hidden");
      return activeTrackCues(t).join(" ");
    },

    getCues() {
      return allTrackCues(enTrack());
    },

    // Dự phòng 4B: nếu trình duyệt không nạp được cue, service worker fetch VTT.
    getVttUrl() {
      const t = enTrack();
      const el = enTrackElement(t);
      const src = el && (el.src || el.getAttribute("src"));
      if (!src) return "";
      try {
        return new URL(src, location.href).href;
      } catch (e) {
        return "";
      }
    },

    anchor() {
      const v = findVideo();
      if (!v) return null;
      const r = v.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom - ME.config.courseraBottomOffset };
    },

    onToggle(enabled) {
      setTrackMode(enTrack(), enabled ? "hidden" : "showing");
    },
  };
})();
