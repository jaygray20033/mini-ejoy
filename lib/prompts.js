// Mẫu prompt cho Gemini dịch phụ đề theo lô + có ngữ cảnh khoá học & thuật ngữ (Phase 3B - Tầng B).
// Tách riêng thành 1 file để dễ tinh chỉnh mà không đụng logic gọi mạng/cache.

const LANG_NAMES = {
  en: "tiếng Anh",
  vi: "tiếng Việt",
  ja: "tiếng Nhật",
  zh: "tiếng Trung",
  ko: "tiếng Hàn",
};

function langLabel(code, fallback) {
  const key = String(code || "")
    .toLowerCase()
    .split("-")[0];
  return LANG_NAMES[key] || code || fallback;
}

export function buildSubtitleBatchPrompt({
  sentences,
  from = "en",
  to = "vi",
  courseTitle = "",
  lectureTitle = "",
  glossaryKeep = [],
  glossaryMap = [],
  previousSentences = [],
}) {
  const list = Array.isArray(sentences) ? sentences : [];
  const srcName = langLabel(from, "tiếng Anh");
  const tgtName = langLabel(to, "tiếng Việt");
  const cTitle = String(courseTitle || "").trim() || "Khoá học trực tuyến";
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";

  const rules = [
    "- Dịch sát nghĩa, tự nhiên, mạch lạc, đúng văn phong bài giảng/học tập.",
    "- Không thêm ý, không bớt ý, không giải thích, không thêm ghi chú hay đánh số.",
    "- Giữ nguyên tên riêng, tên công nghệ, tên sản phẩm, mã lệnh khi xuất hiện trong câu.",
  ];

  if (glossaryKeep && glossaryKeep.length) {
    rules.push(
      `- GIỮ NGUYÊN (không dịch) các thuật ngữ/tên riêng sau: ${glossaryKeep.join(", ")}`
    );
  }
  if (glossaryMap && glossaryMap.length) {
    rules.push(`- Dùng ĐÚNG các bản dịch cố định sau: ${glossaryMap.join("; ")}`);
  }

  const prevClean = (previousSentences || [])
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .slice(-3);

  const contextLine = prevClean.length
    ? `\nCác câu ngữ cảnh phía trước (CHỈ dùng để hiểu mạch ý, KHÔNG dịch chúng): ${JSON.stringify(
        prevClean
      )}`
    : "";

  return [
    `Bạn là dịch giả phụ đề cho khoá học "${cTitle}" (bài: "${lTitle}").`,
    `Dịch từng câu ${srcName} dưới đây sang ${tgtName} tự nhiên, đúng ngữ cảnh học tập.`,
    `Quy tắc:`,
    ...rules,
    contextLine,
    `Chỉ trả về DUY NHẤT một mảng JSON gồm đúng ${list.length} chuỗi (string), tương ứng 1-1 theo đúng thứ tự câu đầu vào.`,
    `Các câu cần dịch: ${JSON.stringify(list)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
