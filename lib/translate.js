// Lớp dịch dùng chung (chạy trong service worker).
//
// Hỗ trợ:
// - Tầng A (miễn phí, không cần key): Google gtx + MyMemory + bảo vệ thuật ngữ bằng
//   placeholder [[T0]] từ Glossary & từ viết hoa giữa câu (tự gọi lại không placeholder
//   nếu engine làm mất mã -> không bao giờ lộ mã [[T0]] ra màn hình).
// - Tầng B (Gemini API key lưu riêng trong chrome.storage.local, không sync, không log):
//   dịch câu đơn hoặc dịch theo lô 8–15 câu kèm tiêu đề khoá/bài + glossary + câu trước;
//   kiểm tra JSON mảng đúng độ dài, lỗi/hết quota tự rơi về Google -> MyMemory (có cooldown 5 phút).

import { cacheGet, cacheSet } from "./translate-cache.js";
import {
  getGlossary,
  activeEntriesForScope,
  maskWithPlaceholders,
  unmaskPlaceholders,
  formatGlossaryForPrompt,
} from "./glossary.js";
import { buildSubtitleBatchPrompt } from "./prompts.js";

const REQUEST_TIMEOUT_MS = 10000;
const GEMINI_TIMEOUT_MS = 18000;
const COOLDOWN_MS = 5 * 60 * 1000;
const COOLDOWN_KEY = "miniEjoyEngineCooldownV1";
export const GEMINI_SECRET_KEY = "miniEjoyGeminiSecretV1";
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const MAX_BATCH_SIZE = 12;

const blockedUntil = new Map(); // tên engine -> timestamp
let cooldownLoaded = false;

async function loadCooldown() {
  if (cooldownLoaded) return;
  cooldownLoaded = true;
  try {
    const got = await chrome.storage.session.get(COOLDOWN_KEY);
    const raw = (got && got[COOLDOWN_KEY]) || {};
    const now = Date.now();
    for (const [name, until] of Object.entries(raw)) {
      if (Number(until) > now) blockedUntil.set(name, Number(until));
    }
  } catch (e) {
    /* storage.session không có -> chỉ nhớ trong bộ nhớ */
  }
}

function saveCooldown() {
  const now = Date.now();
  for (const [name, until] of blockedUntil) if (until <= now) blockedUntil.delete(name);
  try {
    const payload = Object.fromEntries(blockedUntil);
    Promise.resolve(chrome.storage.session.set({ [COOLDOWN_KEY]: payload })).catch(() => {});
  } catch (e) {
    /* bỏ qua */
  }
}

export async function getGeminiSecret() {
  try {
    const got = await chrome.storage.local.get(GEMINI_SECRET_KEY);
    const raw = got && got[GEMINI_SECRET_KEY];
    const apiKey = raw && typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
    return { apiKey };
  } catch (e) {
    return { apiKey: "" };
  }
}

export async function setGeminiSecret(apiKey) {
  const clean = String(apiKey || "").trim();
  if (!clean) {
    await chrome.storage.local.remove(GEMINI_SECRET_KEY);
    blockedUntil.delete("gemini");
    saveCooldown();
    return { hasKey: false, maskedHint: "" };
  }
  await chrome.storage.local.set({ [GEMINI_SECRET_KEY]: { apiKey: clean } });
  blockedUntil.delete("gemini");
  saveCooldown();
  return { hasKey: true, maskedHint: maskKeyHint(clean) };
}

export async function getGeminiKeyStatus() {
  const { apiKey } = await getGeminiSecret();
  return {
    hasKey: !!apiKey,
    maskedHint: apiKey ? maskKeyHint(apiKey) : "",
  };
}

function maskKeyHint(key) {
  const k = String(key || "").trim();
  if (!k) return "";
  if (k.length <= 8) return "••••••••";
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

export function normalizeText(text) {
  let value = String(text || "").replace(/<br\s*\/?>/gi, " ");
  value = value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  value = value
    .replace(
      /[[(]\s*(music|applause|laughter|inaudible|silence|sound effect|background noise)\s*[\])]/gi,
      " "
    )
    .replace(/[♪♫♬♩]/g, " ");
  return value.replace(/\s+/g, " ").trim();
}

function hash53(input, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// Key cache tính cả dấu vân tay glossary áp lên câu hiện tại để khi người dùng vừa bấm
// "Đừng dịch từ này" thì bản dịch mới được tính ngay mà không vướng bản dịch cũ trong cache.
function cacheKey(text, from, to, engine, ruleSig = "") {
  const sigPart = ruleSig ? ":" + hash53(ruleSig) : "";
  return `${from}|${to}|${engine}|${text.length}|${hash53(text)}${sigPart}`;
}

function ruleSignatureForSentence(text, entries, protectProperNouns) {
  const masked = maskWithPlaceholders(text, entries, { protectProperNouns });
  return masked.hasPlaceholders ? `${masked.maskedText}|${masked.signature}` : "";
}

function normalizeOptions(options) {
  if (typeof options === "string") {
    return {
      from: "en",
      to: options || "vi",
      engine: "auto",
      geminiModel: DEFAULT_GEMINI_MODEL,
      protectProperNouns: false,
      context: {},
    };
  }
  const opts = options || {};
  const model = String(opts.geminiModel || "").trim();
  return {
    from: opts.from || "en",
    to: opts.to || "vi",
    engine: opts.engine || "auto",
    geminiModel: /^[a-zA-Z0-9._:-]{2,80}$/.test(model) ? model : DEFAULT_GEMINI_MODEL,
    protectProperNouns: !!opts.protectProperNouns,
    context: opts.context && typeof opts.context === "object" ? opts.context : {},
  };
}

async function fetchWithTimeout(url, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function googleGtxRaw(text, from, to) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
    encodeURIComponent(from) +
    "&tl=" +
    encodeURIComponent(to) +
    "&dt=t&q=" +
    encodeURIComponent(text);
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error("google " + r.status);
  const d = await r.json();
  return d[0].map((x) => x[0]).join("");
}

async function myMemoryRaw(text, from, to) {
  let src = String(from || "en").trim();
  if (!src || src.toLowerCase() === "auto") {
    if (/[\u3040-\u30ff]/.test(text)) src = "ja";
    else if (/[\uac00-\ud7af]/.test(text)) src = "ko";
    else if (/[\u4e00-\u9fff]/.test(text)) src = "zh-CN";
    else src = "en";
  } else if (src.toLowerCase() === "zh") {
    src = "zh-CN";
  }
  const tgt = String(to || "vi").toLowerCase() === "zh" ? "zh-CN" : to || "vi";
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text) +
    "&langpair=" +
    encodeURIComponent(src + "|" + tgt);
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error("mymemory " + r.status);
  const d = await r.json();
  if (d.responseStatus && Number(d.responseStatus) >= 400) {
    throw new Error("mymemory " + d.responseStatus);
  }
  return d.responseData.translatedText;
}

// Bọc Google/MyMemory bằng cơ chế placeholder thuật ngữ an toàn.
async function runWithPlaceholderProtection(rawEngineFn, text, from, to, entries, protectProperNouns) {
  const masked = maskWithPlaceholders(text, entries, { protectProperNouns });
  if (!masked.hasPlaceholders) {
    return rawEngineFn(text, from, to);
  }

  const translatedMasked = await rawEngineFn(masked.maskedText, from, to);
  const restored = unmaskPlaceholders(translatedMasked, masked.replacements);
  if (restored.ok && restored.text) {
    return restored.text;
  }

  // Engine làm mất/hỏng mã [[T...]] -> tự dịch lại câu gốc không placeholder để không lộ mã lạ.
  const plain = await rawEngineFn(text, from, to);
  return String(plain || "")
    .replace(/\[\s*\[\s*t\s*\d+\s*\]\s*\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseGeminiArrayResponse(rawText, expectedLength) {
  let clean = String(rawText || "").trim();
  // Bỏ rào ```json ... ``` nếu model có bọc markdown
  clean = clean.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch (e) {
    // Thử trích mảng JSON [...] đầu tiên trong chuỗi nếu có chữ thừa bao ngoài
    const start = clean.indexOf("[");
    const end = clean.lastIndexOf("]");
    if (start >= 0 && end > start) {
      parsed = JSON.parse(clean.slice(start, end + 1));
    } else {
      throw new Error("Gemini trả JSON không hợp lệ");
    }
  }

  if (!Array.isArray(parsed) || parsed.length !== expectedLength) {
    throw new Error(
      `Gemini trả ${Array.isArray(parsed) ? parsed.length : "không phải mảng"}/${expectedLength} phần tử`
    );
  }

  const out = parsed.map((item) =>
    String(item == null ? "" : item)
      .replace(/\[\s*\[\s*t\s*\d+\s*\]\s*\]/gi, "")
      .replace(/\s+/g, " ")
      .trim()
  );
  if (out.some((s) => !s)) {
    throw new Error("Gemini trả phần tử rỗng");
  }
  return out;
}

// Gọi trực tiếp Gemini generateContent. Key truyền qua header x-goog-api-key (không gắn vào URL).
async function callGeminiBatchOnce({
  sentences,
  apiKey,
  model,
  from,
  to,
  entries,
  context,
}) {
  if (!apiKey) {
    const err = new Error("Chưa cấu hình Gemini API key");
    err.code = "NO_KEY";
    throw err;
  }
  const cleanModel = String(model || DEFAULT_GEMINI_MODEL)
    .trim()
    .replace(/^models\//i, "");
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cleanModel) +
    ":generateContent";

  const { keepList, mapList } = formatGlossaryForPrompt(entries, sentences);
  const prompt = buildSubtitleBatchPrompt({
    sentences,
    from,
    to,
    courseTitle: context && context.courseTitle,
    lectureTitle: context && context.lectureTitle,
    glossaryKeep: keepList,
    glossaryMap: mapList,
    previousSentences: context && context.previousSentences,
  });

  const generationConfig = {
    temperature: 0.2,
    responseMimeType: "application/json",
  };
  // Tắt suy nghĩ ẩn (thinking) trên dòng gemini-2.5-flash để giảm độ trễ dịch trực tiếp từ ~2.5s xuống ~300ms!
  if (/^gemini-2\.5-flash/i.test(cleanModel)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  let resp;
  try {
    resp = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig,
        }),
      },
      GEMINI_TIMEOUT_MS
    );
  } catch (netErr) {
    const err = new Error(
      netErr && netErr.name === "AbortError"
        ? "Quá thời gian chờ phản hồi từ Gemini"
        : "Không kết nối được tới máy chủ Gemini (kiểm tra mạng)"
    );
    err.code = "NETWORK";
    throw err;
  }

  if (!resp.ok) {
    let statusMsg = `Gemini lỗi HTTP ${resp.status}`;
    let code = "HTTP_" + resp.status;
    if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
      statusMsg = "API key không hợp lệ hoặc không có quyền truy cập model này (" + resp.status + ")";
      code = "BAD_KEY";
    } else if (resp.status === 404) {
      statusMsg = `Không tìm thấy model "${cleanModel}" (404) — hãy chọn/nhập tên model khác`;
      code = "MODEL_NOT_FOUND";
    } else if (resp.status === 429) {
      statusMsg = "Đã chạm giới hạn tốc độ / hết hạn mức miễn phí Gemini (429)";
      code = "QUOTA";
    }
    const err = new Error(statusMsg);
    err.code = code;
    err.status = resp.status;
    throw err;
  }

  const data = await resp.json();
  const textOut =
    data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    Array.isArray(data.candidates[0].content.parts)
      ? data.candidates[0].content.parts.map((p) => p.text || "").join("")
      : "";

  if (!textOut) {
    const err = new Error("Gemini trả phản hồi rỗng (có thể bị bộ lọc chặn)");
    err.code = "EMPTY";
    throw err;
  }

  return parseGeminiArrayResponse(textOut, sentences.length);
}

// Gọi Gemini với tối đa 1 lần thử lại nếu trả sai độ dài mảng JSON (không thử lại khi lỗi key/quota).
async function geminiTranslateBatch(sentences, { apiKey, model, from, to, entries, context }) {
  try {
    return await callGeminiBatchOnce({ sentences, apiKey, model, from, to, entries, context });
  } catch (firstErr) {
    const nonRetryable =
      firstErr &&
      ["NO_KEY", "BAD_KEY", "MODEL_NOT_FOUND", "QUOTA", "NETWORK"].includes(firstErr.code);
    if (nonRetryable) throw firstErr;
    return await callGeminiBatchOnce({ sentences, apiKey, model, from, to, entries, context });
  }
}

const BASIC_ENGINES = {
  google: googleGtxRaw,
  mymemory: myMemoryRaw,
};

function buildEngineOrder(requestedEngine, hasGeminiKey) {
  if (requestedEngine === "google") return ["google"];
  if (requestedEngine === "mymemory") return ["mymemory"];
  // Với "gemini": ưu tiên Gemini, nhưng nếu hết quota / mất mạng / lỗi thì rơi về Google -> MyMemory
  // để không làm chết phụ đề lúc đang học (đúng yêu cầu mục 5.5-B & 5.5-E).
  if (requestedEngine === "gemini") return ["gemini", "google", "mymemory"];
  // "auto": nếu người dùng đã nhập Gemini key thì ưu tiên Gemini trước, chưa có key thì Google -> MyMemory.
  return hasGeminiKey ? ["gemini", "google", "mymemory"] : ["google", "mymemory"];
}

export async function translate(text, options = {}) {
  const opts = normalizeOptions(options);
  const { from, to, engine, geminiModel, protectProperNouns, context } = opts;
  const value = normalizeText(text);
  if (!value) return { text: "", engine: null, cached: false };

  if (!["auto", "gemini", "google", "mymemory"].includes(engine)) {
    throw new Error("Engine không hỗ trợ: " + engine);
  }

  const [allGlossary, { apiKey }, _] = await Promise.all([
    getGlossary(),
    getGeminiSecret(),
    loadCooldown(),
  ]);
  const entries = activeEntriesForScope(allGlossary, context.courseScope, from, to);
  const ruleSig = ruleSignatureForSentence(value, entries, protectProperNouns);

  const order = buildEngineOrder(engine, !!apiKey).filter(
    (name) => name !== "gemini" || !!apiKey
  );
  if (!order.length) {
    throw new Error("Không có engine dịch khả dụng");
  }

  // 1) Kiểm tra cache lâu dài theo thứ tự ưu tiên engine.
  for (const name of order) {
    const hit = await cacheGet(cacheKey(value, from, to, name, ruleSig));
    if (hit) return { text: hit, engine: name, cached: true };
  }

  // 2) Lọc các engine đang bị cooldown (áp dụng khi có nhiều lựa chọn dự phòng).
  const now = Date.now();
  let candidates = order;
  if (order.length > 1) {
    candidates = order.filter((name) => (blockedUntil.get(name) || 0) <= now);
    if (!candidates.length) candidates = [order[0]];
  }

  let lastError;
  for (const name of candidates) {
    try {
      let result;
      if (name === "gemini") {
        const arr = await geminiTranslateBatch([value], {
          apiKey,
          model: geminiModel,
          from,
          to,
          entries,
          context,
        });
        result = arr[0];
      } else {
        result = await runWithPlaceholderProtection(
          BASIC_ENGINES[name],
          value,
          from,
          to,
          entries,
          protectProperNouns
        );
      }

      if (!result) throw new Error(name + " trả về rỗng");
      await cacheSet(cacheKey(value, from, to, name, ruleSig), result);
      blockedUntil.delete(name);
      saveCooldown();
      return { text: result, engine: name, cached: false };
    } catch (e) {
      lastError = e;
      if (order.length > 1) {
        blockedUntil.set(name, Date.now() + COOLDOWN_MS);
        saveCooldown();
      }
    }
  }

  throw lastError || new Error("Không có engine dịch khả dụng");
}

// Dịch theo lô (8–15 câu mỗi lượt cho Gemini, hoặc prefetch hàng loạt).
// Trả về: { items: [{ text, translated, engine, cached }], engine }
export async function translateBatch(texts, options = {}) {
  const opts = normalizeOptions(options);
  const { from, to, engine, geminiModel, protectProperNouns, context } = opts;
  const rawList = Array.isArray(texts) ? texts : [];
  const normalized = rawList.map((t) => normalizeText(t));

  if (!normalized.some(Boolean)) {
    return { items: normalized.map((t) => ({ text: t, translated: "", engine: null, cached: false })) };
  }

  const [allGlossary, { apiKey }] = await Promise.all([
    getGlossary(),
    getGeminiSecret(),
    loadCooldown(),
  ]);
  const entries = activeEntriesForScope(allGlossary, context.courseScope, from, to);
  const order = buildEngineOrder(engine, !!apiKey).filter(
    (name) => name !== "gemini" || !!apiKey
  );

  const results = new Array(normalized.length).fill(null);
  const uncachedIndices = [];

  for (let i = 0; i < normalized.length; i++) {
    const val = normalized[i];
    if (!val) {
      results[i] = { text: "", translated: "", engine: null, cached: false };
      continue;
    }
    const sig = ruleSignatureForSentence(val, entries, protectProperNouns);
    let hit = null;
    let hitEngine = null;
    for (const name of order) {
      const cached = await cacheGet(cacheKey(val, from, to, name, sig));
      if (cached) {
        hit = cached;
        hitEngine = name;
        break;
      }
    }
    if (hit) {
      results[i] = { text: val, translated: hit, engine: hitEngine, cached: true };
    } else {
      uncachedIndices.push(i);
    }
  }

  if (!uncachedIndices.length) {
    return { items: results };
  }

  const now = Date.now();
  const canUseGemini =
    order.includes("gemini") && !!apiKey && (blockedUntil.get("gemini") || 0) <= now;

  if (canUseGemini) {
    // Chia thành các lô tối đa MAX_BATCH_SIZE (12 câu) để ổn định JSON và giữ ngữ cảnh.
    let geminiFailed = false;
    for (let offset = 0; offset < uncachedIndices.length; offset += MAX_BATCH_SIZE) {
      const chunkIdx = uncachedIndices.slice(offset, offset + MAX_BATCH_SIZE);
      const chunkSentences = chunkIdx.map((idx) => normalized[idx]);

      // Lấy 2-3 câu ngay trước lô này làm ngữ cảnh cho Gemini
      const firstIdx = chunkIdx[0];
      const prevFromBatch = normalized.slice(Math.max(0, firstIdx - 3), firstIdx).filter(Boolean);
      const prevContext = prevFromBatch.length
        ? prevFromBatch
        : (context.previousSentences || []).slice(-3);

      try {
        const translatedChunk = await geminiTranslateBatch(chunkSentences, {
          apiKey,
          model: geminiModel,
          from,
          to,
          entries,
          context: { ...context, previousSentences: prevContext },
        });
        blockedUntil.delete("gemini");
        saveCooldown();

        for (let k = 0; k < chunkIdx.length; k++) {
          const origIdx = chunkIdx[k];
          const val = normalized[origIdx];
          const tr = translatedChunk[k];
          const sig = ruleSignatureForSentence(val, entries, protectProperNouns);
          await cacheSet(cacheKey(val, from, to, "gemini", sig), tr);
          results[origIdx] = { text: val, translated: tr, engine: "gemini", cached: false };
        }
      } catch (e) {
        blockedUntil.set("gemini", Date.now() + COOLDOWN_MS);
        saveCooldown();
        geminiFailed = true;
        break;
      }
    }

    if (!geminiFailed) {
      return { items: results };
    }
  }

  // Khi người dùng chưa nhập Gemini API key (hoặc Gemini tạm nghỉ):
  // Gộp cả lô 10–12 câu nối bằng '\n' gửi trong 1 HTTP request duy nhất tới Google gtx!
  // Giảm 12 lần số lượng request -> tránh dính HTTP 429 và dịch đón đầu cả lô chỉ mất ~160 ms!
  const canUseGoogleBatch =
    order.includes("google") &&
    (blockedUntil.get("google") || 0) <= Date.now() &&
    uncachedIndices.some((idx) => !results[idx]);

  if (canUseGoogleBatch) {
    const remaining = uncachedIndices.filter((idx) => !results[idx]);
    for (let offset = 0; offset < remaining.length; offset += MAX_BATCH_SIZE) {
      const chunkIdx = remaining.slice(offset, offset + MAX_BATCH_SIZE);
      if (chunkIdx.length === 1) break; // 1 câu lẻ thì để vòng dưới xử lý bình thường

      const maskedList = chunkIdx.map((origIdx) =>
        maskWithPlaceholders(normalized[origIdx], entries, { protectProperNouns })
      );
      const joinedInput = maskedList.map((m) => m.maskedText).join("\n");

      try {
        const joinedOut = await googleGtxRaw(joinedInput, from, to);
        const outLines = String(joinedOut || "").split(/\r?\n/);
        blockedUntil.delete("google");
        saveCooldown();

        if (outLines.length === chunkIdx.length) {
          for (let k = 0; k < chunkIdx.length; k++) {
            const origIdx = chunkIdx[k];
            const val = normalized[origIdx];
            const mInfo = maskedList[k];
            const rawLine = outLines[k].trim();
            if (!rawLine) continue;

            if (!mInfo.hasPlaceholders) {
              await cacheSet(cacheKey(val, from, to, "google", ""), rawLine);
              results[origIdx] = { text: val, translated: rawLine, engine: "google", cached: false };
            } else {
              const restored = unmaskPlaceholders(rawLine, mInfo.replacements);
              if (restored.ok && restored.text) {
                const sig = `${mInfo.maskedText}|${mInfo.signature}`;
                await cacheSet(cacheKey(val, from, to, "google", sig), restored.text);
                results[origIdx] = {
                  text: val,
                  translated: restored.text,
                  engine: "google",
                  cached: false,
                };
              }
            }
          }
        }
      } catch (e) {
        if (order.length > 1) {
          blockedUntil.set("google", Date.now() + COOLDOWN_MS);
          saveCooldown();
        }
        break;
      }
    }
  }

  // Fallback song song (tối đa 3 câu cùng lúc) cho các câu còn lại chưa dịch xong.
  const stillMissing = uncachedIndices.filter((idx) => !results[idx]);
  const CONCURRENCY = 3;
  for (let i = 0; i < stillMissing.length; i += CONCURRENCY) {
    const slice = stillMissing.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (idx) => {
        const val = normalized[idx];
        const single = await translate(val, {
          ...opts,
          engine: engine === "mymemory" ? "mymemory" : "auto",
        });
        results[idx] = {
          text: val,
          translated: single.text,
          engine: single.engine,
          cached: single.cached,
        };
      })
    );
  }

  return { items: results };
}

// Nút "Thử key" ở trang Options: gọi trực tiếp Gemini KHÔNG fallback để báo lỗi chính xác cho người dùng.
export async function testGeminiConnection({ apiKey, model } = {}) {
  const stored = await getGeminiSecret();
  const keyToUse = String(apiKey != null ? apiKey : stored.apiKey || "").trim();
  if (!keyToUse) {
    return { ok: false, error: "Bạn chưa nhập Gemini API key." };
  }
  const cleanModel = String(model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const started = Date.now();
  try {
    const out = await callGeminiBatchOnce({
      sentences: ["We are eating bunny chow while learning Docker."],
      apiKey: keyToUse,
      model: cleanModel,
      from: "en",
      to: "vi",
      entries: [
        { source: "bunny chow", target: "", mode: "keep", scope: "" },
        { source: "Docker", target: "", mode: "keep", scope: "" },
      ],
      context: { courseTitle: "Kiểm tra kết nối Gemini", lectureTitle: "Test API Key" },
    });
    return {
      ok: true,
      model: cleanModel,
      sample: out[0],
      latencyMs: Date.now() - started,
    };
  } catch (e) {
    return {
      ok: false,
      code: (e && e.code) || "ERROR",
      error: (e && e.message) || "Không gọi được Gemini API.",
    };
  }
}
