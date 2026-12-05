// Giao diện từ điển đa ngôn ngữ thống nhất: lookup(word, lang) (Phase 10E).
// - Tiếng Anh ('en'): Free Dictionary API (lib/dictionaries/en.js)
// - Tiếng Nhật ('ja'): Từ điển lõi JLPT + Jisho API + Furigana/Romaji (lib/dictionaries/ja.js)
// - Tiếng Trung ('zh'): Từ điển lõi HSK + Wiktionary + Pinyin/Hán-Việt (lib/dictionaries/zh.js)
// - Tự động dò mặt chữ nếu lang='auto' hoặc không truyền.

import { lookupEnglish } from "./dictionaries/en.js";
import { lookupJapanese } from "./dictionaries/ja.js";
import { lookupChinese } from "./dictionaries/zh.js";
import { fetchTransliteration } from "./annotators/pinyin.js";
import { annotateJapanese } from "./annotators/furigana.js";
import { annotateChinese } from "./annotators/pinyin.js";

function detectWordLang(word, lang = "en") {
  const raw = String(word || "").trim();
  const norm = String(lang || "")
    .trim()
    .toLowerCase();
  if (/[\u3040-\u30ff]/.test(raw)) return "ja";
  if (/[\uac00-\ud7af]/.test(raw)) return "ko";
  if (/[\u4e00-\u9fff]/.test(raw)) {
    return norm.startsWith("ja") ? "ja" : "zh";
  }
  if (!norm || norm === "auto") return "en";
  if (norm.startsWith("ja")) return "ja";
  if (norm.startsWith("zh")) return "zh";
  if (norm.startsWith("ko")) return "ko";
  return norm.split("-")[0] || "en";
}

export async function lookup(word, lang = "en") {
  const w = String(word || "").trim();
  if (!w) return null;
  const targetLang = detectWordLang(w, lang);

  if (targetLang === "ja") return lookupJapanese(w);
  if (targetLang === "zh") return lookupChinese(w);
  if (targetLang === "en") return lookupEnglish(w);

  // Ngôn ngữ khác (ko, fr, de, es...): thử lấy phiên âm Latin nếu có (vd Hangul -> Romanization)
  if (targetLang === "ko") {
    const roma = await fetchTransliteration(w, "ko");
    if (roma) {
      return { word: w, lang: "ko", phonetic: roma, audio: "", meanings: [] };
    }
  }
  return null;
}

// Helper tạo dòng phiên âm hỗ trợ đọc cho cả câu (dùng cho overlay hoặc popup khi bật showReading).
export async function annotateSentenceReading(text, lang = "auto") {
  const s = String(text || "").trim();
  if (!s) return "";
  const detected = detectWordLang(s, lang);
  if (detected === "ja") {
    const local = annotateJapanese(s);
    if (local.romaji && !/[\u4e00-\u9fff]/.test(local.romaji)) return local.romaji;
    const remote = await fetchTransliteration(s, "ja");
    return remote || local.romaji || local.kana || "";
  }
  if (detected === "zh") {
    const res = await annotateChinese(s, { allowNetwork: true });
    return res.pinyin || "";
  }
  return "";
}
