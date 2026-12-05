// Bộ từ điển giao diện song ngữ Việt / Anh (Phase 8 & Phase 10) + helper áp theme Sáng/Tối.
// Dùng chung cho Popup, Options và Sổ từ vựng (nạp bằng <script>, không phụ thuộc bundler).
(() => {
  const STRINGS = {
    vi: {
      // Popup
      "popup.showEn": "Hiện dòng phụ đề gốc",
      "popup.showVi": "Hiện dòng bản dịch",
      "popup.showReading": "Phiên âm Pinyin / Romaji",
      "popup.sourceLang": "Ngôn ngữ gốc",
      "popup.autoPause": "Auto-pause khi tra từ",
      "popup.shadowing": "Shadowing (dừng cuối câu)",
      "popup.engine": "Engine dịch",
      "popup.engineAuto": "Tự động",
      "popup.enableSite": "➕ Bật Mini Ejoy trên trang này",
      "popup.pickSub": "🎯 Chọn phụ đề",
      "popup.loadSrt": "📂 Nạp .srt/.vtt",
      "popup.copyReport": "📋 Báo cáo trang",
      "popup.debugHud": "🩺 Bảng Debug",
      "popup.openVocab": "📚 Sổ từ & Câu",
      "popup.openFlashcard": "🃏 Ôn Flashcard",
      "popup.toggleTranscript": "📜 Mở / Đóng Transcript bài đang xem",
      "popup.openOptions": "⚙️ Cài đặt, Đa trang, Gemini & Glossary",

      // Options headers & general
      "opt.subtitle":
        "Phụ đề song ngữ đa ngôn ngữ, tự dò mọi trang video, Gemini AI & Sổ từ · Phiên bản ",
      "opt.openVocab": "📚 Mở Sổ từ vựng",
      "opt.secSub": "Ngôn ngữ, Phụ đề & Tra từ",
      "opt.sourceLang": "Ngôn ngữ phụ đề gốc",
      "opt.targetLang": "Ngôn ngữ đích (bản dịch)",
      "opt.showEn": "Hiện dòng phụ đề gốc",
      "opt.showEnSub": "Dòng ngôn ngữ gốc (Anh / Nhật / Trung…) trong khung phụ đề.",
      "opt.showVi": "Hiện dòng bản dịch",
      "opt.showViSub": "Bản dịch của câu hoàn chỉnh đang phát.",
      "opt.showReading": "Hiện phiên âm Pinyin / Romaji (chữ Nhật / Trung)",
      "opt.hideNative": "Ẩn phụ đề gốc của trang",
      "opt.hideNativeSub":
        "Tránh phụ đề gốc bị vẽ đè hai lần. Bật tra từ hoặc tắt dòng gốc cũng tự ẩn phụ đề gốc.",
      "opt.wordLookup": "Tra từ khi rê/click chuột (hỗ trợ cả Nhật/Trung)",
      "opt.wordLookupSub":
        "Tách từ thông minh (Intl.Segmenter cho Nhật/Trung) để xem IPA/Pinyin/Romaji, phát âm và lưu từ.",
      "opt.autoPause": "Tự tạm dừng video khi tra từ (Auto-pause)",
      "opt.autoResume": "Tự phát tiếp khi rời chuột",
      "opt.showCtrlBar": "Thanh nút điều khiển học tập trên video",
      "opt.shadowing": "Chế độ Shadowing (Auto-pause cuối câu)",
      "opt.loopCount": "Số lần lặp câu mặc định",
      "opt.secUniversal": "Đa trang web: Quy tắc phụ đề & Trang đã bật",
      "opt.secTranslate": "Dịch chuẩn hơn & Gemini AI",
      "opt.mergeSub": "Gộp cue bị cắt đôi thành câu hoàn chỉnh (hỗ trợ cả 。！？)",
      "opt.properNouns": "Tự giữ nguyên từ viết hoa giữa câu",
      "opt.engine": "Engine dịch",
      "opt.clearCache": "Xoá cache",
      "opt.secGlossary": "Từ điển thuật ngữ riêng (Glossary theo cặp ngôn ngữ)",
      "opt.secStyle": "Giao diện & Hệ thống",
      "opt.theme": "Chế độ màu (Theme)",
      "opt.themeAuto": "Theo hệ thống (Tự động)",
      "opt.themeLight": "Sáng (Light)",
      "opt.themeDark": "Tối (Dark)",
      "opt.uiLang": "Ngôn ngữ giao diện",
      "opt.debug": "Ghi log gỡ lỗi (Debug Console)",
      "opt.debugSub": "In log chi tiết [MiniEjoy] (gồm detector đang dùng) trong DevTools Console.",
      "opt.position": "Vị trí phụ đề",
      "opt.resetDefaults": "Khôi phục mặc định",
      "opt.wipeAll": "Xoá toàn bộ dữ liệu",
      "opt.wipeConfirm": "Bấm lần nữa để xác nhận xoá sạch!",
      "opt.saved": "Đã lưu",
      "opt.saving": "Đang lưu…",
      "opt.wipedOk": "Đã xoá toàn bộ dữ liệu và khôi phục mặc định.",
    },
    en: {
      // Popup
      "popup.showEn": "Show original subtitle",
      "popup.showVi": "Show translated line",
      "popup.showReading": "Pinyin / Romaji reading",
      "popup.sourceLang": "Source language",
      "popup.autoPause": "Auto-pause on word hover",
      "popup.shadowing": "Shadowing (pause after sentence)",
      "popup.engine": "Translation engine",
      "popup.engineAuto": "Auto",
      "popup.enableSite": "➕ Enable Mini Ejoy on this site",
      "popup.pickSub": "🎯 Pick subtitle",
      "popup.loadSrt": "📂 Load .srt/.vtt",
      "popup.copyReport": "📋 Copy page report",
      "popup.debugHud": "🩺 Debug HUD",
      "popup.openVocab": "📚 Vocab & Bookmarks",
      "popup.openFlashcard": "🃏 Review Flashcards",
      "popup.toggleTranscript": "📜 Toggle Side Transcript",
      "popup.openOptions": "⚙️ Settings, Sites, Gemini & Glossary",

      // Options headers & general
      "opt.subtitle":
        "Universal multi-language subtitles, smart detector, Gemini AI & Vocab · Version ",
      "opt.openVocab": "📚 Open Vocabulary Book",
      "opt.secSub": "Languages, Subtitles & Word Lookup",
      "opt.sourceLang": "Source subtitle language",
      "opt.targetLang": "Target translation language",
      "opt.showEn": "Show original subtitle line",
      "opt.showEnSub": "Original cue (EN / JA / ZH…) inside subtitle box.",
      "opt.showVi": "Show translated line",
      "opt.showViSub": "Translated complete sentence.",
      "opt.showReading": "Show Pinyin / Romaji reading (CJK)",
      "opt.hideNative": "Hide native player captions",
      "opt.hideNativeSub":
        "Prevent duplicate captions. Auto-enabled when word lookup is on.",
      "opt.wordLookup": "Hover/click word lookup (EN / JA / ZH)",
      "opt.wordLookupSub":
        "Segment words (Intl.Segmenter for CJK) to view IPA/Pinyin/Romaji, audio, and save vocab.",
      "opt.autoPause": "Auto-pause video on subtitle hover",
      "opt.autoResume": "Auto-resume when mouse leaves",
      "opt.showCtrlBar": "Show mini learning control bar",
      "opt.shadowing": "Shadowing mode (pause at sentence end)",
      "opt.loopCount": "Default sentence loop count",
      "opt.secUniversal": "Universal Sites: Saved Subtitle Rules & Enabled Domains",
      "opt.secTranslate": "Smart Translation & Gemini AI",
      "opt.mergeSub": "Merge split cues into complete sentences (incl. CJK 。！？)",
      "opt.properNouns": "Keep mid-sentence capitalized proper nouns",
      "opt.engine": "Translation engine",
      "opt.clearCache": "Clear cache",
      "opt.secGlossary": "Custom Glossary (per language pair)",
      "opt.secStyle": "Appearance & System",
      "opt.theme": "Color theme",
      "opt.themeAuto": "System default (Auto)",
      "opt.themeLight": "Light",
      "opt.themeDark": "Dark",
      "opt.uiLang": "Interface language",
      "opt.debug": "Debug logging (DevTools Console)",
      "opt.debugSub": "Print verbose [MiniEjoy] diagnostic & detector logs in Console.",
      "opt.position": "Subtitle position",
      "opt.resetDefaults": "Restore defaults",
      "opt.wipeAll": "Delete all data",
      "opt.wipeConfirm": "Click again to confirm full wipe!",
      "opt.saved": "Saved",
      "opt.saving": "Saving…",
      "opt.wipedOk": "All data cleared and defaults restored.",
    },
  };

  function t(key, lang = "vi") {
    const dict = STRINGS[lang] || STRINGS.vi;
    return dict[key] || STRINGS.vi[key] || key;
  }

  function applyDomI18n(lang = "vi", root = document) {
    const code = lang === "en" ? "en" : "vi";
    if (document.documentElement) {
      document.documentElement.lang = code;
    }
    for (const el of root.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key, code);
    }
  }

  function applyTheme(theme = "auto") {
    const clean = theme === "dark" || theme === "light" ? theme : "auto";
    if (document.documentElement) {
      document.documentElement.setAttribute("data-theme", clean);
    }
  }

  window.MiniEjoyI18n = { t, applyDomI18n, applyTheme, STRINGS };
})();
