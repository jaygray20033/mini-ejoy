// Module cắm thêm (annotator): chuyển Kana (Hiragana / Katakana) sang Romaji chuẩn Hepburn
// và tra nhanh Furigana cho các chữ Kanji học tập phổ biến (Phase 10E).
// Không cần bundler, kích thước gọn nhẹ (< 6 KB), chạy được cả offline.

const DIGRAPHS = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho",
  にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo",
  みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo",
  ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  じゃ: "ja",  じゅ: "ju",  じょ: "jo",
  びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo",
  ふぁ: "fa",  ふぃ: "fi",  ふぇ: "fe",  ふぉ: "fo",
  てぃ: "ti",  でぃ: "di",  しぇ: "she", ちぇ: "che", じぇ: "je",
};

const MONOGRAPHS = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", を: "o", ん: "n",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
  ゃ: "ya", ゅ: "yu", ょ: "yo", ゎ: "wa", ゔ: "vu",
};

// Từ điển Furigana lõi (offline) cho từ vựng thông dụng trong bài giảng/hội thoại tiếng Nhật.
const CORE_KANJI_READINGS = {
  日本語: "にほんご", 日本: "にほん", 英語: "えいご", 勉強: "べんきょう", 学習: "がくしゅう",
  先生: "せんせい", 学生: "がくせい", 大学: "だいがく", 授業: "じゅぎょう", 問題: "もんだい",
  質問: "しつもん", 意味: "いみ", 言葉: "ことば", 単語: "たんご", 文法: "ぶんぽう",
  例文: "れいぶん", 発音: "はつおん", 会話: "かいわ", 説明: "せつめい", 理解: "りかい",
  重要: "じゅうよう", 必要: "ひつよう", 方法: "ほうほう", 技術: "ぎじゅつ", 開発: "かいはつ",
  設計: "せっけい", 実装: "じっそう", 関数: "かんすう", 変数: "へんすう", 配列: "はいれつ",
  情報: "じょうほう", 時間: "じかん", 今日: "きょう", 明日: "あした", 昨日: "きのう",
  毎日: "まいにち", 世界: "せかい", 社会: "しゃかい", 会社: "かいしゃ", 仕事: "しごと",
  人間: "にんげん", 自分: "じぶん", 私: "わたし", 僕: "ぼく", 彼: "かれ", 彼女: "かのじょ",
  見る: "みる", 聞く: "きく", 話す: "はなす", 読む: "よむ", 書く: "かく", 食べる: "たべる",
  行く: "いく", 来る: "くる", 作る: "つくる", 使う: "つかう", 考える: "かんがえる", 知る: "しる",
};

// Chuyển Katakana về Hiragana để quy về 1 bảng chuyển đổi duy nhất.
export function katakanaToHiragana(str) {
  return String(str || "").replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

export function kanaToRomaji(input) {
  const hira = katakanaToHiragana(input);
  let out = "";
  let doubleNext = false;

  for (let i = 0; i < hira.length; i++) {
    const ch = hira[i];
    if (ch === "っ") {
      doubleNext = true;
      continue;
    }
    if (ch === "ー") {
      const lastVowel = out.match(/[aeiou]$/);
      if (lastVowel) out += lastVowel[0];
      continue;
    }

    const pair = hira.slice(i, i + 2);
    let roma = DIGRAPHS[pair];
    if (roma) {
      i++;
    } else {
      roma = MONOGRAPHS[ch];
    }

    if (roma) {
      if (doubleNext) {
        out += roma[0] === "c" ? "t" : roma[0];
        doubleNext = false;
      }
      if (ch === "ん" && i + 1 < hira.length) {
        const nextR = MONOGRAPHS[hira[i + 1]] || "";
        if (/^[aiueoy]/.test(nextR)) roma = "n'";
      }
      out += roma;
    } else {
      doubleNext = false;
      out += ch;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

// Tạo phiên âm hỗ trợ đọc cho từ/câu tiếng Nhật: { kana, romaji }.
export function annotateJapanese(text, externalKana = "") {
  const raw = String(text || "").trim();
  if (!raw) return { kana: "", romaji: "" };

  let kana = String(externalKana || "").trim() || CORE_KANJI_READINGS[raw] || "";
  if (!kana) {
    // Thay thế từng cụm Kanji đã biết trong câu để suy ra Kana + Romaji cục bộ
    let replaced = raw;
    for (const [k, r] of Object.entries(CORE_KANJI_READINGS)) {
      if (replaced.includes(k)) replaced = replaced.split(k).join(r);
    }
    if (/[\u3040-\u30ff]/.test(replaced)) {
      kana = katakanaToHiragana(replaced);
    }
  }
  const romaji = kana ? kanaToRomaji(kana) : /[\u3040-\u30ff]/.test(raw) ? kanaToRomaji(raw) : "";
  return { kana, romaji };
}
