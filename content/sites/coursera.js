// Adapter Coursera. Coursera dùng thẻ <track> (file .vtt), track tiếng Anh có language "en".
// Ban đầu track ở mode "disabled"; ta đặt "hidden" để trình duyệt nạp cue mà không tự vẽ.
(() => {
  const ME = window.MiniEjoy;

  function cleanCue(text) {
    const doc = new DOMParser().parseFromString(text || "", "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  function enTrack() {
    const v = document.querySelector("video");
    if (!v) return null;
    const tracks = [...v.textTracks];
    return (
      tracks.find((t) => t.language === "en") ||
      tracks.find((t) => /^en/i.test(t.language)) ||
      null
    );
  }

  ME.sites.coursera = {
    id: "coursera",
    showEnglish: true, // Coursera: mình tự vẽ cả chữ Anh lẫn chữ Việt
    match: (host) => /coursera\.org$/.test(host),
    getText(state) {
      if (!state.enabled) return "";
      const t = enTrack();
      if (!t) return "";
      if (t.mode !== "hidden") t.mode = "hidden";
      const cues = t.activeCues ? [...t.activeCues] : [];
      return cues.map((c) => cleanCue(c.text)).filter(Boolean).join(" ");
    },
    anchor() {
      const v = document.querySelector("video");
      if (!v) return null;
      const r = v.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom - ME.config.courseraBottomOffset };
    },
    onToggle(enabled) {
      const t = enTrack();
      if (t) t.mode = enabled ? "hidden" : "showing"; // tắt thì trả phụ đề Anh gốc về
    },
  };
})();
