// Module cắm thêm (annotator): tạo phiên âm Pinyin có dấu thanh + âm Hán-Việt tham khảo
// cho tiếng Trung (Phase 10E).
// Kết hợp bảng chữ Hán cốt lõi offline (< 8 KB, tức thì) + lấy transliteration trực tuyến từ Google gtx (dt=rm).

// Bảng chữ Hán phổ biến: [pinyin, hanViet]
const CHAR_MAP = {
  我: ["wǒ", "ngã"], 你: ["nǐ", "nhĩ"], 他: ["tā", "tha"], 她: ["tā", "tha"], 它: ["tā", "tha"],
  们: ["men", "môn"], 的: ["de", "đích"], 是: ["shì", "thị"], 不: ["bù", "bất"], 在: ["zài", "tại"],
  有: ["yǒu", "hữu"], 人: ["rén", "nhân"], 这: ["zhè", "giá"], 那: ["nà", "ná"], 中: ["zhōng", "trung"],
  国: ["guó", "quốc"], 文: ["wén", "văn"], 学: ["xué", "học"], 习: ["xí", "tập"], 生: ["shēng", "sinh"],
  老: ["lǎo", "lão"], 师: ["shī", "sư"], 大: ["dà", "đại"], 小: ["xiǎo", "tiểu"], 上: ["shàng", "thượng"],
  下: ["xià", "hạ"], 来: ["lái", "lai"], 去: ["qù", "khứ"], 说: ["shuō", "thuyết"], 话: ["huà", "thoại"],
  看: ["kàn", "khán"], 听: ["tīng", "thính"], 写: ["xiě", "tả"], 读: ["dú", "độc"], 好: ["hǎo", "hảo"],
  很: ["hěn", "ngận"], 都: ["dōu", "đô"], 会: ["huì", "hội"], 能: ["néng", "năng"], 要: ["yào", "yếu"],
  想: ["xiǎng", "tưởng"], 知: ["zhī", "tri"], 道: ["dào", "đạo"], 什: ["shén", "thập"], 么: ["me", "ma"],
  为: ["wèi", "vị"], 时: ["shí", "thời"], 间: ["jiān", "gian"], 今: ["jīn", "kim"], 天: ["tiān", "thiên"],
  明: ["míng", "minh"], 年: ["nián", "niên"], 月: ["yuè", "nguyệt"], 日: ["rì", "nhật"], 工: ["gōng", "công"],
  作: ["zuò", "tác"], 机: ["jī", "cơ"], 器: ["qì", "khí"], 电: ["diàn", "điện"], 脑: ["nǎo", "não"],
  网: ["wǎng", "võng"], 络: ["luò", "lạc"], 数: ["shù", "số"], 据: ["jù", "cứ"], 系: ["xì", "hệ"],
  统: ["tǒng", "thống"], 程: ["chéng", "trình"], 序: ["xù", "tự"], 设: ["shè", "thiết"], 计: ["jì", "kế"],
  开: ["kāi", "khai"], 发: ["fā", "phát"], 问: ["wèn", "vấn"], 题: ["tí", "đề"], 方: ["fāng", "phương"],
  法: ["fǎ", "pháp"], 意: ["yì", "ý"], 思: ["sī", "tư"], 语: ["yǔ", "ngữ"], 言: ["yán", "ngôn"],
  英: ["yīng", "anh"], 汉: ["hàn", "hán"], 字: ["zì", "tự"], 词: ["cí", "từ"], 句: ["jù", "cú"],
  子: ["zi", "tử"], 课: ["kè", "khoá"], 视: ["shì", "thị"], 频: ["pín", "tần"], 字: ["zì", "tự"],
  幕: ["mù", "mạc"], 翻: ["fān", "phiên"], 译: ["yì", "dịch"], 欢: ["huān", "hoan"], 迎: ["yíng", "nghênh"],
  谢: ["xiè", "tạ"], 对: ["duì", "đối"], 起: ["qǐ", "khởi"], 没: ["méi", "một"], 关: ["guān", "quan"],
  正: ["zhèng", "chính"], 经: ["jīng", "kinh"], 常: ["cháng", "thường"], 最: ["zuì", "tối"], 先: ["xiān", "tiên"],
  后: ["hòu", "hậu"], 前: ["qián", "tiền"], 里: ["lǐ", "lý"], 外: ["wài", "ngoại"], 高: ["gāo", "cao"],
  长: ["cháng", "trường"], 短: ["duǎn", "đoản"], 快: ["kuài", "khoái"], 慢: ["màn", "mạn"], 新: ["xīn", "tân"],
  多: ["duō", "đa"], 少: ["shǎo", "thiểu"], 难: ["nán", "nan"], 易: ["yì", "dị"], 真: ["zhēn", "chân"],
  实: ["shí", "thực"], 用: ["yòng", "dụng"], 做: ["zuò", "tố"], 走: ["zǒu", "tẩu"], 进: ["jìn", "tiến"],
  出: ["chū", "xuất"], 回: ["huí", "hồi"], 到: ["dào", "đáo"], 给: ["gěi", "cấp"], 让: ["ràng", "nhượng"],
  工: ["gōng", "công"], 智: ["zhì", "trí"], 慧: ["huì", "tuệ"], 科: ["kē", "khoa"], 技: ["jì", "kỹ"],
};

// Xử lý biến điệu cơ bản: 你好 -> nǐ hǎo (khi ghép hiển thị giữ nguyên dấu chuẩn)
export function annotateChineseLocal(text) {
  const raw = String(text || "").trim();
  if (!raw) return { pinyin: "", hanViet: "", complete: false };

  const pyTokens = [];
  const hvTokens = [];
  let hanCount = 0;
  let hitCount = 0;

  for (const ch of raw) {
    if (/[\u4e00-\u9fff]/.test(ch)) {
      hanCount++;
      const entry = CHAR_MAP[ch];
      if (entry) {
        hitCount++;
        pyTokens.push(entry[0]);
        hvTokens.push(entry[1]);
      } else {
        pyTokens.push(ch);
      }
    } else if (/\S/.test(ch)) {
      pyTokens.push(ch);
    }
  }

  return {
    pinyin: hitCount > 0 ? pyTokens.join(" ").replace(/\s+([，。！？,.?!])/g, "$1") : "",
    hanViet: hitCount > 0 && hitCount === hanCount ? hvTokens.join(" ") : "",
    complete: hanCount > 0 && hitCount === hanCount,
  };
}

// Gọi Google gtx với dt=rm để lấy Pinyin / Romaji chuẩn cho chữ Hán/Kanji bất kỳ (0 MB dữ liệu).
export async function fetchTransliteration(text, lang = "zh-CN") {
  const clean = String(text || "").trim();
  if (!clean) return "";
  const sl = lang === "ja" ? "ja" : lang.toLowerCase().startsWith("zh") ? lang : "zh-CN";
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx` +
    `&sl=${encodeURIComponent(sl)}&tl=vi&dt=t&dt=rm&q=${encodeURIComponent(clean)}`;
  try {
    const r = await fetch(url);
    if (!r.ok) return "";
    const data = await r.json();
    const segs = Array.isArray(data && data[0]) ? data[0] : [];
    const romas = [];
    for (const seg of segs) {
      // Hàng transliteration của gtx nằm ở phần tử có index 3 (nguồn)
      if (Array.isArray(seg) && typeof seg[3] === "string" && seg[3].trim()) {
        romas.push(seg[3].trim());
      }
    }
    return romas.join(" ").replace(/\s+/g, " ").trim();
  } catch (e) {
    return "";
  }
}

export async function annotateChinese(text, { allowNetwork = true } = {}) {
  const local = annotateChineseLocal(text);
  if (local.complete || !allowNetwork) {
    return { pinyin: local.pinyin, hanViet: local.hanViet };
  }
  const remotePinyin = await fetchTransliteration(text, "zh-CN");
  return {
    pinyin: remotePinyin || local.pinyin,
    hanViet: local.hanViet,
  };
}
