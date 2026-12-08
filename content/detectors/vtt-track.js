// Detector #4: Đọc thẻ <track src="..."> bằng cách tải VTT/SRT qua Service Worker (Phase 10A).
// Hữu ích khi trang gắn <track src> nhưng player tuỳ biến tắt textTracks hoặc khác miền (CORS).
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  const fetchedByUrl = new Map(); // url -> { status: 'loading'|'ready'|'error', cues: [], lang: '' }

  function pickTrackElement(video, sourceLang = "en", targetLang = "vi") {
    const scope = video || document;
    const els = [...scope.querySelectorAll("track[src]")];
    if (!els.length) return null;
    const L = window.MiniEjoyLangs;

    for (const el of els) {
      const srclang = el.getAttribute("srclang") || el.getAttribute("lang") || "";
      const kind = (el.getAttribute("kind") || "subtitles").toLowerCase();
      if (kind === "metadata" || kind === "chapters") continue;
      if (L && L.matchesSourceLang) {
        if (L.matchesSourceLang(srclang || (sourceLang === "auto" ? "en" : ""), sourceLang, targetLang)) {
          return el;
        }
      } else if (!srclang || /^en/i.test(srclang)) {
        return el;
      }
    }
    return sourceLang === "auto" ? els[0] : null;
  }

  function ensureLoaded(url, lang) {
    if (fetchedByUrl.has(url)) return fetchedByUrl.get(url);
    const entry = { status: "loading", cues: [], lang };
    fetchedByUrl.set(url, entry);

    try {
      chrome.runtime.sendMessage({ type: "fetch-vtt", url }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok || typeof res.text !== "string") {
          entry.status = "error";
          return;
        }
        entry.cues = ME.parseVTT ? ME.parseVTT(res.text) : [];
        entry.status = entry.cues.length ? "ready" : "error";
      });
    } catch (e) {
      entry.status = "error";
    }
    return entry;
  }

  ME.detectors.vttTrack = {
    id: "vtt-track",
    priority: 4,
    label: "Thẻ <track src> VTT",

    reset() {
      fetchedByUrl.clear();
    },

    probe(ctx) {
      const video = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
      if (!video) return null;

      const sourceLang = (ctx && ctx.sourceLang) || ME.config.sourceLang || "en";
      const targetLang = (ctx && ctx.targetLang) || ME.config.targetLang || "vi";
      const trackEl = pickTrackElement(video, sourceLang, targetLang);
      if (!trackEl || !trackEl.src) return null;

      const lang = trackEl.getAttribute("srclang") || trackEl.getAttribute("lang") || "";
      const record = ensureLoaded(trackEl.src, lang);
      if (record.status !== "ready" || !record.cues.length) return null;

      const vt = Number(video.currentTime) || 0;
      const active = record.cues.filter((c) => vt >= c.start && vt <= c.end);
      if (!active.length) return null;
      let maxStart = active[0].start;
      for (let i = 1; i < active.length; i++) {
        if (active[i].start > maxStart) maxStart = active[i].start;
      }
      const newest = active.filter((c) => Math.abs(c.start - maxStart) <= 0.08);
      const text = newest
        .map((c) => (ME.util && ME.util.cleanCue ? ME.util.cleanCue(c.text) : c.text))
        .filter(Boolean)
        .join(" ")
        .trim();
      if (!text) return null;

      return {
        detectorId: "vtt-track",
        text,
        lang,
        showOriginal: false,
        anchor() {
          const r = video.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.bottom - 66 };
        },
        getCues: () => record.cues,
      };
    },
  };
})();
