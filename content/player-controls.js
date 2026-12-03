// Phím tắt & điều khiển video.
// Hiện có: Alt + T bật/tắt phụ đề tiếng Việt.
// TODO (Phase 4/5): auto-pause khi rê chuột vào phụ đề, lặp câu, câu trước/sau, bookmark.
(() => {
  const ME = window.MiniEjoy;
  ME.playerControls = {
    init({ onToggle }) {
      window.addEventListener(
        "keydown",
        (e) => {
          if (!e.altKey || e.code !== "KeyT") return;
          if (ME.util.isTypingTarget(e.target)) return; // không cướp phím khi đang gõ
          e.preventDefault();
          onToggle();
        },
        true
      );
    },
  };
})();
