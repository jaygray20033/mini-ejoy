// Detector #6 (và ghi đè chủ động khi người học nạp file): Nạp file phụ đề rời .srt / .vtt (Phase 10A & 10F).
// Cho phép xem phụ đề song ngữ + tra từ ngay cả trên trang không có phụ đề, video nội bộ hoặc DRM/canvas.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  let loadedCues = []; // [{ start, end, text }]
  let fileName = "";
  let offsetSec = 0;
  let fileInput = null;

  function loadRawContent(rawText, name = "subtitles.srt") {
    const cues = ME.parseVTT ? ME.parseVTT(String(rawText || "")) : [];
    if (!cues.length) {
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("⚠️ Không đọc được câu phụ đề nào từ file " + name, 4000);
      }
      return { ok: false, count: 0 };
    }
    loadedCues = cues;
    fileName = name;
    offsetSec = 0;
    if (ME.overlay && ME.overlay.toast) {
      ME.overlay.toast(`📂 Đã nạp ${cues.length} câu phụ đề từ "${name}"`, 3500);
    }
    return { ok: true, count: cues.length, fileName };
  }

  function clearFile() {
    loadedCues = [];
    fileName = "";
    offsetSec = 0;
  }

  function openFileDialog() {
    if (!fileInput) {
      fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".srt,.vtt,text/vtt,application/x-subrip,text/plain";
      fileInput.style.display = "none";
      fileInput.addEventListener("change", async () => {
        const f = fileInput.files && fileInput.files[0];
        fileInput.value = "";
        if (!f) return;
        try {
          const text = await f.text();
          loadRawContent(text, f.name);
        } catch (e) {
          if (ME.overlay && ME.overlay.toast) {
            ME.overlay.toast("⚠️ Lỗi đọc file phụ đề: " + (e.message || e), 4000);
          }
        }
      });
      (document.body || document.documentElement).appendChild(fileInput);
    }
    fileInput.click();
  }

  ME.detectors.subtitleFile = {
    id: "subtitle-file",
    priority: 6,
    label: "File .srt/.vtt tải lên",
    loadRawContent,
    clearFile,
    openFileDialog,
    hasLoadedFile: () => loadedCues.length > 0,
    getFileName: () => fileName,
    adjustOffset(deltaSec) {
      offsetSec = Math.round((offsetSec + Number(deltaSec || 0)) * 10) / 10;
      return offsetSec;
    },
    getOffset: () => offsetSec,

    probe(ctx) {
      if (!loadedCues.length) return null;
      const video = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
      if (!video) return null;

      const vt = (Number(video.currentTime) || 0) - offsetSec;
      const active = loadedCues.filter((c) => vt >= c.start && vt <= c.end);
      const text = active
        .map((c) => (ME.util && ME.util.cleanCue ? ME.util.cleanCue(c.text) : c.text))
        .filter(Boolean)
        .join(" ")
        .trim();
      if (!text) return null;

      return {
        detectorId: "subtitle-file",
        fileName,
        text,
        lang: "",
        showOriginal: true, // File rời không có chữ gốc trên player nên overlay luôn vẽ cả dòng gốc + dòng dịch
        anchor() {
          const r = video.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.bottom - 66 };
        },
        getCues: () =>
          loadedCues.map((c) => ({
            start: Math.max(0, c.start + offsetSec),
            end: Math.max(0, c.end + offsetSec),
            text: c.text,
          })),
      };
    },
  };
})();
