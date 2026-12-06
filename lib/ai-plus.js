// Các tính năng AI "Plus" theo yêu cầu người dùng (Phase 6 – chạy trong service worker):
// 1) 💡 Giải thích câu (explainSentence)
// 2) 🧠 Nghĩa của từ/cụm từ trong câu (wordInContext)
// 3) 📝 Tóm tắt bài giảng từ transcript, tự chia nhỏ nếu bài dài (summarizeLecture)
//
// Nguyên tắc:
// - Dùng chung Gemini API key lưu trong chrome.storage.local (qua getGeminiSecret, header x-goog-api-key, không log).
// - CHỈ gọi khi người dùng chủ động bấm nút (có gộp request trùng đang bay để tránh bấm đúp tốn quota).
// - Yêu cầu JSON cố định + parse an toàn (bỏ ```json, try/catch, chuẩn hoá kiểu dữ liệu).
// - Cache lâu dài trong chrome.storage.local (tối đa 400 mục) để mở lại cùng câu tốn 0 quota.
// - Báo lỗi tiếng Việt rõ ràng (chưa nhập key / sai key / sai model / hết quota 429 / mất mạng).

import {
  getGeminiSecret,
  runWithGeminiKeyPool,
  parseGeminiHttpError,
  listGeminiModels,
} from "./translate.js";
import {
  getOpenRouterSecret,
  runWithOpenRouterKeyPool,
  callOpenRouterChat,
  stripReasoningBlocks,
  DEFAULT_OPENROUTER_MODEL,
} from "./openrouter.js";
import {
  buildExplainSentencePrompt,
  buildWordInContextPrompt,
  buildSummarizeChunkPrompt,
  buildMergeSummariesPrompt,
} from "./prompts.js";

export const AI_CACHE_KEY = "miniEjoyAiPlusCacheV1";
const DEFAULT_MODEL = "gemini-2.5-flash";
const AI_TIMEOUT_MS = 25000;
const MAX_CACHE_ENTRIES = 400;
const CHUNK_CHAR_LIMIT = 12000;
const MAX_SUMMARY_CHUNKS = 5;

let cacheMap = null;
let cacheLoadPromise = null;
let flushTimer = 0;
const inflight = new Map(); // cacheKey -> Promise
const aiModelRedirects = new Map(); // deadModel -> replacementModel

function hash53(input, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  const str = String(input || "");
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

async function loadAiCache() {
  if (cacheMap) return cacheMap;
  if (!cacheLoadPromise) {
    cacheLoadPromise = (async () => {
      cacheMap = new Map();
      try {
        const got = await chrome.storage.local.get(AI_CACHE_KEY);
        const raw = got && got[AI_CACHE_KEY];
        if (raw && raw.entries && typeof raw.entries === "object") {
          for (const [k, v] of Object.entries(raw.entries)) {
            if (v && typeof v === "object" && v.data) {
              cacheMap.set(k, { data: v.data, t: Number(v.t) || 0 });
            }
          }
        }
      } catch (e) {
        /* bỏ qua */
      }
      return cacheMap;
    })();
  }
  return cacheLoadPromise;
}

function scheduleCacheFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = 0;
    if (!cacheMap) return;
    if (cacheMap.size > MAX_CACHE_ENTRIES) {
      const sorted = [...cacheMap.entries()].sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
      const drop = cacheMap.size - MAX_CACHE_ENTRIES;
      for (let i = 0; i < drop; i++) cacheMap.delete(sorted[i][0]);
    }
    try {
      await chrome.storage.local.set({
        [AI_CACHE_KEY]: {
          version: 1,
          updatedAt: Date.now(),
          entries: Object.fromEntries(cacheMap),
        },
      });
    } catch (e) {
      /* bỏ qua nếu hết dung lượng */
    }
  }, 600);
}

async function aiCacheGet(key) {
  const m = await loadAiCache();
  const hit = m.get(key);
  return hit ? hit.data : null;
}

async function aiCacheSet(key, data) {
  if (!key || !data) return;
  const m = await loadAiCache();
  m.set(key, { data, t: Date.now() });
  scheduleCacheFlush();
}

export async function aiCacheClear() {
  const m = await loadAiCache();
  m.clear();
  clearTimeout(flushTimer);
  flushTimer = 0;
  try {
    await chrome.storage.local.remove(AI_CACHE_KEY);
  } catch (e) {}
}

// Parse JSON object an toàn (bỏ rào ```json, cắt phần {...} ngoài cùng, không throw dữ liệu bẩn).
export function parseGeminiJsonObject(rawText) {
  let clean = stripReasoningBlocks(rawText);
  clean = clean.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    const direct = JSON.parse(clean);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
  } catch (e) {
    /* thử trích vùng {...} bên dưới */
  }

  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const sliced = JSON.parse(clean.slice(start, end + 1));
      if (sliced && typeof sliced === "object" && !Array.isArray(sliced)) return sliced;
    } catch (e) {
      /* rơi xuống báo lỗi chuẩn */
    }
  }

  const err = new Error("Phản hồi từ AI không đúng định dạng JSON. Hãy bấm thử lại.");
  err.code = "BAD_JSON";
  throw err;
}

function cleanModelName(model) {
  const m = String(model || "")
    .trim()
    .replace(/^models\//i, "");
  return /^[a-zA-Z0-9._:-]{2,80}$/.test(m) ? m : DEFAULT_MODEL;
}

async function callGeminiJsonPromptWithKey(prompt, modelName, apiKey, alreadyRetriedAlt = false) {
  const rawModel = cleanModelName(modelName);
  const model = (!alreadyRetriedAlt && aiModelRedirects.get(rawModel)) || rawModel;
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) +
    ":generateContent";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  let resp;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.25,
          responseMimeType: "application/json",
        },
      }),
      signal: controller.signal,
    });
  } catch (netErr) {
    const err = new Error(
      netErr && netErr.name === "AbortError"
        ? "Quá thời gian chờ phản hồi từ Gemini. Hãy kiểm tra mạng và thử lại."
        : "Không kết nối được tới máy chủ Gemini (kiểm tra kết nối mạng)."
    );
    err.code = "NETWORK";
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    const parsedErr = await parseGeminiHttpError(resp, model);
    if (parsedErr.code === "MODEL_NOT_FOUND" && !alreadyRetriedAlt) {
      const listed = await listGeminiModels(apiKey);
      if (listed.ok && listed.models.length) {
        const altModel = listed.models.find((m) => m !== model) || listed.models[0];
        if (altModel && altModel !== model) {
          aiModelRedirects.set(rawModel, altModel);
          return callGeminiJsonPromptWithKey(prompt, altModel, apiKey, true);
        }
      }
    }
    throw parsedErr;
  }

  const body = await resp.json();
  const rawText =
    body &&
    body.candidates &&
    body.candidates[0] &&
    body.candidates[0].content &&
    Array.isArray(body.candidates[0].content.parts)
      ? body.candidates[0].content.parts.map((p) => p.text || "").join("")
      : "";

  if (!rawText) {
    const err = new Error("Gemini trả phản hồi rỗng. Hãy thử lại.");
    err.code = "EMPTY";
    throw err;
  }

  return { parsed: parseGeminiJsonObject(rawText), model };
}

async function callGeminiJsonPrompt(prompt, modelName) {
  const [{ apiKeys: geminiKeys }, { apiKeys: orKeys }] = await Promise.all([
    getGeminiSecret(),
    getOpenRouterSecret(),
  ]);

  if (!geminiKeys.length && !orKeys.length) {
    const err = new Error(
      "Bạn chưa nhập API key AI. Hãy mở Cài đặt (⚙️) → dán key miễn phí từ Google AI Studio (Gemini) hoặc OpenRouter."
    );
    err.code = "NO_KEY";
    throw err;
  }

  let geminiErr = null;
  if (geminiKeys.length) {
    try {
      const { result } = await runWithGeminiKeyPool(
        (apiKey) => callGeminiJsonPromptWithKey(prompt, modelName, apiKey, false),
        { allowRetryCoolingKey: !orKeys.length }
      );
      return result;
    } catch (e) {
      geminiErr = e;
      if (!orKeys.length || (e && e.code === "NETWORK")) throw e;
    }
  }

  // Dự phòng tự động sang kho key OpenRouter nếu chưa có key Gemini hoặc kho Gemini đã hết hạn mức
  const orModel =
    modelName && String(modelName).includes("/")
      ? String(modelName).trim()
      : DEFAULT_OPENROUTER_MODEL;
  const { result: orOut } = await runWithOpenRouterKeyPool(
    async (apiKey) => {
      const chatRes = await callOpenRouterChat({
        systemPrompt:
          "You are a helpful bilingual language tutor. Reply ONLY with a single valid JSON object matching the requested schema. No markdown fences.",
        prompt,
        apiKey,
        model: orModel,
        temperature: 0.25,
      });
      return { parsed: parseGeminiJsonObject(chatRes.text), model: chatRes.model };
    },
    { allowRetryCoolingKey: true }
  );
  return orOut;
}

async function runDedupedWithCache(cacheKeyStr, forceRefresh, computeFn) {
  if (!forceRefresh) {
    const hit = await aiCacheGet(cacheKeyStr);
    if (hit) return { ok: true, cached: true, data: hit };
  }
  if (inflight.has(cacheKeyStr)) {
    return inflight.get(cacheKeyStr);
  }

  const job = (async () => {
    try {
      const data = await computeFn();
      await aiCacheSet(cacheKeyStr, data);
      return { ok: true, cached: false, data };
    } catch (e) {
      return {
        ok: false,
        code: (e && e.code) || "ERROR",
        error: (e && e.message) || "Không gọi được tính năng AI.",
      };
    } finally {
      inflight.delete(cacheKeyStr);
    }
  })();

  inflight.set(cacheKeyStr, job);
  return job;
}

// --- 1) 💡 Giải thích câu ---
export async function explainSentence({
  sentence,
  from = "en",
  to = "vi",
  surroundingBefore = [],
  surroundingAfter = [],
  courseTitle = "",
  lectureTitle = "",
  model = DEFAULT_MODEL,
  forceRefresh = false,
} = {}) {
  const cleanSent = String(sentence || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanSent) {
    return { ok: false, code: "EMPTY_INPUT", error: "Chưa có câu phụ đề gốc để giải thích." };
  }

  const modelClean = cleanModelName(model);
  const key = `explain|${from}->${to}|${modelClean}|${cleanSent.length}|${hash53(cleanSent.toLowerCase())}`;

  return runDedupedWithCache(key, forceRefresh, async () => {
    const prompt = buildExplainSentencePrompt({
      sentence: cleanSent,
      from,
      to,
      surroundingBefore,
      surroundingAfter,
      courseTitle,
      lectureTitle,
    });
    const { parsed, model: usedModel } = await callGeminiJsonPrompt(prompt, modelClean);

    return {
      sentence: cleanSent,
      model: usedModel,
      translation: String(parsed.translation || "").trim(),
      grammar: Array.isArray(parsed.grammar)
        ? parsed.grammar
            .filter((g) => g && (g.pattern || g.explanation))
            .slice(0, 5)
            .map((g) => ({
              pattern: String(g.pattern || "").trim(),
              explanation: String(g.explanation || "").trim(),
            }))
        : [],
      idioms: Array.isArray(parsed.idioms)
        ? parsed.idioms
            .filter((x) => x && (x.phrase || x.meaning))
            .slice(0, 6)
            .map((x) => ({
              phrase: String(x.phrase || "").trim(),
              meaning: String(x.meaning || "").trim(),
            }))
        : [],
      examples: Array.isArray(parsed.examples)
        ? parsed.examples
            .filter((ex) => ex && ex.en)
            .slice(0, 3)
            .map((ex) => ({
              en: String(ex.en || "").trim(),
              vi: String(ex.vi || "").trim(),
            }))
        : [],
    };
  });
}

// --- 2) 🧠 Nghĩa của từ/cụm từ trong câu ---
export async function explainWordInContext({
  word,
  sentence,
  from = "en",
  to = "vi",
  surroundingBefore = [],
  surroundingAfter = [],
  courseTitle = "",
  lectureTitle = "",
  model = DEFAULT_MODEL,
  forceRefresh = false,
} = {}) {
  const cleanWord = String(word || "")
    .replace(/\s+/g, " ")
    .trim();
  const cleanSent = String(sentence || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanWord || !cleanSent) {
    return {
      ok: false,
      code: "EMPTY_INPUT",
      error: "Cần có cả từ/cụm từ và câu ngữ cảnh để phân tích.",
    };
  }

  const modelClean = cleanModelName(model);
  const key = `wctx|${from}->${to}|${modelClean}|${hash53(
    cleanWord.toLowerCase() + "|" + cleanSent.toLowerCase()
  )}`;

  return runDedupedWithCache(key, forceRefresh, async () => {
    const prompt = buildWordInContextPrompt({
      word: cleanWord,
      sentence: cleanSent,
      from,
      to,
      surroundingBefore,
      surroundingAfter,
      courseTitle,
      lectureTitle,
    });
    const { parsed, model: usedModel } = await callGeminiJsonPrompt(prompt, modelClean);

    return {
      word: cleanWord,
      sentence: cleanSent,
      model: usedModel,
      meaning_in_context: String(parsed.meaning_in_context || "").trim(),
      pos_in_context: String(parsed.pos_in_context || "").trim(),
      nuance: String(parsed.nuance || "").trim(),
      sentence_vi: String(parsed.sentence_vi || "").trim(),
      examples: Array.isArray(parsed.examples)
        ? parsed.examples
            .filter((ex) => ex && ex.en)
            .slice(0, 2)
            .map((ex) => ({
              en: String(ex.en || "").trim(),
              vi: String(ex.vi || "").trim(),
            }))
        : [],
    };
  });
}

// Chia transcript dài thành các đoạn vừa phải theo ranh giới câu (~12.000 ký tự/đoạn).
export function splitTranscriptIntoChunks(sentences, maxChars = CHUNK_CHAR_LIMIT) {
  const cleanList = (Array.isArray(sentences) ? sentences : [])
    .map((s) => String(s || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (!cleanList.length) return [];

  const chunks = [];
  let current = [];
  let curLen = 0;

  for (const line of cleanList) {
    if (current.length && curLen + line.length + 1 > maxChars) {
      chunks.push(current.join("\n"));
      current = [line];
      curLen = line.length;
      if (chunks.length >= MAX_SUMMARY_CHUNKS) break;
    } else {
      current.push(line);
      curLen += line.length + 1;
    }
  }
  if (current.length && chunks.length < MAX_SUMMARY_CHUNKS) {
    chunks.push(current.join("\n"));
  }
  return chunks;
}

function sanitizeSummaryObject(parsed, usedModel, sentenceCount, chunkCount) {
  return {
    model: usedModel,
    sentenceCount,
    chunkCount,
    overview: String(parsed.overview || "").trim(),
    key_points: Array.isArray(parsed.key_points)
      ? parsed.key_points.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8)
      : [],
    key_terms: Array.isArray(parsed.key_terms)
      ? parsed.key_terms
          .filter((t) => t && (t.term || t.meaning))
          .slice(0, 10)
          .map((t) => ({
            term: String(t.term || "").trim(),
            meaning: String(t.meaning || "").trim(),
          }))
      : [],
    takeaway: String(parsed.takeaway || "").trim(),
  };
}

// --- 3) 📝 Tóm tắt bài giảng (tự chia nhỏ nếu transcript dài) ---
export async function summarizeLecture({
  sentences = [],
  courseTitle = "",
  lectureTitle = "",
  model = DEFAULT_MODEL,
  forceRefresh = false,
} = {}) {
  const cleanSentences = (Array.isArray(sentences) ? sentences : [])
    .map((s) => String(s || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (cleanSentences.length < 2) {
    return {
      ok: false,
      code: "TOO_SHORT",
      error:
        "Chưa có đủ nội dung phụ đề của bài giảng để tóm tắt (cần tối thiểu 2 câu đã nạp).",
    };
  }

  const modelClean = cleanModelName(model);
  const fullJoined = cleanSentences.join("\n");
  const key = `sum|${modelClean}|${cleanSentences.length}|${hash53(fullJoined)}`;

  return runDedupedWithCache(key, forceRefresh, async () => {
    const chunks = splitTranscriptIntoChunks(cleanSentences, CHUNK_CHAR_LIMIT);
    if (chunks.length === 1) {
      const prompt = buildSummarizeChunkPrompt({
        transcriptText: chunks[0],
        partIndex: 1,
        totalParts: 1,
        courseTitle,
        lectureTitle,
      });
      const { parsed, model: usedModel } = await callGeminiJsonPrompt(prompt, modelClean);
      return sanitizeSummaryObject(parsed, usedModel, cleanSentences.length, 1);
    }

    // Bài giảng dài nhiều phần -> tóm tắt từng phần rồi hợp nhất.
    const partials = [];
    for (let i = 0; i < chunks.length; i++) {
      const pPrompt = buildSummarizeChunkPrompt({
        transcriptText: chunks[i],
        partIndex: i + 1,
        totalParts: chunks.length,
        courseTitle,
        lectureTitle,
      });
      const { parsed } = await callGeminiJsonPrompt(pPrompt, modelClean);
      partials.push({
        part: i + 1,
        overview: parsed.overview || "",
        key_points: parsed.key_points || [],
        key_terms: parsed.key_terms || [],
      });
    }

    const mergePrompt = buildMergeSummariesPrompt({
      partialSummaries: partials,
      courseTitle,
      lectureTitle,
    });
    const { parsed: merged, model: usedModel } = await callGeminiJsonPrompt(
      mergePrompt,
      modelClean
    );
    return sanitizeSummaryObject(merged, usedModel, cleanSentences.length, chunks.length);
  });
}
