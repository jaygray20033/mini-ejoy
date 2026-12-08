// Schema cài đặt dùng chung cho content script và trang Options.
// Không phụ thuộc chrome API -> có thể nạp bằng <script> ở bất cứ đâu.
(() => {
  const STORAGE_KEY = "miniEjoySettingsV1";

  const DEFAULTS = {
    showOriginal: true,
    showEnglish: true, // bí danh tương thích ngược của showOriginal
    showVietnamese: true,
    showReading: true, // hiện phiên âm Pinyin/Romaji cho chữ CJK
    sourceLang: "en", // auto | en | ja | zh | ko | fr | de | es
    targetLang: "vi", // vi | en | ja | zh | ko | fr | de | es
    hideNativeCaptions: false,
    mergeSubtitles: true,
    protectProperNouns: false,
    wordLookup: true,
    autoPause: true,
    autoResume: true,
    showControlBar: true,
    shadowingMode: false,
    loopCount: 3,
    dubbingEnabled: false,
    dubVoiceProvider: "auto", // auto | gemini | browser | cloud
    dubVoiceName: "Kore", // Kore | Aoede | Charon | Puck | Fenrir | HoaiMy | NamMinh
    dubDuckVolume: 0.15, // 0 .. 0.6 (mức tiếng giảng viên gốc giữ lại nền)
    dubVolume: 1.0, // 0.1 .. 1.0
    dubRate: 1.0, // 0.85 .. 1.35
    position: "bottom", // bottom | top
    marginPx: 0,
    viFontSize: 22,
    enFontSize: 20,
    viColor: "#ffe27a",
    enColor: "#ffffff",
    bgOpacity: 0.78,
    viFontWeight: 600,
    enFontWeight: 500,
    maxWidth: 1100,
    translateEngine: "auto", // auto | gemini | openrouter | google | mymemory
    geminiModel: "gemini-2.5-flash",
    openrouterModel: "openrouter/free",
    selectionTranslate: true, // hiện nút nổi dịch đoạn bôi đen trên trang
    readingStyle: "natural", // natural | academic | concise
    theme: "auto", // auto | light | dark
    uiLang: "vi", // vi | en
    debug: false,
  };

  const ENGINES = ["auto", "gemini", "openrouter", "google", "mymemory"];
  const READING_STYLES = ["natural", "academic", "concise"];
  const DUB_PROVIDERS = ["auto", "gemini", "browser", "cloud"];
  const DUB_VOICES = ["Kore", "Aoede", "Charon", "Puck", "Fenrir", "HoaiMy", "NamMinh"];
  const POSITIONS = ["bottom", "top"];
  const WEIGHTS = [300, 400, 500, 600, 700, 800];
  const THEMES = ["auto", "light", "dark"];
  const UI_LANGS = ["vi", "en"];
  const SOURCE_LANGS = ["auto", "en", "ja", "zh", "ko", "fr", "de", "es"];
  const TARGET_LANGS = ["vi", "en", "ja", "zh", "ko", "fr", "de", "es"];

  function clamp(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function isColor(value) {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  }

  function sanitizePatch(patch) {
    const out = {};
    if (!patch || typeof patch !== "object") return out;

    for (const key of Object.keys(DEFAULTS)) {
      if (!(key in patch)) continue;
      const value = patch[key];
      switch (key) {
        case "showOriginal":
        case "showEnglish":
        case "showVietnamese":
        case "showReading":
        case "hideNativeCaptions":
        case "mergeSubtitles":
        case "protectProperNouns":
        case "wordLookup":
        case "autoPause":
        case "autoResume":
        case "showControlBar":
        case "shadowingMode":
        case "dubbingEnabled":
        case "selectionTranslate":
        case "debug":
          out[key] = !!value;
          break;
        case "dubVoiceProvider":
          if (DUB_PROVIDERS.includes(value)) out[key] = value;
          break;
        case "dubVoiceName":
          if (DUB_VOICES.includes(value)) out[key] = value;
          break;
        case "dubDuckVolume":
          out[key] = Math.round(clamp(value, 0, 0.6, DEFAULTS[key]) * 100) / 100;
          break;
        case "dubVolume":
          out[key] = Math.round(clamp(value, 0.1, 1, DEFAULTS[key]) * 100) / 100;
          break;
        case "dubRate":
          out[key] = Math.round(clamp(value, 0.85, 1.35, DEFAULTS[key]) * 100) / 100;
          break;
        case "loopCount":
          out[key] = Math.round(clamp(value, 1, 10, DEFAULTS[key]));
          break;
        case "position":
          if (POSITIONS.includes(value)) out[key] = value;
          break;
        case "marginPx":
          out[key] = Math.round(clamp(value, 0, 200, DEFAULTS[key]));
          break;
        case "viFontSize":
          out[key] = Math.round(clamp(value, 12, 48, DEFAULTS[key]));
          break;
        case "enFontSize":
          out[key] = Math.round(clamp(value, 12, 48, DEFAULTS[key]));
          break;
        case "viColor":
        case "enColor":
          if (isColor(value)) out[key] = value.toLowerCase();
          break;
        case "bgOpacity":
          out[key] = Math.round(clamp(value, 0, 1, DEFAULTS[key]) * 100) / 100;
          break;
        case "viFontWeight":
        case "enFontWeight":
          if (WEIGHTS.includes(Number(value))) out[key] = Number(value);
          break;
        case "maxWidth":
          out[key] = Math.round(clamp(value, 400, 1600, DEFAULTS[key]));
          break;
        case "translateEngine":
          if (ENGINES.includes(value)) out[key] = value;
          break;
        case "geminiModel": {
          const model = String(value || "").trim();
          if (/^[a-zA-Z0-9._:-]{2,80}$/.test(model)) out[key] = model;
          break;
        }
        case "openrouterModel": {
          const model = String(value || "").trim();
          if (/^[a-zA-Z0-9._:/-]{2,120}$/.test(model)) out[key] = model;
          break;
        }
        case "readingStyle":
          if (READING_STYLES.includes(value)) out[key] = value;
          break;
        case "theme":
          if (THEMES.includes(value)) out[key] = value;
          break;
        case "uiLang":
          if (UI_LANGS.includes(value)) out[key] = value;
          break;
        case "sourceLang":
          if (SOURCE_LANGS.includes(value)) out[key] = value;
          break;
        case "targetLang":
          if (TARGET_LANGS.includes(value)) out[key] = value;
          break;
      }
    }
    // Đồng bộ hai chiều showOriginal <-> showEnglish để vừa hỗ trợ đa ngôn ngữ (Phase 10)
    // vừa tương thích ngược 100% với cấu hình/bản sao lưu cũ.
    if ("showOriginal" in patch) {
      out.showOriginal = !!patch.showOriginal;
      out.showEnglish = out.showOriginal;
    } else if ("showEnglish" in patch) {
      out.showEnglish = !!patch.showEnglish;
      out.showOriginal = out.showEnglish;
    }
    return out;
  }

  function normalize(value) {
    return { ...DEFAULTS, ...sanitizePatch(value) };
  }

  window.MiniEjoySettings = {
    STORAGE_KEY,
    DEFAULTS,
    ENGINES,
    READING_STYLES,
    DUB_PROVIDERS,
    DUB_VOICES,
    POSITIONS,
    WEIGHTS,
    THEMES,
    UI_LANGS,
    SOURCE_LANGS,
    TARGET_LANGS,
    sanitizePatch,
    normalize,
  };
})();
