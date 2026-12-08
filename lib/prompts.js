// Tập trung toàn bộ prompt gọi Gemini cho cả:
// - Phase 3B (Tầng B): dịch phụ đề theo lô có ngữ cảnh & glossary
// - Phase 6 (AI Plus): 💡 Giải thích câu, 🧠 Nghĩa từ trong câu, 📝 Tóm tắt bài giảng
// Mọi prompt đều yêu cầu trả về JSON cố định để parse an toàn.

const LANG_NAMES = {
  auto: "ngôn ngữ gốc (tự nhận diện)",
  en: "tiếng Anh",
  vi: "tiếng Việt",
  ja: "tiếng Nhật",
  zh: "tiếng Trung",
  ko: "tiếng Hàn",
  fr: "tiếng Pháp",
  de: "tiếng Đức",
  es: "tiếng Tây Ban Nha",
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
  spokenMode = false,
}) {
  const list = Array.isArray(sentences) ? sentences : [];
  const srcName = langLabel(from, "tiếng Anh");
  const tgtName = langLabel(to, "tiếng Việt");
  const cTitle = String(courseTitle || "").trim() || "Khoá học trực tuyến";
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";

  const rules = spokenMode
    ? [
        "- ĐANG DÙNG CHO THUYẾT MINH GIỌNG NÓI (DUBBING): dịch bằng VĂN NÓI giảng bài tự nhiên, thân thiện, giàu nhịp điệu như giảng viên người Việt đang nói trực tiếp (có thể xưng 'ta'/'mình' - 'bạn').",
        "- Câu dịch phải GỌN, súc tích, số âm tiết tương đương độ dài câu nói gốc để đọc khớp miệng giảng viên; ngắt dấu phẩy tự nhiên theo nhịp thở, bỏ hẳn từ thừa kiểu văn viết ('việc thực hiện', 'tiến hành', 'một cách').",
        "- Giữ nguyên ngắn gọn các thuật ngữ lập trình/công nghệ quen thuộc (code, file, bug, log, API, async, state, props, container, server, tên hàm/biến).",
        "- Không thêm giải thích hay ghi chú ngoài nội dung câu.",
      ]
    : [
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

// --- Phase 6: 💡 Giải thích câu (ngữ pháp, cụm từ/thành ngữ, ví dụ tương tự) ---
export function buildExplainSentencePrompt({
  sentence,
  from = "en",
  to = "vi",
  surroundingBefore = [],
  surroundingAfter = [],
  courseTitle = "",
  lectureTitle = "",
}) {
  const srcName = langLabel(from, "ngoại ngữ");
  const tgtName = langLabel(to, "tiếng Việt");
  const cTitle = String(courseTitle || "").trim() || `Khoá học ${srcName}`;
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";
  const before = (surroundingBefore || []).map((s) => String(s || "").trim()).filter(Boolean).slice(-2);
  const after = (surroundingAfter || []).map((s) => String(s || "").trim()).filter(Boolean).slice(0, 2);

  return [
    `Bạn là trợ giảng ${srcName} cho người học sử dụng ${tgtName} đang xem khoá "${cTitle}" (bài: "${lTitle}").`,
    `Hãy phân tích câu phụ đề ${srcName} dưới đây một cách ngắn gọn, chính xác, dễ hiểu bằng ${tgtName}.`,
    before.length ? `Câu ngay trước (ngữ cảnh): ${JSON.stringify(before)}` : "",
    `Câu cần giải thích: ${JSON.stringify(String(sentence || "").trim())}`,
    after.length ? `Câu ngay sau (ngữ cảnh): ${JSON.stringify(after)}` : "",
    `Chỉ trả về DUY NHẤT một JSON object hợp lệ theo đúng cấu trúc sau (không bọc markdown, không viết chữ ngoài JSON):`,
    `{`,
    `  "translation": "Bản dịch tiếng Việt tự nhiên, đúng ngữ cảnh bài học",`,
    `  "grammar": [`,
    `    { "pattern": "Tên/mẫu cấu trúc ngữ pháp trong câu", "explanation": "Giải thích ngắn gọn bằng tiếng Việt" }`,
    `  ],`,
    `  "idioms": [`,
    `    { "phrase": "Thành ngữ / cụm động từ / thuật ngữ đáng chú ý (nếu có)", "meaning": "Nghĩa tiếng Việt trong ngữ cảnh này" }`,
    `  ],`,
    `  "examples": [`,
    `    { "en": "Câu ví dụ tiếng Anh tương tự 1", "vi": "Bản dịch tiếng Việt 1" },`,
    `    { "en": "Câu ví dụ tiếng Anh tương tự 2", "vi": "Bản dịch tiếng Việt 2" }`,
    `  ]`,
    `}`,
    `Lưu ý: mảng "examples" gồm 2–3 ví dụ ngắn gọn, thiết thực; nếu câu không có thành ngữ đặc biệt thì vẫn chọn 1–2 cụm từ học thuật/chuyên ngành quan trọng trong câu đưa vào "idioms".`,
  ]
    .filter(Boolean)
    .join("\n");
}

// --- Phase 6: 🧠 Nghĩa của từ/cụm từ trong câu (Word-in-context) ---
export function buildWordInContextPrompt({
  word,
  sentence,
  from = "en",
  to = "vi",
  surroundingBefore = [],
  surroundingAfter = [],
  courseTitle = "",
  lectureTitle = "",
}) {
  const srcName = langLabel(from, "ngoại ngữ");
  const tgtName = langLabel(to, "tiếng Việt");
  const cTitle = String(courseTitle || "").trim() || `Khoá học ${srcName}`;
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";
  const before = (surroundingBefore || []).map((s) => String(s || "").trim()).filter(Boolean).slice(-2);
  const after = (surroundingAfter || []).map((s) => String(s || "").trim()).filter(Boolean).slice(0, 1);

  return [
    `Bạn là từ điển ngữ cảnh ${srcName} – ${tgtName} thông minh cho người học khoá "${cTitle}" (bài: "${lTitle}").`,
    `Giải thích nghĩa chính xác của từ/cụm từ "${String(word || "").trim()}" ngay trong câu phụ đề bên dưới.`,
    before.length ? `Câu trước đó: ${JSON.stringify(before)}` : "",
    `Câu chứa từ: ${JSON.stringify(String(sentence || "").trim())}`,
    after.length ? `Câu tiếp theo: ${JSON.stringify(after)}` : "",
    `Chỉ trả về DUY NHẤT một JSON object hợp lệ theo đúng cấu trúc sau:`,
    `{`,
    `  "meaning_in_context": "Nghĩa tiếng Việt ngắn gọn, chuẩn xác nhất của từ/cụm này trong câu",`,
    `  "pos_in_context": "Từ loại / vai trò trong câu (vd: cụm động từ, danh từ chuyên ngành...)",`,
    `  "nuance": "Giải thích 1–2 câu vì sao mang nghĩa này (khác gì nghĩa đen thông thường nếu có)",`,
    `  "sentence_vi": "Bản dịch tiếng Việt tự nhiên cho toàn bộ câu chứa từ",`,
    `  "examples": [`,
    `    { "en": "1 câu ví dụ khác dùng từ này với đúng nghĩa trên", "vi": "Bản dịch tiếng Việt" }`,
    `  ]`,
    `}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// --- Phase 6: 📝 Tóm tắt bài giảng từ transcript (hỗ trợ chia nhỏ nếu bài dài) ---
export function buildSummarizeChunkPrompt({
  transcriptText,
  partIndex = 1,
  totalParts = 1,
  courseTitle = "",
  lectureTitle = "",
}) {
  const cTitle = String(courseTitle || "").trim() || "Khoá học trực tuyến";
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";
  const partLabel =
    totalParts > 1 ? ` (Phần ${partIndex}/${totalParts} của bài giảng)` : "";

  return [
    `Bạn là trợ lý học tập tóm tắt bài giảng "${lTitle}" thuộc khoá "${cTitle}"${partLabel} bằng tiếng Việt.`,
    `Dựa hoàn toàn vào nội dung transcript bên dưới, hãy tóm tắt cô đọng, giữ nguyên các thuật ngữ chuyên ngành quan trọng.`,
    `Chỉ trả về DUY NHẤT một JSON object hợp lệ theo đúng cấu trúc sau:`,
    `{`,
    `  "overview": "Tóm tắt tổng quan nội dung trong 2–3 câu rõ ràng",`,
    `  "key_points": [`,
    `    "Ý chính 1",`,
    `    "Ý chính 2",`,
    `    "Ý chính 3"`,
    `  ],`,
    `  "key_terms": [`,
    `    { "term": "Thuật ngữ tiếng Anh quan trọng", "meaning": "Giải thích ngắn gọn bằng tiếng Việt" }`,
    `  ],`,
    `  "takeaway": "1 câu đúc kết cốt lõi người học cần nhớ nhất"`,
    `}`,
    `Transcript bài giảng:\n${String(transcriptText || "").trim()}`,
  ].join("\n");
}

export function buildMergeSummariesPrompt({
  partialSummaries,
  courseTitle = "",
  lectureTitle = "",
}) {
  const cTitle = String(courseTitle || "").trim() || "Khoá học trực tuyến";
  const lTitle = String(lectureTitle || "").trim() || "Bài giảng video";

  return [
    `Bạn là trợ lý học tập tổng hợp bản tóm tắt hoàn chỉnh cho bài giảng "${lTitle}" (khoá "${cTitle}") bằng tiếng Việt.`,
    `Dưới đây là bản tóm tắt của từng phần trong bài giảng dài. Hãy hợp nhất chúng thành MỘT bản tóm tắt mạch lạc, không trùng lặp.`,
    `Chỉ trả về DUY NHẤT một JSON object hợp lệ theo đúng cấu trúc sau:`,
    `{`,
    `  "overview": "Tóm tắt tổng quan toàn bài giảng trong 2–4 câu",`,
    `  "key_points": ["4–7 ý chính quan trọng nhất xuyên suốt bài"],`,
    `  "key_terms": [`,
    `    { "term": "Thuật ngữ quan trọng", "meaning": "Giải thích ngắn gọn" }`,
    `  ],`,
    `  "takeaway": "1–2 câu đúc kết cốt lõi cần nhớ sau bài học"`,
    `}`,
    `Dữ liệu tóm tắt từng phần: ${JSON.stringify(partialSummaries)}`,
  ].join("\n");
}

function styleInstruction(style, tgtName) {
  if (style === "academic") {
    return `- Phong cách HỌC THUẬT & CHUYÊN NGÀNH (chuẩn bài đọc Coursera/Udemy): dịch chuẩn xác thuật ngữ học thuật sang ${tgtName}, ở lần xuất hiện đầu tiên của thuật ngữ chuyên môn quan trọng hãy mở ngoặc ghi kèm từ gốc (ví dụ: "hạ độ dốc (gradient descent)").`;
  }
  if (style === "concise") {
    return `- Phong cách SÚC TÍCH & SÁNG RÕ: diễn đạt gọn gàng, gãy gọn bằng ${tgtName}, loại bỏ sự rườm rà nhưng giữ trọn 100% luận điểm và thông tin kỹ thuật.`;
  }
  return `- Phong cách TỰ NHIÊN & THOÁT Ý CHUẨN NGỮ CẢNH: dịch mượt mà như biên tập viên chuyên ngành bản ngữ viết bằng ${tgtName}; tuyệt đối KHÔNG dịch word-by-word khô cứng kiểu dịch máy bám câu chữ tiếng Anh.`;
}

// --- Dịch đoạn văn bôi đen chuẩn ngữ cảnh (Reading / Passage Translator) ---
export function buildPassageTranslatePrompt({
  paragraphs,
  from = "auto",
  to = "vi",
  style = "natural",
  pageTitle = "",
  courseTitle = "",
  sectionHeading = "",
  surroundingBefore = "",
  surroundingAfter = "",
  glossaryKeep = [],
  glossaryMap = [],
}) {
  const list = Array.isArray(paragraphs) ? paragraphs : [];
  const srcName = langLabel(from, "ngôn ngữ gốc");
  const tgtName = langLabel(to, "tiếng Việt");
  const titleLine = [courseTitle, pageTitle, sectionHeading]
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .join(" › ");

  const rules = [
    styleInstruction(style, tgtName),
    "- Phân tích kỹ chủ đề bài viết để chọn đúng nghĩa chuyên ngành (vd trong CNTT: state = trạng thái, thread = luồng, branch = nhánh, instance = thực thể/instance; không dịch nghĩa đen sai lệch).",
    "- Giữ nguyên tên hàm, tên biến, câu lệnh code, tên công nghệ/thư viện (vd: Docker, React, useEffect, SQL, API).",
  ];
  if (glossaryKeep && glossaryKeep.length) {
    rules.push(`- GIỮ NGUYÊN các từ/thuật ngữ sau: ${glossaryKeep.join(", ")}`);
  }
  if (glossaryMap && glossaryMap.length) {
    rules.push(`- Dùng ĐÚNG các bản dịch cố định sau: ${glossaryMap.join("; ")}`);
  }

  return [
    `Bạn là dịch giả chuyên sâu về bài đọc học thuật, tài liệu kỹ thuật & bài báo chất lượng cao từ ${srcName} sang ${tgtName}.`,
    titleLine ? `Ngữ cảnh bài viết / khoá học: "${titleLine}".` : "",
    surroundingBefore
      ? `Đoạn ngay trước vùng bôi đen (CHỈ để hiểu mạch văn, KHÔNG dịch): ${JSON.stringify(
          String(surroundingBefore).slice(-350)
        )}`
      : "",
    surroundingAfter
      ? `Đoạn ngay sau vùng bôi đen (CHỈ để hiểu mạch văn, KHÔNG dịch): ${JSON.stringify(
          String(surroundingAfter).slice(0, 350)
        )}`
      : "",
    `Quy tắc biên dịch:`,
    ...rules,
    `Chỉ trả về DUY NHẤT một JSON object hợp lệ (không bọc markdown, không giải thích ngoài JSON) theo cấu trúc:`,
    `{`,
    `  "paragraphs": ["Mảng gồm ĐÚNG ${list.length} chuỗi bản dịch tương ứng 1-1 với ${list.length} đoạn đầu vào"],`,
    `  "summary": "Tóm tắt 1 câu ý cốt lõi nếu tổng văn bản dài trên 60 từ, ngược lại để chuỗi rỗng \\"\\"",`,
    `  "key_terms": [`,
    `    { "term": "Thuật ngữ / cụm từ hay trong đoạn (tối đa 4 mục)", "meaning": "Nghĩa chuẩn xác trong ngữ cảnh bài này" }`,
    `  ]`,
    `}`,
    `Các đoạn cần dịch (${list.length} đoạn): ${JSON.stringify(list)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// --- Dịch song ngữ hàng loạt cho cả bài viết / bài Reading (Coursera, Udemy, Blog, Docs...) ---
export function buildArticleBatchPrompt({
  blocks,
  from = "auto",
  to = "vi",
  style = "natural",
  pageTitle = "",
  courseTitle = "",
  sectionHeading = "",
  previousBlocks = [],
  glossaryKeep = [],
  glossaryMap = [],
}) {
  const list = Array.isArray(blocks) ? blocks : [];
  const srcName = langLabel(from, "ngôn ngữ gốc");
  const tgtName = langLabel(to, "tiếng Việt");
  const titleLine = [courseTitle, pageTitle, sectionHeading]
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .join(" › ");

  const prevClean = (previousBlocks || [])
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .slice(-2);

  const rules = [
    styleInstruction(style, tgtName),
    "- Đảm bảo mạch văn liền lạc giữa các đoạn liên tiếp, dịch đúng thuật ngữ chuyên ngành của bài đọc.",
    "- Giữ nguyên mã nguồn, tên hàm, tên biến, công thức và tên riêng quốc tế.",
  ];
  if (glossaryKeep && glossaryKeep.length) {
    rules.push(`- GIỮ NGUYÊN: ${glossaryKeep.join(", ")}`);
  }
  if (glossaryMap && glossaryMap.length) {
    rules.push(`- Dịch cố định: ${glossaryMap.join("; ")}`);
  }

  return [
    `Bạn là biên tập viên dịch thuật bài đọc "${titleLine || "Bài viết chuyên đề"}" từ ${srcName} sang ${tgtName}.`,
    `Quy tắc:`,
    ...rules,
    prevClean.length
      ? `Đoạn ngay trước lô này (CHỈ để nối mạch ý, KHÔNG dịch): ${JSON.stringify(prevClean)}`
      : "",
    `Chỉ trả về DUY NHẤT một mảng JSON gồm ĐÚNG ${list.length} chuỗi bản dịch tương ứng 1-1 theo thứ tự các đoạn đầu vào (không bọc markdown, không đánh số).`,
    `Các đoạn cần dịch: ${JSON.stringify(list)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
