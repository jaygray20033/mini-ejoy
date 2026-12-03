// Đọc file phụ đề VTT/SRT thành danh sách câu: [{ start, end, text }] (giây).
// Dùng cho "dịch trước" (prefetch) và transcript.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  function toSeconds(t) {
    const clean = String(t || "").trim().replace(",", ".");
    const parts = clean.split(":").map(parseFloat);
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function cleanText(html) {
    const raw = String(html || "").replace(/<br\s*\/?>/gi, " ");
    try {
      const doc = new DOMParser().parseFromString(raw, "text/html");
      return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }
  }

  ME.parseVTT = function (raw) {
    const cues = [];
    const text = String(raw || "")
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n");

    for (const block of text.split(/\n{2,}/)) {
      const lines = block.split("\n").filter((l) => l.trim() !== "");
      if (!lines.length) continue;

      const timingIndex = lines.findIndex((l) => l.includes("-->"));
      if (timingIndex < 0) continue;

      const [left, right] = lines[timingIndex].split("-->");
      if (!left || !right) continue;

      const start = toSeconds(left);
      const end = toSeconds(right.trim().split(/\s+/)[0]);
      const cueText = cleanText(lines.slice(timingIndex + 1).join(" "));
      if (!cueText || end <= start) continue;

      cues.push({ start, end, text: cueText });
    }

    return cues.sort((a, b) => a.start - b.start);
  };
})();
