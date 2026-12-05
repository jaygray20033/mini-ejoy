// Từ điển tiếng Nhật (Phase 10E).
// Khảo sát nguồn dữ liệu & giấy phép:
// - JMdict đầy đủ (EDRDG, giấy phép CC BY-SA 4.0) dạng JSON nặng ~28–35 MB -> không đóng gói cứng để giữ extension nhẹ.
// - Chiến lược kết hợp:
//   1) Từ điển lõi JLPT thông dụng tích hợp sẵn (< 5 KB, tra tức thì 0 ms, chạy cả khi offline)
//   2) Jisho.org API công khai (dựa trên JMdict CC BY-SA 4.0, 0 MB gói cài) khi có quyền mạng
//   3) Bộ phiên âm furigana.js + Google gtx transliteration (dt=rm) để luôn có Kana + Romaji.

import { annotateJapanese, kanaToRomaji } from "../annotators/furigana.js";
import { fetchTransliteration } from "../annotators/pinyin.js";

const CORE_JA_DICT = {
  日本語: { kana: "にほんご", pos: "noun", def: "Japanese language (tiếng Nhật)" },
  勉強: { kana: "べんきょう", pos: "noun / suru-verb", def: "study; diligence (học tập, nghiên cứu)" },
  学習: { kana: "がくしゅう", pos: "noun / suru-verb", def: "learning; study (học tập)" },
  先生: { kana: "せんせい", pos: "noun", def: "teacher; instructor (giáo viên, thầy/cô)" },
  学生: { kana: "がくせい", pos: "noun", def: "student (sinh viên, học sinh)" },
  問題: { kana: "もんだい", pos: "noun", def: "problem; question; issue (vấn đề, câu hỏi)" },
  意味: { kana: "いみ", pos: "noun", def: "meaning; significance (ý nghĩa)" },
  言葉: { kana: "ことば", pos: "noun", def: "word; language; expression (từ ngữ, lời nói)" },
  説明: { kana: "せつめい", pos: "noun / suru-verb", def: "explanation; description (giải thích)" },
  理解: { kana: "りかい", pos: "noun / suru-verb", def: "understanding; comprehension (hiểu, nắm bắt)" },
  重要: { kana: "じゅうよう", pos: "na-adjective", def: "important; essential (quan trọng)" },
  必要: { kana: "ひつよう", pos: "na-adjective", def: "necessary; needed (cần thiết)" },
  技術: { kana: "ぎじゅつ", pos: "noun", def: "technology; technique; skill (kỹ thuật, công nghệ)" },
  開発: { kana: "かいはつ", pos: "noun / suru-verb", def: "development (phát triển phần mềm/sản phẩm)" },
  関数: { kana: "かんすう", pos: "noun", def: "function in programming/math (hàm số, hàm)" },
  変数: { kana: "へんすう", pos: "noun", def: "variable (biến số)" },
  世界: { kana: "せかい", pos: "noun", def: "the world; society (thế giới)" },
  仕事: { kana: "しごと", pos: "noun", def: "work; job; occupation (công việc)" },
  時間: { kana: "じかん", pos: "noun", def: "time; hour (thời gian)" },
  今日: { kana: "きょう", pos: "noun", def: "today (hôm nay)" },
  私: { kana: "わたし", pos: "pronoun", def: "I; me (tôi)" },
  食べる: { kana: "たべる", pos: "ichidan verb", def: "to eat (ăn)" },
  見る: { kana: "みる", pos: "ichidan verb", def: "to see; to watch; to look (xem, nhìn)" },
  使う: { kana: "つかう", pos: "godan verb", def: "to use; to utilize (sử dụng)" },
};

async function tryJishoLookup(word) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const r = await fetch(
      "https://jisho.org/api/v1/search/words?keyword=" + encodeURIComponent(word),
      { signal: controller.signal }
    );
    if (!r.ok) return null;
    const json = await r.json();
    const item = json && Array.isArray(json.data) ? json.data[0] : null;
    if (!item) return null;
    const jp = (item.japanese && item.japanese[0]) || {};
    const reading = jp.reading || "";
    const romaji = reading ? kanaToRomaji(reading) : "";
    const meanings = (item.senses || []).slice(0, 3).map((s) => ({
      pos: (s.parts_of_speech || []).join(", ") || "word",
      defs: [
        {
          definition: (s.english_definitions || []).join("; "),
          example: "",
        },
      ].filter((d) => d.definition),
    }));
    return {
      word: jp.word || word,
      lang: "ja",
      reading,
      romaji,
      phonetic: reading ? (romaji ? `${reading} · ${romaji}` : reading) : romaji,
      audio: "",
      meanings,
    };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupJapanese(word) {
  const w = String(word || "").trim();
  if (!w) return null;

  // 1) Kiểm tra từ điển lõi tích hợp sẵn (nhanh & không phụ thuộc mạng)
  const core = CORE_JA_DICT[w];
  if (core) {
    const romaji = kanaToRomaji(core.kana);
    return {
      word: w,
      lang: "ja",
      reading: core.kana,
      romaji,
      phonetic: `${core.kana} · ${romaji}`,
      audio: "",
      meanings: [{ pos: core.pos, defs: [{ definition: core.def, example: "" }] }],
    };
  }

  // 2) Thử Jisho API nếu mạng/quyền cho phép
  const jisho = await tryJishoLookup(w);
  if (jisho) return jisho;

  // 3) Dự phòng: phiên âm bằng furigana.js + transliteration từ Google gtx
  const localAnn = annotateJapanese(w);
  const remoteRoma = !localAnn.romaji ? await fetchTransliteration(w, "ja") : "";
  const romaji = localAnn.romaji || remoteRoma;
  const phonetic =
    localAnn.kana && romaji
      ? `${localAnn.kana} · ${romaji}`
      : localAnn.kana || romaji || "";

  if (!phonetic) return null;
  return {
    word: w,
    lang: "ja",
    reading: localAnn.kana,
    romaji,
    phonetic,
    audio: "",
    meanings: [],
  };
}
