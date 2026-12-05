// Detector #3: Đọc chuẩn HTML5 video.textTracks cho MỌI trang web có <video> (Phase 10A & 10E).
// Tự động chọn track khớp ngôn ngữ nguồn cài đặt (en / ja / zh / ko / auto != targetLang) và đặt mode='hidden'.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  function pickTrackForVideo(video, desiredSource, targetLang) {
    if (!video || !video.textTracks) return null;
    if (window.MiniEjoyLangs && window.MiniEjoyLangs.pickBestTrack) {
      return window.MiniEjoyLangs.pickBestTrack(video.textTracks, desiredSource, targetLang);
    }
    return ME.util && ME.util.pickEnglishTrack ? ME.util.pickEnglishTrack(video) : null;
  }

  ME.detectors.textTracks = {
    id: "text-tracks",
    priority: 3,
    label: "HTML5 video.textTracks",

    probe(ctx) {
      const video = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
      if (!video || !video.textTracks || !video.textTracks.length) return null;

      const sourceLang = (ctx && ctx.sourceLang) || ME.config.sourceLang || "en";
      const targetLang = (ctx && ctx.targetLang) || ME.config.targetLang || "vi";
      const track = pickTrackForVideo(video, sourceLang, targetLang);
      if (!track) return null;

      // Đặt hidden để trình duyệt vẫn nạp activeCues mà không vẽ chồng phụ đề gốc của trình duyệt
      if (ctx && ctx.enabled !== false && track.mode !== "hidden") {
        try {
          track.mode = "hidden";
        } catch (e) {}
      }

      const cues = ME.util && ME.util.activeTrackCues ? ME.util.activeTrackCues(track) : [];
      const text = cues.join(" ").replace(/\s+/g, " ").trim();
      if (!text) return null;

      return {
        detectorId: "text-tracks",
        text,
        lang: String(track.language || "").trim(),
        showOriginal: true, // track đã đặt hidden nên overlay tự vẽ dòng ngôn ngữ gốc
        anchor() {
          const r = video.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.bottom - 64 };
        },
        getCues() {
          return ME.util && ME.util.allTrackCues ? ME.util.allTrackCues(track) : [];
        },
      };
    },
  };
})();
