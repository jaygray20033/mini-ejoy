// Phím tắt & điều khiển video (Auto-pause khi tra từ).
// - Alt + T: bật/tắt nhanh phụ đề của extension.
// - Auto-pause: khi người dùng di chuột vào phụ đề tiếng Anh hoặc đang mở popup tra từ,
//   tự động tạm dừng video (chỉ khi trước đó video đang phát); khi rời chuột và đóng popup
//   thì tự phát tiếp nếu bật autoResume. Không đụng tới phím tắt gốc của player.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;

  const hoverSources = new Set();
  let pausedByHover = false;
  let resumeTimer = 0;

  function activeVideo() {
    return (ME.engine && ME.engine.state && ME.engine.state.video) || null;
  }

  function onHoverEnter(source) {
    if (source) hoverSources.add(source);
    clearTimeout(resumeTimer);
    resumeTimer = 0;

    if (!C.autoPause) return;
    const video = activeVideo();
    if (!video || video.paused || video.ended) return;

    try {
      pausedByHover = true;
      video.pause();
    } catch (e) {
      pausedByHover = false;
    }
  }

  function onHoverLeave(source) {
    if (source) hoverSources.delete(source);
    clearTimeout(resumeTimer);

    resumeTimer = setTimeout(() => {
      resumeTimer = 0;
      if (hoverSources.size > 0) return;
      if (ME.wordPopup && ME.wordPopup.isOpen && ME.wordPopup.isOpen()) return;
      if (!pausedByHover) return;

      pausedByHover = false;
      if (!C.autoResume) return;

      const video = activeVideo();
      if (!video || !video.paused || video.ended) return;
      try {
        const p = video.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (e) {
        /* bỏ qua */
      }
    }, 260);
  }

  ME.playerControls = {
    init({ onToggle }) {
      window.addEventListener(
        "keydown",
        (e) => {
          if (!e.altKey || e.code !== "KeyT") return;
          if (ME.util.isTypingTarget(e.target)) return;
          e.preventDefault();
          onToggle();
        },
        true
      );
    },
    onHoverEnter,
    onHoverLeave,
  };
})();
