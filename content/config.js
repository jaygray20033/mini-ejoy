// Cài đặt chung + giá trị mặc định (phần người dùng chỉnh nằm ở trang Options).
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  const S = window.MiniEjoySettings;
  const d = S.DEFAULTS;

  ME.sites = ME.sites || {};
  ME.detectors = ME.detectors || {};
  ME.config = {
    sourceLang: d.sourceLang || "en",
    targetLang: d.targetLang || "vi",
    translateEngine: d.translateEngine,
    geminiModel: d.geminiModel,
    openrouterModel: d.openrouterModel || "openrouter/free",
    selectionTranslate: d.selectionTranslate !== false,
    readingStyle: d.readingStyle || "natural",
    showOriginal: d.showOriginal !== false,
    showEnglish: d.showOriginal !== false,
    showVietnamese: d.showVietnamese,
    showReading: d.showReading !== false,
    hideNativeCaptions: d.hideNativeCaptions,
    mergeSubtitles: d.mergeSubtitles,
    protectProperNouns: d.protectProperNouns,
    wordLookup: d.wordLookup,
    autoPause: d.autoPause,
    autoResume: d.autoResume,
    showControlBar: d.showControlBar,
    shadowingMode: d.shadowingMode,
    loopCount: d.loopCount,
    dubbingEnabled: !!d.dubbingEnabled,
    dubVoiceProvider: d.dubVoiceProvider || "auto",
    dubVoiceName: d.dubVoiceName || "Kore",
    dubDuckVolume: d.dubDuckVolume != null ? d.dubDuckVolume : 0.15,
    dubVolume: d.dubVolume != null ? d.dubVolume : 1.0,
    dubRate: d.dubRate != null ? d.dubRate : 1.0,
    position: d.position,
    marginPx: d.marginPx,
    viFontSize: d.viFontSize + "px",
    enFontSize: d.enFontSize + "px",
    viColor: d.viColor,
    enColor: d.enColor,
    bgOpacity: d.bgOpacity,
    viFontWeight: d.viFontWeight,
    enFontWeight: d.enFontWeight,
    maxWidth: d.maxWidth,
    theme: d.theme,
    uiLang: d.uiLang,

    courseraBottomOffset: 64, // px từ đáy video lên (tránh thanh điều khiển)
    udemyBottomOffset: 80, // px dự phòng khi không tìm thấy element caption
    youtubeBottomOffset: 64, // px từ đáy player YouTube khi thanh điều khiển tự ẩn
    youtubeControlsOffset: 96, // px từ đáy player YouTube khi thanh điều khiển đang hiện
    youtubeDebounceMs: 250, // chờ chữ YouTube ổn định ngắn gọn (~250 ms) để giảm độ trễ
    youtubeMaxWaitMs: 1100, // ngắt phát câu sớm (~1.1s) khi người nói liên tục không nghỉ
    checkIntervalMs: 100,
    cacheMax: 500,
    prefetchCount: 12, // số cue dịch trước (khi lấy được danh sách cue/VTT)
    prefetchWindowSec: 30, // chỉ dịch trước các cue trong khoảng thời gian này
    captionHintDelayMs: 12000, // chờ bao lâu trước khi nhắc bật CC
    debug: !!d.debug, // bật/tắt trực tiếp trong trang Options
  };

  ME.log = (...args) => {
    if (ME.config.debug) console.log("[MiniEjoy]", ...args);
  };
  ME.warn = (...args) => {
    if (ME.config.debug) console.warn("[MiniEjoy]", ...args);
  };
})();
