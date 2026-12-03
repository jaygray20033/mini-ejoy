// Đọc file phụ đề VTT/SRT thành danh sách câu: [{ start, end, text }] (giây).
// Chưa dùng ở bản hiện tại; sẽ cần cho "dịch trước" và transcript (Phase 3/5).
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  function toSeconds(t) {
    const p = t.replace(",", ".").split(":").map(parseFloat);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }

  ME.parseVTT = function (raw) {
    const cues = [];
    const blocks = String(raw).replace(/\r/g, "").split(/\n\n+/);
    for (const b of blocks) {
      const lines = b.split("\n");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) continue;
      const m = lines[i].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
      if (!m) continue;
      const text = lines.slice(i + 1).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (text) cues.push({ start: toSeconds(m[1]), end: toSeconds(m[2]), text });
    }
    return cues;
  };
})();
