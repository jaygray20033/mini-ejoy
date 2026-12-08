// Phím tắt & điều khiển học tập (Phase 4C Auto-pause + Phase 5 Điều khiển học tập).
//
// Phím tắt mặc định (chỉ nhận khi giữ Alt, không xung đột phím gốc của player/trình duyệt):
// - Alt + , (Comma) : Câu trước (prev-subtitle)
// - Alt + . (Period): Câu sau (next-subtitle)
// - Alt + R         : Lặp câu hiện tại 3x -> ∞ -> Tắt (repeat-subtitle)
// - Alt + T         : Bật/tắt toàn bộ phụ đề (toggle-subtitles)
// - Alt + 1         : Bật/tắt dòng tiếng Anh (toggle-english)
// - Alt + 2         : Bật/tắt dòng tiếng Việt (toggle-vietnamese)
// - Alt + P         : Bật/tắt Auto-pause khi rê chuột tra từ (toggle-autopause)
// - Alt + S         : Bật/tắt Auto-pause cuối câu / Shadowing (toggle-shadowing)
// - Alt + B         : Lưu Bookmark câu hiện tại (bookmark-subtitle)
// - Alt + H         : Mở/đóng bảng Transcript song ngữ (toggle-transcript)
(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.playerControls) return;
  const C = ME.config;

  const hoverSources = new Set();
  const lastCmdAt = new Map();
  const DEDUPE_MS = 160;

  let pausedByHover = false;
  let resumeTimer = 0;
  let onToggleMain = null;
  let controlsBound = false;

  function resetHoverState() {
    hoverSources.clear();
    pausedByHover = false;
    clearTimeout(resumeTimer);
    resumeTimer = 0;
  }

  const KEY_TO_COMMAND = {
    Comma: "prev-subtitle",
    Period: "next-subtitle",
    KeyR: "repeat-subtitle",
    KeyT: "toggle-subtitles",
    Digit1: "toggle-english",
    Digit2: "toggle-vietnamese",
    KeyP: "toggle-autopause",
    KeyS: "toggle-shadowing",
    KeyB: "bookmark-subtitle",
    KeyG: "explain-sentence",
    KeyH: "toggle-transcript",
    KeyV: "toggle-dubbing",
  };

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
      if (ME.aiModal && ME.aiModal.isOpen && ME.aiModal.isOpen()) return;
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

  function executeCommand(command, source = "shortcut") {
    if (!command) return false;
    const now = Date.now();
    // Chống kích hoạt kép khi Chrome bắn đồng thời manifest.commands và sự kiện keydown.
    if (source !== "toolbar") {
      const prev = lastCmdAt.get(command) || 0;
      if (now - prev < DEDUPE_MS) return false;
      lastCmdAt.set(command, now);
    }

    // Nếu đang dừng vì Shadowing mà người dùng bấm lại nút Shadowing ở trạng thái "⏸ Tiếp", cho phát tiếp luôn.
    if (
      command === "toggle-shadowing" &&
      source === "toolbar" &&
      ME.engine &&
      ME.engine.state &&
      ME.engine.state.shadowPaused
    ) {
      const v = activeVideo();
      if (v && v.paused && !v.ended) {
        ME.engine.state.shadowPaused = false;
        try {
          const p = v.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch (e) {}
        ME.overlay.render(ME.engine.state);
        return true;
      }
    }

    switch (command) {
      case "prev-subtitle":
        return ME.engine ? ME.engine.prevCue() : false;
      case "next-subtitle":
        return ME.engine ? ME.engine.nextCue() : false;
      case "repeat-subtitle":
        if (ME.engine) ME.engine.cycleLoop();
        return true;
      case "toggle-subtitles":
        if (onToggleMain) onToggleMain();
        else if (ME.engine) ME.engine.toggle();
        return true;
      case "toggle-original":
      case "toggle-english": {
        const cur = C.showOriginal != null ? C.showOriginal : C.showEnglish;
        const next = !cur;
        if (ME.settings) ME.settings.update({ showOriginal: next, showEnglish: next });
        ME.overlay.toast(next ? "Đã bật dòng phụ đề gốc" : "Đã tắt dòng phụ đề gốc", 1800);
        return true;
      }
      case "start-picker":
        if (ME.picker && ME.picker.start) ME.picker.start();
        return true;
      case "copy-page-report":
        if (ME.report && ME.report.copyPageReport) {
          return ME.report.copyPageReport();
        }
        return false;
      case "open-subtitle-file":
        if (ME.detectors && ME.detectors.subtitleFile) {
          ME.detectors.subtitleFile.openFileDialog();
        }
        return true;
      case "toggle-debug-hud":
        if (ME.report && ME.report.toggleDebugHud) {
          return ME.report.toggleDebugHud();
        }
        return false;
      case "toggle-vietnamese": {
        const next = !C.showVietnamese;
        if (ME.settings) ME.settings.update({ showVietnamese: next });
        ME.overlay.toast(next ? "Đã bật dòng tiếng Việt" : "Đã tắt dòng tiếng Việt", 1800);
        return true;
      }
      case "toggle-autopause": {
        const next = !C.autoPause;
        if (ME.settings) ME.settings.update({ autoPause: next });
        ME.overlay.toast(
          next ? "⏸ Đã bật Auto-pause khi tra từ" : "▶ Đã tắt Auto-pause khi tra từ",
          2000
        );
        return true;
      }
      case "toggle-shadowing": {
        const next = !C.shadowingMode;
        if (ME.settings) ME.settings.update({ shadowingMode: next });
        ME.overlay.toast(
          next
            ? "🗣 Đã bật chế độ Shadowing (dừng cuối mỗi câu)"
            : "Đã tắt chế độ Shadowing",
          2400
        );
        return true;
      }
      case "bookmark-subtitle":
        if (ME.engine) ME.engine.toggleBookmark();
        return true;
      case "explain-sentence":
        if (ME.aiModal && ME.aiModal.explainSentence) ME.aiModal.explainSentence();
        return true;
      case "summarize-lecture":
        if (ME.aiModal && ME.aiModal.summarizeLecture) ME.aiModal.summarizeLecture();
        return true;
      case "cycle-speed":
        if (ME.engine) ME.engine.cycleSpeed();
        return true;
      case "toggle-transcript":
        if (ME.transcriptPanel && ME.transcriptPanel.toggle) {
          ME.transcriptPanel.toggle();
          if (ME.engine) ME.overlay.render(ME.engine.state);
        }
        return true;
      case "toggle-dubbing":
        if (ME.dubbing && ME.dubbing.toggle) {
          ME.dubbing.toggle();
        }
        return true;
      default:
        return false;
    }
  }

  ME.playerControls = {
    init({ onToggle } = {}) {
      if (onToggle) onToggleMain = onToggle;
      if (controlsBound) return;
      controlsBound = true;

      window.addEventListener(
        "keydown",
        (e) => {
          if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (ME.util.isTypingTarget(e.target)) return;
          const cmd = KEY_TO_COMMAND[e.code];
          if (!cmd) return;
          // Trong iframe không có video thì nhường cho frame chính xử lý
          if (!activeVideo() && window !== window.top) return;
          e.preventDefault();
          executeCommand(cmd, "keydown");
        },
        true
      );

      // Lắng nghe lệnh từ manifest.commands (service worker) hoặc từ Popup.
      try {
        if (chrome && chrome.runtime && chrome.runtime.onMessage) {
          chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
            if (!msg || msg.type !== "player-command") return false;
            if (!activeVideo()) return false;
            const ok = executeCommand(msg.command, "extension");
            if (sendResponse) sendResponse({ ok });
            return false;
          });
        }
      } catch (e) {
        /* bỏ qua */
      }
    },
    executeCommand,
    onHoverEnter,
    onHoverLeave,
    resetHoverState,
  };
})();
