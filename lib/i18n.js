// Bộ từ điển giao diện song ngữ Việt / Anh (Phase 8) + helper áp theme Sáng/Tối.
// Dùng chung cho Popup, Options và Sổ từ vựng (nạp bằng <script>, không phụ thuộc bundler).
(() => {
  const STRINGS = {
    vi: {
      // Popup
      "popup.showEn": "Hiện dòng tiếng Anh",
      "popup.showVi": "Hiện dòng tiếng Việt",
      "popup.autoPause": "Auto-pause khi tra từ",
      "popup.shadowing": "Shadowing (dừng cuối câu)",
      "popup.engine": "Engine dịch",
      "popup.engineAuto": "Tự động",
      "popup.openVocab": "📚 Sổ từ & Câu",
      "popup.openFlashcard": "🃏 Ôn Flashcard",
      "popup.toggleTranscript": "📜 Mở / Đóng Transcript bài đang xem",
      "popup.openOptions": "⚙️ Cài đặt giao diện, Gemini & Glossary",

      // Options headers & general
      "opt.subtitle":
        "Phụ đề song ngữ, dịch ngữ cảnh & tra từ cho Udemy, Coursera và YouTube · Phiên bản ",
      "opt.openVocab": "📚 Mở Sổ từ vựng",
      "opt.secSub": "Phụ đề & Tra từ",
      "opt.showEn": "Hiện dòng tiếng Anh",
      "opt.showEnSub": "Dòng gốc (EN) trong khung phụ đề.",
      "opt.showVi": "Hiện dòng tiếng Việt",
      "opt.showViSub": "Bản dịch tiếng Việt của câu hoàn chỉnh đang phát.",
      "opt.hideNative": "Ẩn phụ đề gốc của trang",
      "opt.hideNativeSub":
        "Tránh chữ Anh bị trùng trên Udemy/YouTube. Bật tra từ hoặc tắt dòng EN cũng tự ẩn phụ đề gốc.",
      "opt.wordLookup": "Tra từ khi rê/click chuột (kiểu Ejoy)",
      "opt.wordLookupSub":
        "Bọc từng từ tiếng Anh để hover/click/bôi đen xem nghĩa, phiên âm IPA, phát âm và lưu từ.",
      "opt.autoPause": "Tự tạm dừng video khi tra từ (Auto-pause)",
      "opt.autoResume": "Tự phát tiếp khi rời chuột",
      "opt.showCtrlBar": "Thanh nút điều khiển học tập trên video",
      "opt.shadowing": "Chế độ Shadowing (Auto-pause cuối câu)",
      "opt.loopCount": "Số lần lặp câu mặc định",
      "opt.secTranslate": "Dịch chuẩn hơn & Gemini AI",
      "opt.mergeSub": "Gộp cue bị cắt đôi thành câu hoàn chỉnh",
      "opt.properNouns": "Tự giữ nguyên từ viết hoa giữa câu",
      "opt.engine": "Engine dịch",
      "opt.clearCache": "Xoá cache",
      "opt.secGlossary": "Từ điển thuật ngữ riêng (Glossary)",
      "opt.secStyle": "Giao diện & Hệ thống",
      "opt.theme": "Chế độ màu (Theme)",
      "opt.themeAuto": "Theo hệ thống (Tự động)",
      "opt.themeLight": "Sáng (Light)",
      "opt.themeDark": "Tối (Dark)",
      "opt.uiLang": "Ngôn ngữ giao diện",
      "opt.debug": "Ghi log gỡ lỗi (Debug Console)",
      "opt.debugSub": "In log chi tiết [MiniEjoy] trong DevTools Console để kiểm tra lỗi.",
      "opt.position": "Vị trí phụ đề",
      "opt.marginPx": "Khoảng cách mép",
      "opt.viFontSize": "Cỡ chữ tiếng Việt",
      "opt.enFontSize": "Cỡ chữ tiếng Anh",
      "opt.viColor": "Màu chữ tiếng Việt",
      "opt.enColor": "Màu chữ tiếng Anh",
      "opt.viWeight": "Độ đậm tiếng Việt",
      "opt.enWeight": "Độ đậm tiếng Anh",
      "opt.bgOpacity": "Độ mờ nền đen",
      "opt.maxWidth": "Độ rộng tối đa",
      "opt.resetDefaults": "Khôi phục mặc định",
      "opt.wipeAll": "Xoá toàn bộ dữ liệu",
      "opt.wipeConfirm": "Bấm lần nữa để xác nhận xoá sạch!",
      "opt.saved": "Đã lưu",
      "opt.saving": "Đang lưu…",
      "opt.wipedOk": "Đã xoá toàn bộ dữ liệu và khôi phục mặc định.",
    },
    en: {
      // Popup
      "popup.showEn": "Show English line",
      "popup.showVi": "Show Vietnamese line",
      "popup.autoPause": "Auto-pause on word hover",
      "popup.shadowing": "Shadowing (pause after sentence)",
      "popup.engine": "Translation engine",
      "popup.engineAuto": "Auto",
      "popup.openVocab": "📚 Vocab & Bookmarks",
      "popup.openFlashcard": "🃏 Review Flashcards",
      "popup.toggleTranscript": "📜 Toggle Side Transcript",
      "popup.openOptions": "⚙️ Settings, Gemini & Glossary",

      // Options headers & general
      "opt.subtitle":
        "Bilingual subtitles, context AI & word lookup for Udemy, Coursera, and YouTube · Version ",
      "opt.openVocab": "📚 Open Vocabulary Book",
      "opt.secSub": "Subtitles & Word Lookup",
      "opt.showEn": "Show English line",
      "opt.showEnSub": "Original English cue inside subtitle box.",
      "opt.showVi": "Show Vietnamese line",
      "opt.showViSub": "Translated complete sentence.",
      "opt.hideNative": "Hide native player captions",
      "opt.hideNativeSub":
        "Prevent duplicate English text on Udemy/YouTube. Auto-enabled when word lookup is on.",
      "opt.wordLookup": "Hover/click word lookup (Ejoy style)",
      "opt.wordLookupSub":
        "Wrap English words to view IPA, definitions, audio, and save vocabulary.",
      "opt.autoPause": "Auto-pause video on subtitle hover",
      "opt.autoResume": "Auto-resume when mouse leaves",
      "opt.showCtrlBar": "Show mini learning control bar",
      "opt.shadowing": "Shadowing mode (pause at sentence end)",
      "opt.loopCount": "Default sentence loop count",
      "opt.secTranslate": "Smart Translation & Gemini AI",
      "opt.mergeSub": "Merge split cues into complete sentences",
      "opt.properNouns": "Keep mid-sentence capitalized proper nouns",
      "opt.engine": "Translation engine",
      "opt.clearCache": "Clear cache",
      "opt.secGlossary": "Custom Glossary",
      "opt.secStyle": "Appearance & System",
      "opt.theme": "Color theme",
      "opt.themeAuto": "System default (Auto)",
      "opt.themeLight": "Light",
      "opt.themeDark": "Dark",
      "opt.uiLang": "Interface language",
      "opt.debug": "Debug logging (DevTools Console)",
      "opt.debugSub": "Print verbose [MiniEjoy] diagnostic logs in DevTools Console.",
      "opt.position": "Subtitle position",
      "opt.marginPx": "Edge margin",
      "opt.viFontSize": "Vietnamese font size",
      "opt.enFontSize": "English font size",
      "opt.viColor": "Vietnamese text color",
      "opt.enColor": "English text color",
      "opt.viWeight": "Vietnamese font weight",
      "opt.enWeight": "English font weight",
      "opt.bgOpacity": "Background opacity",
      "opt.maxWidth": "Max box width",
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
