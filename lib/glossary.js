// Quản lý Glossary (từ điển thuật ngữ riêng) + kỹ thuật placeholder bảo vệ thuật ngữ.
// Chạy trong service worker (ES module).
//
// Lưu ở chrome.storage.local (key: miniEjoyGlossaryV1) để không bị giới hạn 8KB của sync.
// Mỗi mục gồm:
//   {
//     id: string,
//     source: "bunny chow",    // cụm từ gốc tiếng Anh
//     target: "",              // rỗng khi mode="keep"; bản dịch cố định khi mode="map"
//     mode: "keep" | "map",    // keep = giữ nguyên không dịch; map = dịch cố định
//     scope: ""                // "" = áp dụng mọi nơi; hoặc chuỗi khớp khoá học/trang
//   }

export const GLOSSARY_STORAGE_KEY = "miniEjoyGlossaryV1";

// Một vài thuật ngữ mẫu mặc định phổ biến để tránh lỗi dịch nghĩa đen ngay từ đầu
// (người dùng có thể xoá/sửa bất kỳ lúc nào trong trang Options).
const DEFAULT_ENTRIES = [
  { id: "seed-bunny-chow", source: "bunny chow", target: "", mode: "keep", scope: "" },
  { id: "seed-biltong", source: "biltong", target: "", mode: "keep", scope: "" },
  { id: "seed-boerewors", source: "boerewors", target: "", mode: "keep", scope: "" },
  { id: "seed-aws", source: "AWS", target: "", mode: "keep", scope: "" },
  { id: "seed-docker", source: "Docker", target: "", mode: "keep", scope: "" },
  { id: "seed-kubernetes", source: "Kubernetes", target: "", mode: "keep", scope: "" },
];

// Những từ tiếng Anh hay viết hoa nhưng KHÔNG phải tên riêng cần khoá cứng giữa câu.
const PROPER_NOUN_IGNORE = new Set([
  "i",
  "i'm",
  "i’m",
  "i've",
  "i’ve",
  "i'll",
  "i’ll",
  "i'd",
  "i’d",
  "ok",
  "okay",
  "english",
  "vietnamese",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "january",
  "february",
  "march",
  "april",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
]);

let cachedEntries = null;
let loadPromise = null;
let listenerBound = false;

function normalizeLangPair(lp) {
  const raw = String(lp || "")
    .trim()
    .toLowerCase();
  if (!raw || raw === "all" || raw === "*") return "";
  const m = raw.match(/^([a-z]{2,3})(?:-[a-z0-9]+)?\s*(?:->|\||:)\s*([a-z]{2,3})(?:-[a-z0-9]+)?$/);
  if (!m) return "";
  return `${m[1]}->${m[2]}`;
}

function makeId(source, scope, langPair = "") {
  const lpPart = langPair ? "-" + langPair.replace("->", "-") : "";
  return (
    "g-" +
    String(source || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-")
      .slice(0, 40) +
    "-" +
    (scope ? String(scope).toLowerCase().slice(0, 24) : "all") +
    lpPart
  );
}

export function sanitizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const source = String(raw.source || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!source || source.length > 120) return null;

  const mode = raw.mode === "map" ? "map" : "keep";
  const target =
    mode === "map"
      ? String(raw.target || "")
          .replace(/\s+/g, " ")
          .trim()
      : "";
  if (mode === "map" && !target) return null;

  const scope = String(raw.scope || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const langPair = normalizeLangPair(raw.langPair);

  return {
    id: String(raw.id || "").trim() || makeId(source, scope, langPair),
    source,
    target,
    mode,
    scope,
    langPair,
  };
}

function dedupeEntries(list) {
  const byKey = new Map();
  for (const item of list) {
    const clean = sanitizeEntry(item);
    if (!clean) continue;
    const key = `${clean.langPair}|${clean.scope.toLowerCase()}|${clean.source.toLowerCase()}`;
    clean.id = makeId(clean.source, clean.scope, clean.langPair);
    byKey.set(key, clean);
  }
  return [...byKey.values()];
}

function bindStorageInvalidation() {
  if (listenerBound) return;
  listenerBound = true;
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[GLOSSARY_STORAGE_KEY]) {
        const next = changes[GLOSSARY_STORAGE_KEY].newValue;
        cachedEntries = Array.isArray(next) ? dedupeEntries(next) : null;
        loadPromise = null;
      }
    });
  } catch (e) {
    /* bỏ qua */
  }
}

export async function getGlossary() {
  bindStorageInvalidation();
  if (cachedEntries) return cachedEntries;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const got = await chrome.storage.local.get(GLOSSARY_STORAGE_KEY);
        if (got && Array.isArray(got[GLOSSARY_STORAGE_KEY])) {
          cachedEntries = dedupeEntries(got[GLOSSARY_STORAGE_KEY]);
          return cachedEntries;
        }
        // Lần đầu khởi tạo: nạp danh sách thuật ngữ mẫu.
        cachedEntries = dedupeEntries(DEFAULT_ENTRIES);
        await chrome.storage.local.set({ [GLOSSARY_STORAGE_KEY]: cachedEntries });
        return cachedEntries;
      } catch (e) {
        cachedEntries = dedupeEntries(DEFAULT_ENTRIES);
        return cachedEntries;
      } finally {
        loadPromise = null;
      }
    })();
  }
  return loadPromise;
}

export async function saveGlossary(entries) {
  const normalized = dedupeEntries(Array.isArray(entries) ? entries : []);
  cachedEntries = normalized;
  await chrome.storage.local.set({ [GLOSSARY_STORAGE_KEY]: normalized });
  return normalized;
}

export async function upsertGlossaryEntry(raw) {
  const clean = sanitizeEntry(raw);
  if (!clean) throw new Error("Thuật ngữ không hợp lệ");
  const list = await getGlossary();
  const next = dedupeEntries([...list, clean]);
  return saveGlossary(next);
}

export async function removeGlossaryEntry({ id, source, scope = "" } = {}) {
  const list = await getGlossary();
  const srcLower = String(source || "").trim().toLowerCase();
  const scopeLower = String(scope || "").trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (id && item.id === id) return false;
    if (
      srcLower &&
      item.source.toLowerCase() === srcLower &&
      item.scope.toLowerCase() === scopeLower
    ) {
      return false;
    }
    return true;
  });
  return saveGlossary(filtered);
}

// Lọc các mục glossary phù hợp với khoá học / trang và cặp ngôn ngữ hiện tại (Phase 10E).
export function activeEntriesForScope(entries, courseScope = "", from = "", to = "") {
  if (!Array.isArray(entries) || !entries.length) return [];
  const sc = String(courseScope || "").toLowerCase();
  const baseFrom = String(from || "")
    .toLowerCase()
    .split(/[-_]/)[0];
  const baseTo = String(to || "")
    .toLowerCase()
    .split(/[-_]/)[0];

  return entries
    .filter((e) => {
      if (e.scope) {
        const ruleScope = e.scope.toLowerCase();
        if (!sc || !sc.includes(ruleScope)) return false;
      }
      if (e.langPair && baseTo) {
        const [ruleFrom, ruleTo] = e.langPair.split("->");
        if (ruleTo && ruleTo !== baseTo) return false;
        if (ruleFrom && baseFrom && baseFrom !== "auto" && ruleFrom !== baseFrom) return false;
      }
      return true;
    })
    .sort((a, b) => b.source.length - a.source.length);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isMostlyAllCaps(text) {
  const letters = text.match(/\p{L}/gu) || [];
  if (letters.length < 6) return false;
  const upper = letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase());
  return upper.length / letters.length > 0.65;
}

// Tìm các cụm từ viết hoa giữa câu (tên riêng) để giữ nguyên khi người dùng bật tuỳ chọn.
function findMidSentenceProperNouns(text) {
  if (!text || isMostlyAllCaps(text)) return [];
  const found = [];
  // Tìm chuỗi 1-3 từ viết hoa chữ cái đầu liên tiếp
  const re = /\b([A-Z][a-zA-Z0-9'-]*(?:\s+[A-Z][a-zA-Z0-9'-]*){0,2})\b/g;
  let m;
  while ((m = re.exec(text))) {
    const phrase = m[1];
    const start = m.index;
    // Bỏ qua từ đứng đầu câu (đầu chuỗi hoặc ngay sau . ? ! : ")
    const before = text.slice(0, start);
    if (!before.trim() || /[.?!:…]["')\]]*\s*$/.test(before)) {
      // Nếu cụm có >=2 từ viết hoa ở đầu câu (vd "South Africa is..."), từ thứ 2 trở đi vẫn là tên riêng,
      // nhưng từ đầu câu có thể là "Today Sarah..." -> tách bỏ từ đầu nếu từ đầu không viết hoa hết.
      const parts = phrase.split(/\s+/);
      if (parts.length >= 2 && !PROPER_NOUN_IGNORE.has(parts[1].toLowerCase())) {
        const sub = parts.slice(1).join(" ");
        if (!PROPER_NOUN_IGNORE.has(sub.toLowerCase())) found.push(sub);
      }
      continue;
    }
    if (PROPER_NOUN_IGNORE.has(phrase.toLowerCase())) continue;
    if (phrase.length < 2) continue;
    found.push(phrase);
  }
  return [...new Set(found)].sort((a, b) => b.length - a.length);
}

// Thay các thuật ngữ trong câu bằng mã giữ chỗ [[T0]], [[T1]]...
// Trả về: { maskedText, replacements: string[], signature: string, hasPlaceholders: boolean }
export function maskWithPlaceholders(text, entries = [], { protectProperNouns = false } = {}) {
  const raw = String(text || "");
  if (!raw) {
    return { maskedText: "", replacements: [], signature: "", hasPlaceholders: false };
  }

  // Không xử lý nếu văn bản gốc vô tình đã chứa [[T0]]
  const cleanRaw = raw.replace(/\[\[\s*T\d+\s*\]\]/gi, "");
  const rules = [];

  for (const entry of entries) {
    rules.push({
      pattern: entry.source,
      replacement: entry.mode === "map" ? entry.target : entry.source,
      caseSensitive: false,
    });
  }

  if (protectProperNouns) {
    for (const noun of findMidSentenceProperNouns(cleanRaw)) {
      const exists = rules.some((r) => r.pattern.toLowerCase() === noun.toLowerCase());
      if (!exists) {
        rules.push({ pattern: noun, replacement: noun, caseSensitive: true });
      }
    }
  }

  if (!rules.length) {
    return { maskedText: cleanRaw, replacements: [], signature: "", hasPlaceholders: false };
  }

  // Sắp theo độ dài giảm dần để cụm dài ("bunny chow") được bắt trước từ đơn ("bunny").
  rules.sort((a, b) => b.pattern.length - a.pattern.length);

  let working = cleanRaw;
  const replacements = [];

  for (const rule of rules) {
    const escaped = escapeRegex(rule.pattern);
    const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(rule.pattern);
    let re;
    if (hasCjk) {
      // Ngôn ngữ CJK không có dấu cách giữa từ -> khớp trực tiếp chuỗi chữ Hán/Kana/Hangul.
      re = new RegExp(escaped, rule.caseSensitive ? "gu" : "giu");
    } else {
      try {
        re = new RegExp(
          `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
          rule.caseSensitive ? "gu" : "giu"
        );
      } catch (e) {
        re = new RegExp(`\\b${escaped}\\b`, rule.caseSensitive ? "g" : "gi");
      }
    }

    working = working.replace(re, (matched) => {
      // Không thay chồng lên mã giữ chỗ đã tạo trước đó
      if (/^\[\[T\d+\]\]$/i.test(matched)) return matched;
      const idx = replacements.length;
      replacements.push(rule.replacement);
      return `[[T${idx}]]`;
    });
  }

  if (!replacements.length) {
    return { maskedText: cleanRaw, replacements: [], signature: "", hasPlaceholders: false };
  }

  const signature = replacements.join("\u0001");
  return {
    maskedText: working,
    replacements,
    signature,
    hasPlaceholders: true,
  };
}

// Khôi phục [[T0]], [[T1]]... sau khi dịch.
// Chấp nhận biến thể khoảng trắng/chữ thường mà Google/MyMemory hay tự đổi (vd "[[ t0 ]]", "[ [T0] ]").
// Nếu thiếu bất kỳ mã nào hoặc còn sót mã lạ -> trả { ok: false } để lớp dịch gọi lại không placeholder.
export function unmaskPlaceholders(translatedText, replacements = []) {
  const raw = String(translatedText || "");
  if (!replacements.length) return { ok: true, text: raw };

  const seen = new Set();
  const tokenRe = /\[\s*\[\s*t\s*(\d+)\s*\]\s*\]/gi;

  const restored = raw.replace(tokenRe, (full, digits) => {
    const idx = Number(digits);
    if (!Number.isInteger(idx) || idx < 0 || idx >= replacements.length) {
      return full;
    }
    seen.add(idx);
    return replacements[idx];
  });

  // Kiểm tra đủ mọi placeholder và không còn sót mảnh [[T...]] nào.
  const allRestored = seen.size === replacements.length;
  const hasStrayToken = /\[\s*\[\s*t\s*\d+\s*\]\s*\]/i.test(restored);

  if (!allRestored || hasStrayToken) {
    return {
      ok: false,
      text: restored.replace(/\[\s*\[\s*t\s*\d+\s*\]\s*\]/gi, "").replace(/\s+/g, " ").trim(),
    };
  }

  return { ok: true, text: restored.replace(/\s+/g, " ").trim() };
}

// Gom dữ liệu glossary gọn cho prompt Gemini (chỉ lấy tối đa 80 mục liên quan để tiết kiệm token).
export function formatGlossaryForPrompt(entries = [], texts = []) {
  if (!entries.length) return { keepList: [], mapList: [] };
  const combined = texts.join(" ").toLowerCase();

  // Ưu tiên mục thật sự xuất hiện trong lô câu hiện tại, sau đó lấy thêm các mục chung ngắn gọn.
  const matched = [];
  const others = [];
  for (const e of entries) {
    if (combined.includes(e.source.toLowerCase())) matched.push(e);
    else others.push(e);
  }
  const selected = [...matched, ...others].slice(0, 60);

  const keepList = selected.filter((e) => e.mode === "keep").map((e) => e.source);
  const mapList = selected
    .filter((e) => e.mode === "map")
    .map((e) => `${e.source} => ${e.target}`);
  return { keepList, mapList };
}
