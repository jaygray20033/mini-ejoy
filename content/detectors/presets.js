// Detector #2: Các trang đã biết (Presets dạng dữ liệu khai báo + hook đặc thù khi cần).
// Bao gồm: Udemy, Udemy Business, Coursera, YouTube, Bilibili, TED, edX, Khan Academy.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  // Danh sách preset dạng dữ liệu (10A & 10D): dễ thêm trang mới chỉ bằng khai báo selector + vị trí.
  const PRESETS = [
    {
      id: "udemy",
      name: "Udemy / Udemy Business",
      hostPattern: /(^|\.)(udemy|udemybusiness)\.com$/i,
      selectors: [
        '[data-purpose="captions-cue-text"]',
        '[class*="captions-display--captions-cue-text"]',
        ".vjs-text-track-display .vjs-text-track-cue",
      ],
      anchorMode: "above",
      bottomOffset: 80,
      showOriginal: false,
      captionHint:
        "Hãy bật phụ đề (CC) trong player Udemy để Mini Ejoy hiển thị bản dịch.",
      legacySiteKey: "udemy",
    },
    {
      id: "coursera",
      name: "Coursera",
      hostPattern: /(^|\.)coursera\.org$/i,
      selectors: [], // Coursera dùng textTracks (đặt hidden) + VTT fallback trong adapter coursera
      anchorMode: "bottom",
      bottomOffset: 64,
      showOriginal: true,
      captionHint:
        "Video Coursera này chưa có phụ đề phù hợp, hoặc trang chưa nạp xong track phụ đề.",
      legacySiteKey: "coursera",
    },
    {
      id: "youtube",
      name: "YouTube",
      hostPattern: /(^|\.)youtube\.com$/i,
      selectors: [".ytp-caption-segment"],
      anchorMode: "above",
      bottomOffset: 64,
      showOriginal: false,
      captionHint:
        "Hãy bật phụ đề (CC) trên YouTube để Mini Ejoy hiển thị bản dịch.",
      legacySiteKey: "youtube",
    },
    {
      id: "bilibili",
      name: "Bilibili",
      hostPattern: /(^|\.)bilibili\.com$/i,
      selectors: [
        ".bili-subtitle-x-subtitle-panel-text",
        ".bpx-player-subtitle-panel-text",
        ".bilibili-player-video-subtitle .subtitle-item-text",
      ],
      excludeSelectors: [
        ".bili-danmaku-x-dm",
        ".bpx-player-row-dm-wrap",
        "[class*='danmaku']",
      ],
      hideCss:
        "html.mini-ejoy-hide-native :is(.bili-subtitle-x-subtitle-panel-text, .bpx-player-subtitle-panel-text, .bilibili-player-video-subtitle) { opacity: 0 !important; pointer-events: none !important; }",
      anchorMode: "above",
      bottomOffset: 72,
      showOriginal: false,
      defaultSourceLang: "auto",
      captionHint:
        "Hãy bật phụ đề (CC / AI 字幕) dưới góc phải player Bilibili, hoặc dùng 🎯 Chọn phụ đề bằng chuột.",
    },
    {
      id: "ted",
      name: "TED Talks",
      hostPattern: /(^|\.)ted\.com$/i,
      selectors: [
        '[data-testid="player-subtitle"]',
        '[class*="Subtitles"] span',
      ],
      anchorMode: "bottom",
      bottomOffset: 68,
      showOriginal: false,
    },
    {
      id: "edx",
      name: "edX",
      hostPattern: /(^|\.)edx\.org$/i,
      selectors: [".closed-captions.is-visible", ".subtitles-menu li.current"],
      anchorMode: "above",
      bottomOffset: 68,
      showOriginal: false,
    },
  ];

  let presetStyleEl = null;
  let injectedPresetId = "";

  function matchPreset(host = location.hostname) {
    const h = String(host || "").trim();
    return PRESETS.find((p) => p.hostPattern.test(h)) || null;
  }

  function ensurePresetCss(preset) {
    if (!preset || !preset.hideCss) return;
    if (presetStyleEl && injectedPresetId === preset.id) return;
    if (!presetStyleEl) {
      presetStyleEl = document.createElement("style");
      presetStyleEl.setAttribute("data-mini-ejoy-preset-css", "1");
      (document.head || document.documentElement).appendChild(presetStyleEl);
    }
    presetStyleEl.textContent = preset.hideCss;
    injectedPresetId = preset.id;
  }

  function queryPresetDom(preset) {
    if (!preset || !Array.isArray(preset.selectors) || !preset.selectors.length) return [];
    const excludeStr = (preset.excludeSelectors || []).join(", ");
    for (const sel of preset.selectors) {
      try {
        const raw = [...document.querySelectorAll(sel)];
        const filtered = raw.filter((el) => {
          if (el.closest && el.closest("[data-mini-ejoy-host]")) return false;
          if (excludeStr && el.closest && el.closest(excludeStr)) return false;
          return true;
        });
        if (filtered.length) return filtered;
      } catch (e) {}
    }
    return [];
  }

  ME.detectors.presets = {
    id: "preset",
    priority: 2,
    label: "Preset trang đã biết",
    PRESETS,
    matchPreset,

    probe(ctx) {
      const preset = matchPreset();
      if (!preset) return null;
      ensurePresetCss(preset);

      // Nếu có site adapter chuyên biệt (Coursera đặt hidden track, YouTube chống chớp rollup 350ms, Udemy fallback)
      const legacy = preset.legacySiteKey && ME.sites && ME.sites[preset.legacySiteKey];
      if (legacy) {
        if (legacy.prepare) legacy.prepare();
        const text = legacy.getText ? legacy.getText(ctx && ctx.state ? ctx.state : { enabled: true }) : "";
        if (!text) return null;
        return {
          detectorId: `preset:${preset.id}`,
          preset,
          legacyAdapter: legacy,
          text,
          lang: legacy.getDetectedLang ? legacy.getDetectedLang() : "",
          showOriginal: !!legacy.showEnglish,
          anchor: () => legacy.anchor(),
          getCues: legacy.getCues ? () => legacy.getCues() : null,
          getVttUrl: legacy.getVttUrl ? () => legacy.getVttUrl() : null,
        };
      }

      // Preset thuần dữ liệu (Bilibili, TED, edX...)
      const els = queryPresetDom(preset);
      const text = els
        .map((e) => (e.innerText || e.textContent || "").trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!text) return null;

      return {
        detectorId: `preset:${preset.id}`,
        preset,
        text,
        lang: (els[0] && els[0].getAttribute && els[0].getAttribute("lang")) || preset.defaultSourceLang || "",
        showOriginal: !!preset.showOriginal,
        anchor() {
          if (preset.anchorMode === "above" && els[0] && els[0].getBoundingClientRect) {
            const r = els[0].getBoundingClientRect();
            if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top - 6 };
          }
          const v = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
          if (!v) return null;
          const vr = v.getBoundingClientRect();
          return { x: vr.left + vr.width / 2, y: vr.bottom - (preset.bottomOffset || 68) };
        },
      };
    },
  };
})();
