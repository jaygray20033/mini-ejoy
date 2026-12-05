// Từ điển tiếng Trung (Phase 10E).
// Khảo sát nguồn dữ liệu & giấy phép:
// - CC-CEDICT đầy đủ (~120.000 mục, giấy phép CC BY-SA 4.0) giải nén nặng ~11–14 MB -> không nhúng cứng.
// - Chiến lược kết hợp gọn nhẹ:
//   1) Từ điển lõi HSK thông dụng tích hợp sẵn (< 5 KB, kèm Pinyin + âm Hán-Việt, chạy offline)
//   2) Wiktionary REST API (CC BY-SA 4.0, 0 MB gói cài) khi có mạng
//   3) Bộ phiên âm pinyin.js + Google gtx (dt=rm) để luôn có Pinyin có dấu thanh + Hán-Việt tham khảo.

import { annotateChinese } from "../annotators/pinyin.js";

const CORE_ZH_DICT = {
  你好: { pinyin: "nǐ hǎo", hanViet: "nhĩ hảo", pos: "interjection", def: "hello; hi (xin chào)" },
  学习: { pinyin: "xué xí", hanViet: "học tập", pos: "verb / noun", def: "to study; to learn (học tập)" },
  中文: { pinyin: "zhōng wén", hanViet: "trung văn", pos: "noun", def: "Chinese language (tiếng Trung)" },
  老师: { pinyin: "lǎo shī", hanViet: "lão sư", pos: "noun", def: "teacher (giáo viên)" },
  学生: { pinyin: "xué shēng", hanViet: "học sinh", pos: "noun", def: "student (học sinh, sinh viên)" },
  问题: { pinyin: "wèn tí", hanViet: "vấn đề", pos: "noun", def: "question; problem; issue (câu hỏi, vấn đề)" },
  方法: { pinyin: "fāng fǎ", hanViet: "phương pháp", pos: "noun", def: "method; way; approach (phương pháp)" },
  意思: { pinyin: "yì si", hanViet: "ý tư", pos: "noun", def: "meaning; idea (ý nghĩa)" },
  系统: { pinyin: "xì tǒng", hanViet: "hệ thống", pos: "noun", def: "system (hệ thống)" },
  数据: { pinyin: "shù jù", hanViet: "số cứ", pos: "noun", def: "data (dữ liệu)" },
  程序: { pinyin: "chéng xù", hanViet: "trình tự", pos: "noun", def: "program; procedure (chương trình)" },
  开发: { pinyin: "kāi fā", hanViet: "khai phát", pos: "verb", def: "to develop (phát triển)" },
  设计: { pinyin: "shè jì", hanViet: "thiết kế", pos: "verb / noun", def: "design; to design (thiết kế)" },
  时间: { pinyin: "shí jiān", hanViet: "thời gian", pos: "noun", def: "time; period (thời gian)" },
  工作: { pinyin: "gōng zuò", hanViet: "công tác", pos: "verb / noun", def: "work; job (công việc, làm việc)" },
  知道: { pinyin: "zhī dào", hanViet: "tri đạo", pos: "verb", def: "to know; to be aware of (biết)" },
  视频: { pinyin: "shì pín", hanViet: "thị tần", pos: "noun", def: "video (video)" },
  字幕: { pinyin: "zì mù", hanViet: "tự mạc", pos: "noun", def: "subtitles; captions (phụ đề)" },
  翻译: { pinyin: "fān yì", hanViet: "phiên dịch", pos: "verb / noun", def: "translate; translation (dịch, bản dịch)" },
  欢迎: { pinyin: "huān yíng", hanViet: "hoan nghênh", pos: "verb", def: "to welcome (chào mừng, hoan nghênh)" },
};

function stripTags(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function tryWiktionaryLookup(word) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const r = await fetch(
      "https://en.wiktionary.org/api/rest_v1/page/definition/" + encodeURIComponent(word),
      { signal: controller.signal }
    );
    if (!r.ok) return null;
    const json = await r.json();
    const zhEntries = json && (json.zh || json.cmn);
    if (!Array.isArray(zhEntries) || !zhEntries.length) return null;

    const meanings = zhEntries.slice(0, 3).map((m) => ({
      pos: m.partOfSpeech || "word",
      defs: (m.definitions || [])
        .slice(0, 2)
        .map((d) => ({
          definition: stripTags(d.definition),
          example: d.examples && d.examples[0] ? stripTags(d.examples[0]) : "",
        }))
        .filter((d) => d.definition),
    })).filter((m) => m.defs.length);

    return meanings.length ? meanings : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupChinese(word) {
  const w = String(word || "").trim();
  if (!w) return null;

  const core = CORE_ZH_DICT[w];
  if (core) {
    const phonetic = core.hanViet
      ? `${core.pinyin} · Hán-Việt: ${core.hanViet.toUpperCase()}`
      : core.pinyin;
    return {
      word: w,
      lang: "zh",
      pinyin: core.pinyin,
      hanViet: core.hanViet,
      phonetic,
      audio: "",
      meanings: [{ pos: core.pos, defs: [{ definition: core.def, example: "" }] }],
    };
  }

  const [ann, wikiMeanings] = await Promise.all([
    annotateChinese(w, { allowNetwork: true }),
    tryWiktionaryLookup(w),
  ]);

  const phonetic =
    ann.pinyin && ann.hanViet
      ? `${ann.pinyin} · Hán-Việt: ${ann.hanViet.toUpperCase()}`
      : ann.pinyin || (ann.hanViet ? `Hán-Việt: ${ann.hanViet.toUpperCase()}` : "");

  if (!phonetic && !wikiMeanings) return null;
  return {
    word: w,
    lang: "zh",
    pinyin: ann.pinyin || "",
    hanViet: ann.hanViet || "",
    phonetic,
    audio: "",
    meanings: wikiMeanings || [],
  };
}
