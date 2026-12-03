// Hàm dùng chung cho các adapter Udemy/Coursera.
// Chỉ phụ thuộc DOM, không gọi mạng.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  function cleanCue(text) {
    const raw = String(text || "");
    if (!raw) return "";
    try {
      const doc = new DOMParser().parseFromString(raw.replace(/<br\s*\/?>/gi, " "), "text/html");
      return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }
  }

  // Chuẩn hoá trước khi hiển thị/dịch: bỏ thẻ HTML, [Music], ♪, gộp khoảng trắng.
  function normalizeCue(text) {
    return cleanCue(text)
      .replace(
        /[[(]\s*(music|applause|laughter|inaudible|silence|sound effect|background noise)\s*[\])]/gi,
        " "
      )
      .replace(/[♪♫♬♩]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Trang có thể có nhiều <video> (preview, quảng cáo...). Ưu tiên video đang hiển thị to nhất.
  function findVideo() {
    const videos = [...document.querySelectorAll("video")];
    if (!videos.length) return null;
    const visible = videos
      .map((v) => ({ v, area: (v.clientWidth || 0) * (v.clientHeight || 0) }))
      .filter((x) => x.area > 0)
      .sort((a, b) => b.area - a.area);
    return (visible[0] && visible[0].v) || videos[0];
  }

  function trackLanguage(t) {
    return String((t && t.language) || "").toLowerCase();
  }

  // Chọn track tiếng Anh: ưu tiên track người làm, tránh bản "Auto"/máy dịch.
  function pickEnglishTrack(video) {
    const v = video || findVideo();
    if (!v || !v.textTracks) return null;
    const tracks = [...v.textTracks].filter((t) => t.kind !== "metadata");
    const english = tracks.filter((t) => /^en/i.test(trackLanguage(t)));
    return (
      english.find(
        (t) => t.kind === "captions" && !/auto|machine|generated/i.test(String(t.label || ""))
      ) ||
      english.find((t) => !/auto|machine|generated/i.test(String(t.label || ""))) ||
      english[0] ||
      tracks.find((t) => /english/i.test(String(t.label || ""))) ||
      null
    );
  }

  function activeTrackCues(track) {
    if (!track || !track.activeCues) return [];
    return [...track.activeCues].map((c) => cleanCue(c.text)).filter(Boolean);
  }

  function allTrackCues(track) {
    if (!track || !track.cues) return [];
    return [...track.cues]
      .map((c) => ({
        start: Number(c.startTime) || 0,
        end: Number(c.endTime) || 0,
        text: cleanCue(c.text),
      }))
      .filter((c) => c.text);
  }

  function videoKey(video) {
    if (!video) return "";
    return String(video.currentSrc || video.src || "");
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  ME.util = {
    cleanCue,
    normalizeCue,
    findVideo,
    pickEnglishTrack,
    activeTrackCues,
    allTrackCues,
    videoKey,
    isTypingTarget,
  };
})();
