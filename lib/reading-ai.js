// Bộ dịch đoạn văn bôi đen & dịch cả bài đọc (Reading / Article Translator) chuẩn ngữ cảnh:
// - Ưu tiên AI theo ngữ cảnh (Gemini <-> OpenRouter :free xoay vòng tự động theo kho key của người dùng).
// - Đưa tiêu đề bài đọc, tên khoá học (Coursera/Udemy), tiêu đề mục, đoạn văn liền kề và Glossary vào prompt
//   để bản dịch thoát ý tự nhiên, chuẩn thuật ngữ chuyên ngành chứ không dịch word-by-word khô cứng.
// - Nếu người dùng chưa gắn bất kỳ key AI nào (hoặc tất cả key đều hết quota), tự động rơi về bản dịch
//   có bảo vệ thuật ngữ Glossary của Google Translate để tính năng luôn hoạt động 100%.

import {
  getGeminiSecret,
  runWithGeminiKeyPool,
  parseGeminiHttpError,
  listGeminiModels,
  parseGeminiArrayResponse,
  translateBatch,
} from "./translate.js";
import {
  getOpenRouterSecret,
  runWithOpenRouterKeyPool,
  callOpenRouterChat,
  DEFAULT_OPENROUTER_MODEL,
} from "./openrouter.js";
import { parseGeminiJsonObject } from "./ai-plus.js";
import { getGlossary, activeEntriesForScope, formatGlossaryForPrompt } from "./glossary.js";
import { buildPassageTranslatePrompt, buildArticleBatchPrompt } from "./prompts.js";

export const READING_CACHE_KEY = "miniEjoyReadingCacheV1";
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const READING_TIMEOUT_MS = 28000;
const MAX_READING_CACHE = 250;
const MAX_PARAS_PER_AI_CALL = 6;

let cacheMap = null;
let flushTimer = 0;
const geminiReadingRedirects = new Map();

function hash53(input, seed = 31) {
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

async function loadReadingCache() {
  if (cacheMap) return cacheMap;
  cacheMap = new Map();
  try {
    const got = await chrome.storage.local.get(READING_CACHE_KEY);
    const raw = got && got[READING_CACHE_KEY];
    if (raw && raw.entries && typeof raw.entries === "object") {
      for (const [k, v] of Object.entries(raw.entries)) {
        if (v && typeof v === "object" && v.data) {
          cacheMap.set(k, { data: v.data, t: Number(v.t) || 0 });
        }
      }
    }
  } catch (e) {}
  return cacheMap;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = 0;
    if (!cacheMap) return;
    if (cacheMap.size > MAX_READING_CACHE) {
      const sorted = [...cacheMap.entries()].sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
      const drop = cacheMap.size - MAX_READING_CACHE;
      for (let i = 0; i < drop; i++) cacheMap.delete(sorted[i][0]);
    }
    try {
      await chrome.storage.local.set({
        [READING_CACHE_KEY]: {
          version: 1,
          updatedAt: Date.now(),
          entries: Object.fromEntries(cacheMap),
        },
      });
    } catch (e) {}
  }, 500);
}

async function readingCacheGet(key) {
  const m = await loadReadingCache();
  const hit = m.get(key);
  return hit ? hit.data : null;
}

async function readingCacheSet(key, data) {
  if (!key || !data) return;
  const m = await loadReadingCache();
  m.set(key, { data, t: Date.now() });
  scheduleFlush();
}

export async function readingCacheClear() {
  const m = await loadReadingCache();
  m.clear();
  clearTimeout(flushTimer);
  flushTimer = 0;
  try {
    await chrome.storage.local.remove(READING_CACHE_KEY);
  } catch (e) {}
}

export function splitIntoParagraphs(rawText) {
  const text = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  const rawParts = text
    .split(/\n{2,}|\n(?=\s*(?:[-*•]|\d+[.)])\s)/)
    .map((p) => p.replace(/[ \t]+/g, " ").replace(/\n+/g, " ").trim())
    .filter(Boolean);
  if (!rawParts.length) return [text.replace(/\s+/g, " ").trim()];

  // Nếu có 1 đoạn quá dài (> 1400 ký tự), tách mềm theo ranh giới câu để AI dịch kỹ không bỏ sót ý
  const out = [];
  for (const p of rawParts) {
    if (p.length <= 1400) {
      out.push(p);
      continue;
    }
    const sentences = p.match(/[^.!?。！？]+[.!?。！？]+|\S[^.!?。！？]*$/g) || [p];
    let buf = "";
    for (const s of sentences) {
      const piece = s.trim();
      if (!piece) continue;
      if (buf && buf.length + piece.length > 1100) {
        out.push(buf);
        buf = piece;
      } else {
        buf = buf ? `${buf} ${piece}` : piece;
      }
    }
    if (buf) out.push(buf);
  }
  return out;
}

async function callGeminiRawJson({ prompt, apiKey, modelName, alreadyRetriedAlt = false, allowPlainRetry = true }) {
  const rawModel = String(modelName || DEFAULT_GEMINI_MODEL)
    .trim()
    .replace(/^models\//i, "") || DEFAULT_GEMINI_MODEL;
  const effectiveModel = (!alreadyRetriedAlt && geminiReadingRedirects.get(rawModel)) || rawModel;
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(effectiveModel) +
    ":generateContent";

  const generationConfig = {
    temperature: 0.25,
    responseMimeType: "application/json",
  };
  if (allowPlainRetry) {
    if (/^gemini-2\.5-flash/i.test(effectiveModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (/^gemini-(?:4|3\.[5-9])/i.test(effectiveModel) && !/lite/i.test(effectiveModel)) {
      generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READING_TIMEOUT_MS);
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
        generationConfig,
      }),
      signal: controller.signal,
    });
  } catch (netErr) {
    const err = new Error(
      netErr && netErr.name === "AbortError"
        ? "Quá thời gian chờ phản hồi từ Gemini."
        : "Không kết nối được tới Gemini (kiểm tra mạng)."
    );
    err.code = "NETWORK";
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    const parsedErr = await parseGeminiHttpError(resp, effectiveModel);
    if (
      allowPlainRetry &&
      generationConfig.thinkingConfig &&
      (parsedErr.code === "CONFIG_MISMATCH" || resp.status === 400)
    ) {
      return callGeminiRawJson({
        prompt,
        apiKey,
        modelName: effectiveModel,
        alreadyRetriedAlt,
        allowPlainRetry: false,
      });
    }
    if (parsedErr.code === "MODEL_NOT_FOUND" && !alreadyRetriedAlt) {
      const listed = await listGeminiModels(apiKey);
      if (listed.ok && listed.models.length) {
        const alt = listed.models.find((m) => m !== effectiveModel) || listed.models[0];
        if (alt && alt !== effectiveModel) {
          geminiReadingRedirects.set(rawModel, alt);
          return callGeminiRawJson({
            prompt,
            apiKey,
            modelName: alt,
            alreadyRetriedAlt: true,
            allowPlainRetry: true,
          });
        }
      }
    }
    throw parsedErr;
  }

  const body = await resp.json();
  const textOut =
    body &&
    body.candidates &&
    body.candidates[0] &&
    body.candidates[0].content &&
    Array.isArray(body.candidates[0].content.parts)
      ? body.candidates[0].content.parts.map((p) => p.text || "").join("")
      : "";
  if (!textOut) {
    const err = new Error("Gemini trả phản hồi rỗng.");
    err.code = "EMPTY";
    throw err;
  }
  return { rawText: textOut, model: effectiveModel };
}

function buildAiProviderOrder(requestedEngine, hasGemini, hasOpenRouter) {
  if (requestedEngine === "google" || requestedEngine === "mymemory") return [];
  if (requestedEngine === "openrouter") {
    const list = [];
    if (hasOpenRouter) list.push("openrouter");
    if (hasGemini) list.push("gemini");
    return list;
  }
  const list = [];
  if (hasGemini) list.push("gemini");
  if (hasOpenRouter) list.push("openrouter");
  return list;
}

async function runMultiProviderAi({
  prompt,
  systemPrompt,
  engine = "auto",
  geminiModel = DEFAULT_GEMINI_MODEL,
  openrouterModel = DEFAULT_OPENROUTER_MODEL,
  parseFn,
}) {
  const [{ apiKeys: geminiKeys }, { apiKeys: orKeys }] = await Promise.all([
    getGeminiSecret(),
    getOpenRouterSecret(),
  ]);
  const providers = buildAiProviderOrder(engine, geminiKeys.length > 0, orKeys.length > 0);
  if (!providers.length) return null;

  let lastErr = null;
  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    const isLast = i === providers.length - 1;
    try {
      if (provider === "gemini") {
        const { result } = await runWithGeminiKeyPool(
          async (apiKey) => {
            const out = await callGeminiRawJson({ prompt, apiKey, modelName: geminiModel });
            return { data: parseFn(out.rawText), model: out.model, provider: "gemini" };
          },
          { allowRetryCoolingKey: isLast }
        );
        return result;
      } else {
        const { result } = await runWithOpenRouterKeyPool(
          async (apiKey) => {
            const out = await callOpenRouterChat({
              systemPrompt,
              prompt,
              apiKey,
              model: openrouterModel || DEFAULT_OPENROUTER_MODEL,
              temperature: 0.25,
              timeoutMs: READING_TIMEOUT_MS,
            });
            return { data: parseFn(out.text), model: out.model, provider: "openrouter" };
          },
          { allowRetryCoolingKey: isLast }
        );
        return result;
      }
    } catch (err) {
      lastErr = err;
      if (err && err.code === "NETWORK") break;
    }
  }
  return { failedError: lastErr };
}

// 1) Dịch đoạn bôi đen (có ngữ cảnh bài viết, trích thuật ngữ hay & tóm tắt ý chính)
export async function translateSelectionPassage({
  text,
  from = "auto",
  to = "vi",
  style = "natural",
  engine = "auto",
  geminiModel = DEFAULT_GEMINI_MODEL,
  openrouterModel = DEFAULT_OPENROUTER_MODEL,
  context = {},
  forceRefresh = false,
} = {}) {
  const paragraphs = splitIntoParagraphs(text);
  if (!paragraphs.length) {
    return { ok: false, error: "Chưa có đoạn văn bản nào được chọn." };
  }

  const cleanStyle = ["natural", "academic", "concise"].includes(style) ? style : "natural";
  const cKey = `sel|${from}|${to}|${cleanStyle}|${engine}|${hash53(
    paragraphs.join("\n") + "|" + (context.pageTitle || "") + "|" + (context.courseTitle || "")
  )}`;

  if (!forceRefresh) {
    const cached = await readingCacheGet(cKey);
    if (cached) return { ok: true, cached: true, ...cached };
  }

  const allGlossary = await getGlossary();
  const entries = activeEntriesForScope(allGlossary, context.courseScope || "", from, to);

  const translatedParas = [];
  const collectedTerms = [];
  const seenTerm = new Set();
  let mainSummary = "";
  let usedProvider = "";
  let usedModel = "";
  let fallbackNotice = "";

  for (let offset = 0; offset < paragraphs.length; offset += MAX_PARAS_PER_AI_CALL) {
    const slice = paragraphs.slice(offset, offset + MAX_PARAS_PER_AI_CALL);
    const { keepList, mapList } = formatGlossaryForPrompt(entries, slice);
    const prevSliceContext =
      offset > 0 ? paragraphs[offset - 1] : context.surroundingBefore || "";
    const nextSliceContext =
      offset + MAX_PARAS_PER_AI_CALL < paragraphs.length
        ? paragraphs[offset + MAX_PARAS_PER_AI_CALL]
        : context.surroundingAfter || "";

    const prompt = buildPassageTranslatePrompt({
      paragraphs: slice,
      from,
      to,
      style: cleanStyle,
      pageTitle: context.pageTitle || "",
      courseTitle: context.courseTitle || "",
      sectionHeading: context.sectionHeading || "",
      surroundingBefore: prevSliceContext,
      surroundingAfter: nextSliceContext,
      glossaryKeep: keepList,
      glossaryMap: mapList,
    });

    const aiOut = await runMultiProviderAi({
      prompt,
      systemPrompt:
        "You are an expert bilingual article translator. Return ONLY a valid JSON object with fields: paragraphs (string[]), summary (string), key_terms ({term, meaning}[]). No markdown fences.",
      engine,
      geminiModel,
      openrouterModel,
      parseFn: (raw) => {
        const obj = parseGeminiJsonObject(raw);
        if (!Array.isArray(obj.paragraphs) || obj.paragraphs.length !== slice.length) {
          throw new Error("Số đoạn JSON không khớp");
        }
        return obj;
      },
    });

    if (aiOut && aiOut.data) {
      usedProvider = aiOut.provider;
      usedModel = aiOut.model;
      for (const p of aiOut.data.paragraphs) {
        translatedParas.push(String(p || "").trim());
      }
      if (!mainSummary && aiOut.data.summary) {
        mainSummary = String(aiOut.data.summary).trim();
      }
      if (Array.isArray(aiOut.data.key_terms)) {
        for (const kt of aiOut.data.key_terms) {
          const term = String((kt && kt.term) || "").trim();
          const meaning = String((kt && kt.meaning) || "").trim();
          if (term && meaning && !seenTerm.has(term.toLowerCase()) && collectedTerms.length < 6) {
            seenTerm.add(term.toLowerCase());
            collectedTerms.push({ term, meaning });
          }
        }
      }
    } else {
      // Rơi về Google Translate có bảo vệ Glossary nếu chưa nhập key AI hoặc tất cả key đang hết quota
      const basic = await translateBatch(slice, {
        from: from === "auto" ? "auto" : from,
        to,
        engine: engine === "mymemory" ? "mymemory" : "google",
        context,
      });
      usedProvider = (basic.items[0] && basic.items[0].engine) || "google";
      usedModel = "";
      if (aiOut && aiOut.failedError) {
        fallbackNotice =
          "Tất cả key AI đang bận/hết quota — đang hiển thị bản dịch dự phòng Google. ";
      } else if (engine === "auto") {
        fallbackNotice =
          "Mẹo: Gắn key miễn phí Gemini hoặc OpenRouter trong Cài đặt (⚙️) để dịch thoát ý chuẩn ngữ cảnh chuyên ngành hơn!";
      }
      for (const it of basic.items) {
        translatedParas.push(String((it && it.translated) || "").trim());
      }
    }
  }

  const payload = {
    sourceParagraphs: paragraphs,
    paragraphs: translatedParas,
    translatedText: translatedParas.join("\n\n"),
    summary: mainSummary,
    keyTerms: collectedTerms,
    provider: usedProvider,
    model: usedModel,
    style: cleanStyle,
    fallbackNotice,
  };

  if (usedProvider === "gemini" || usedProvider === "openrouter") {
    await readingCacheSet(cKey, payload);
  }
  return { ok: true, cached: false, ...payload };
}

// 2) Dịch theo lô từng phần của cả bài viết (Immersive Bilingual Article Mode)
export async function translateArticleBatch({
  blocks,
  from = "auto",
  to = "vi",
  style = "natural",
  engine = "auto",
  geminiModel = DEFAULT_GEMINI_MODEL,
  openrouterModel = DEFAULT_OPENROUTER_MODEL,
  context = {},
} = {}) {
  const cleanBlocks = (Array.isArray(blocks) ? blocks : []).map((b) =>
    String(b == null ? "" : b).replace(/\s+/g, " ").trim()
  );
  if (!cleanBlocks.some(Boolean)) {
    return { ok: true, translations: cleanBlocks.map(() => ""), provider: null, model: "" };
  }

  const cleanStyle = ["natural", "academic", "concise"].includes(style) ? style : "natural";
  const cKey = `art|${from}|${to}|${cleanStyle}|${engine}|${hash53(
    cleanBlocks.join("\n") + "|" + (context.pageTitle || "")
  )}`;

  const cached = await readingCacheGet(cKey);
  if (cached && Array.isArray(cached.translations) && cached.translations.length === cleanBlocks.length) {
    return { ok: true, cached: true, ...cached };
  }

  const allGlossary = await getGlossary();
  const entries = activeEntriesForScope(allGlossary, context.courseScope || "", from, to);
  const { keepList, mapList } = formatGlossaryForPrompt(entries, cleanBlocks);

  const prompt = buildArticleBatchPrompt({
    blocks: cleanBlocks,
    from,
    to,
    style: cleanStyle,
    pageTitle: context.pageTitle || "",
    courseTitle: context.courseTitle || "",
    sectionHeading: context.sectionHeading || "",
    previousBlocks: context.previousBlocks || [],
    glossaryKeep: keepList,
    glossaryMap: mapList,
  });

  const aiOut = await runMultiProviderAi({
    prompt,
    systemPrompt:
      "You are an expert bilingual article translator. Return ONLY a valid JSON array of translated strings with the exact same length as the input array. No markdown fences.",
    engine,
    geminiModel,
    openrouterModel,
    parseFn: (raw) => parseGeminiArrayResponse(raw, cleanBlocks.length),
  });

  if (aiOut && aiOut.data) {
    const outPayload = {
      translations: aiOut.data,
      provider: aiOut.provider,
      model: aiOut.model,
    };
    await readingCacheSet(cKey, outPayload);
    return { ok: true, cached: false, ...outPayload };
  }

  // Fallback tự động sang Google Translate gộp lô có bảo vệ Glossary
  const basic = await translateBatch(cleanBlocks, {
    from: from === "auto" ? "auto" : from,
    to,
    engine: engine === "mymemory" ? "mymemory" : "google",
    context,
  });
  return {
    ok: true,
    cached: false,
    translations: basic.items.map((x) => (x && x.translated) || ""),
    provider: (basic.items[0] && basic.items[0].engine) || "google",
    model: "",
  };
}
