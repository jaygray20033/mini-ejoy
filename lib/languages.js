// Danh sách ngôn ngữ, nhận diện chữ viết/ngôn ngữ nguồn, quy tắc dấu kết câu CJK,
// khớp track phụ đề và chọn giọng đọc TTS (Phase 10E).
// Thiết kế dùng chung được cho cả Content Script (<script>) lẫn Service Worker / trang UI.
(() => {
  const LANGUAGES = [
    { code: "auto", labelVi: "Tự động nhận diện", labelEn: "Auto-detect", native: "Auto", ttsLang: "" },
    { code: "en", labelVi: "Tiếng Anh", labelEn: "English", native: "English", ttsLang: "en-US" },
    { code: "ja", labelVi: "Tiếng Nhật", labelEn: "Japanese", native: "日本語", ttsLang: "ja-JP", cjk: true },
    { code: "zh", labelVi: "Tiếng Trung", labelEn: "Chinese", native: "中文", ttsLang: "zh-CN", cjk: true },
    { code: "ko", labelVi: "Tiếng Hàn", labelEn: "Korean", native: "한국어", ttsLang: "ko-KR" },
    { code: "fr", labelVi: "Tiếng Pháp", labelEn: "French", native: "Français", ttsLang: "fr-FR" },
    { code: "de", labelVi: "Tiếng Đức", labelEn: "German", native: "Deutsch", ttsLang: "de-DE" },
    { code: "es", labelVi: "Tiếng Tây Ban Nha", labelEn: "Spanish", native: "Español", ttsLang: "es-ES" },
    { code: "vi", labelVi: "Tiếng Việt", labelEn: "Vietnamese", native: "Tiếng Việt", ttsLang: "vi-VN" },
  ];

  const LANG_MAP = new Map(LANGUAGES.map((l) => [l.code, l]));

  // Tập ký tự Unicode để nhận diện nhanh không tốn mạng.
  const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\uff66-\uff9f]/;
  const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
  const HAN_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
  const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const VI_DIACRITIC_RE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

  // Dấu kết câu cho cả hệ Latin (. ? !) và hệ CJK (。 ！ ？ …) kèm dấu đóng ngoặc/trích dẫn.
  const SENTENCE_END_RE = /[.?!…｡。！？]["')\]»”’」』）》】]*$/;
  const ABBREV_END_RE = /\b(mr|mrs|ms|dr|prof|vs|etc|st|jr|sr|fig|no|vol|e\.g|i\.e)\.$/i;

  function normalizeLangCode(code, allowAuto = true) {
    const raw = String(code || "")
      .trim()
      .toLowerCase();
    if (!raw) return allowAuto ? "auto" : "en";
    if (raw === "auto") return allowAuto ? "auto" : "en";
    if (raw.startsWith("zh")) return "zh";
    if (raw.startsWith("ja") || raw === "jp") return "ja";
    if (raw.startsWith("ko") || raw === "kr") return "ko";
    if (raw.startsWith("en")) return "en";
    if (raw.startsWith("vi") || raw === "vn") return "vi";
    if (raw.startsWith("fr")) return "fr";
    if (raw.startsWith("de")) return "de";
    if (raw.startsWith("es")) return "es";
    const base = raw.split(/[-_]/)[0];
    return base || (allowAuto ? "auto" : "en");
  }

  // Giữ chi tiết zh-TW / zh-CN khi gửi tới Google Translate nếu có.
  function toTranslateLangCode(code, isTarget = false) {
    const raw = String(code || "").trim();
    if (!raw || raw.toLowerCase() === "auto") return isTarget ? "vi" : "auto";
    const lower = raw.toLowerCase();
    if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-hant") return "zh-TW";
    if (lower.startsWith("zh")) return "zh-CN";
    return normalizeLangCode(lower, !isTarget);
  }

  function getLangInfo(code) {
    const norm = normalizeLangCode(code, true);
    return LANG_MAP.get(norm) || {
      code: norm,
      labelVi: norm.toUpperCase(),
      labelEn: norm.toUpperCase(),
      native: norm,
      ttsLang: norm,
    };
  }

  function hasCjkScript(text) {
    return CJK_CHAR_RE.test(String(text || ""));
  }

  function isSpaceLessLang(langOrText) {
    const norm = normalizeLangCode(langOrText, true);
    if (norm === "ja" || norm === "zh") return true;
    return CJK_CHAR_RE.test(String(langOrText || ""));
  }

  // Nhận diện ngôn ngữ từ mặt chữ (ưu tiên kịch bản chữ viết rõ ràng: Kana -> ja, Hangul -> ko, Hanzi -> zh).
  function detectLanguageSync(text, fallback = "en") {
    const s = String(text || "").trim();
    if (!s) return fallback;
    if (KANA_RE.test(s)) return "ja";
    if (HANGUL_RE.test(s)) return "ko";
    if (HAN_RE.test(s)) return "zh";
    if (VI_DIACRITIC_RE.test(s)) return "vi";
    return fallback;
  }

  // Kết hợp thuộc tính lang của DOM/track -> chữ viết -> chrome.i18n.detectLanguage (nếu khả dụng).
  async function detectLanguage(text, { hintLang = "", fallback = "auto" } = {}) {
    if (hintLang && hintLang !== "auto" && hintLang !== "und") {
      return normalizeLangCode(hintLang, false);
    }
    const s = String(text || "").trim();
    if (!s) return fallback;
    if (KANA_RE.test(s)) return "ja";
    if (HANGUL_RE.test(s)) return "ko";
    if (HAN_RE.test(s)) return "zh";
    if (VI_DIACRITIC_RE.test(s)) return "vi";

    try {
      if (typeof chrome !== "undefined" && chrome.i18n && chrome.i18n.detectLanguage) {
        const res = await new Promise((resolve) => {
          chrome.i18n.detectLanguage(s, (r) => resolve(r || null));
        });
        if (res && res.isReliable && Array.isArray(res.languages) && res.languages[0]) {
          return normalizeLangCode(res.languages[0].language, false);
        }
      }
    } catch (e) {
      /* bỏ qua */
    }
    return fallback === "auto" ? "en" : fallback;
  }

  function endsSentence(text, lang = "auto") {
    const t = String(text || "").trim();
    if (!t) return false;
    const norm = normalizeLangCode(lang, true);
    if ((norm === "en" || norm === "auto") && ABBREV_END_RE.test(t)) return false;
    return SENTENCE_END_RE.test(t);
  }

  // Nối 2 mẩu phụ đề: ngôn ngữ CJK (Nhật/Trung) nối trực tiếp không chèn dấu cách thừa giữa chữ Hán/Kana.
  function joinCues(prevText, nextText, lang = "auto") {
    const a = String(prevText || "").trim();
    const b = String(nextText || "").trim();
    if (!a) return b;
    if (!b) return a;
    const cjkBoundary =
      (normIsCjk(lang) || CJK_CHAR_RE.test(a.slice(-1))) && CJK_CHAR_RE.test(b[0]);
    if (cjkBoundary) {
      return (a + b).replace(/\s+/g, " ").trim();
    }
    return `${a} ${b}`.replace(/\s+/g, " ").trim();
  }

  function normIsCjk(lang) {
    const n = normalizeLangCode(lang, true);
    return n === "ja" || n === "zh";
  }

  // Kiểm tra ngôn ngữ của track/caption có phù hợp với cài đặt nguồn & đích không.
  function matchesSourceLang(trackLang, desiredSource = "en", targetLang = "vi") {
    const desired = normalizeLangCode(desiredSource, true);
    const target = normalizeLangCode(targetLang, false);
    const tNorm = trackLang ? normalizeLangCode(trackLang, false) : "";

    // Không bao giờ dịch phụ đề vốn đã là ngôn ngữ đích (vd đang xem CC tiếng Việt khi đích là Việt).
    if (tNorm && tNorm === target) return false;

    if (desired === "auto") return true;
    if (!tNorm) return false;
    return tNorm === desired;
  }

  // Chọn track tốt nhất từ danh sách video.textTracks theo ngôn ngữ nguồn mong muốn.
  function pickBestTrack(tracksList, desiredSource = "en", targetLang = "vi") {
    const tracks = [...(tracksList || [])].filter((t) => t && t.kind !== "metadata");
    if (!tracks.length) return null;

    const desired = normalizeLangCode(desiredSource, true);
    const target = normalizeLangCode(targetLang, false);

    const scoreTrack = (t) => {
      const langRaw = String(t.language || "").trim();
      const langNorm = langRaw ? normalizeLangCode(langRaw, false) : "";
      const label = String(t.label || "");

      if (langNorm && langNorm === target) return -100;

      let score = 0;
      if (desired === "auto") {
        if (langNorm && langNorm !== target) score += 40;
        if (langNorm === "en" || langNorm === "ja" || langNorm === "zh" || langNorm === "ko") {
          score += 10;
        }
      } else {
        if (langNorm === desired) score += 80;
        else if (
          desired === "en" && /english/i.test(label) ||
          desired === "ja" && /japanese|日本語/i.test(label) ||
          desired === "zh" && /chinese|中文|国语|普通话/i.test(label) ||
          desired === "ko" && /korean|한국어/i.test(label)
        ) {
          score += 65;
        } else {
          return -50;
        }
      }

      if (t.mode === "showing") score += 18;
      if (t.kind === "subtitles" || t.kind === "captions") score += 8;
      if (!/auto|machine|generated|asr/i.test(label)) score += 12;
      return score;
    };

    const ranked = tracks
      .map((t) => ({ t, s: scoreTrack(t) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);

    return ranked.length ? ranked[0].t : null;
  }

  // Chọn giọng đọc speechSynthesis phù hợp theo ngôn ngữ; trả về { voice, langTag, missingVoice }.
  function pickSpeechVoice(voices, langCode = "en") {
    const norm = normalizeLangCode(langCode, false);
    const info = getLangInfo(norm);
    const langTag = info.ttsLang || norm;
    const list = Array.isArray(voices) ? voices : [];
    if (!list.length) {
      return { voice: null, langTag, missingVoice: false };
    }
    const matches = list.filter((v) => normalizeLangCode(v.lang, false) === norm);
    if (!matches.length) {
      return { voice: null, langTag, missingVoice: true };
    }
    const preferred =
      matches.find((v) => /natural|neural|google|microsoft/i.test(v.name || "")) ||
      matches.find((v) => v.localService) ||
      matches[0];
    return { voice: preferred, langTag: preferred.lang || langTag, missingVoice: false };
  }

  const api = {
    LANGUAGES,
    normalizeLangCode,
    toTranslateLangCode,
    getLangInfo,
    hasCjkScript,
    isSpaceLessLang,
    detectLanguageSync,
    detectLanguage,
    endsSentence,
    joinCues,
    matchesSourceLang,
    pickBestTrack,
    pickSpeechVoice,
  };

  globalThis.MiniEjoyLangs = api;
  if (typeof window !== "undefined") {
    window.MiniEjoyLangs = api;
  }
})();
