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
import {
  getOpenRouterSecret,
  hasReadyOpenRouterKey,
  runWithOpenRouterKeyPool,
  callOpenRouterChat,
  stripReasoningBlocks,
  DEFAULT_OPENROUTER_MODEL,
} from "./openrouter.js";

const REQUEST_TIMEOUT_MS = 10000;
const GEMINI_TIMEOUT_MS = 14000;
const PREFETCH_AI_TIMEOUT_MS = 9000;
const LIVE_SUBTITLE_BUDGET_MS = 1650;
const COOLDOWN_MS = 5 * 60 * 1000;
const RPM_COOLDOWN_MS = 65 * 1000;
const BAD_KEY_COOLDOWN_MS = 30 * 60 * 1000;
const TRANSIENT_KEY_COOLDOWN_MS = 60 * 1000;
const COOLDOWN_KEY = "miniEjoyEngineCooldownV1";
export const GEMINI_SECRET_KEY = "miniEjoyGeminiSecretV1";
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const MAX_BATCH_SIZE = 12;
const MAX_GEMINI_KEYS = 20;

const blockedUntil = new Map(); // tên engine -> timestamp
const keyBlockedUntil = new Map(); // keySlotId -> timestamp
const keyBlockReason = new Map(); // keySlotId -> mã lỗi ("QUOTA" | "BAD_KEY" | ...)
let cooldownLoaded = false;

async function loadCooldown() {
  if (cooldownLoaded) return;
  cooldownLoaded = true;
  try {
    const got = await chrome.storage.session.get(COOLDOWN_KEY);
    const raw = (got && got[COOLDOWN_KEY]) || {};
    const now = Date.now();
    if (raw.engines && typeof raw.engines === "object") {
      for (const [name, until] of Object.entries(raw.engines)) {
        if (Number(until) > now) blockedUntil.set(name, Number(until));
      }
      if (raw.keys && typeof raw.keys === "object") {
        for (const [kid, info] of Object.entries(raw.keys)) {
          const until = Number(info && typeof info === "object" ? info.until : info);
          if (until > now) {
            keyBlockedUntil.set(kid, until);
            if (info && info.reason) keyBlockReason.set(kid, String(info.reason));
          }
        }
      }
    } else {
      for (const [name, until] of Object.entries(raw)) {
        if (Number(until) > now) blockedUntil.set(name, Number(until));
      }
    }
  } catch (e) {
    /* storage.session không có -> chỉ nhớ trong bộ nhớ */
  }
}

function saveCooldown() {
  const now = Date.now();
  for (const [name, until] of blockedUntil) if (until <= now) blockedUntil.delete(name);
  for (const [kid, until] of keyBlockedUntil) {
    if (until <= now) {
      keyBlockedUntil.delete(kid);
      keyBlockReason.delete(kid);
    }
  }
  try {
    const keysPayload = {};
    for (const [kid, until] of keyBlockedUntil) {
      keysPayload[kid] = { until, reason: keyBlockReason.get(kid) || "" };
    }
    const payload = {
      engines: Object.fromEntries(blockedUntil),
      keys: keysPayload,
    };
    Promise.resolve(chrome.storage.session.set({ [COOLDOWN_KEY]: payload })).catch(() => {});
  } catch (e) {
    /* bỏ qua */
  }
}

export function sanitizeGeminiKey(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  // Bỏ tiền tố biến môi trường / Bearer hoặc dấu nháy bao ngoài nếu người dùng copy cả dòng lệnh
  s = s
    .replace(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*/i, "")
    .replace(/^Bearer\s+/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, "");
  return s;
}

// Tách danh sách nhiều Gemini API key (mỗi dòng 1 key, hoặc ngăn cách bởi dấu phẩy, chấm phẩy, khoảng trắng).
export function parseGeminiKeyList(rawInput) {
  const items = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || "").split(/[\r\n,;]+/);
  const out = [];
  const seen = new Set();
  for (const rawItem of items) {
    let chunk = String(rawItem || "").trim();
    if (!chunk) continue;
    chunk = chunk
      .replace(/\s+#.*$/, "")
      .replace(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*/i, "")
      .replace(/^Bearer\s+/i, "")
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim();
    if (!chunk) continue;
    const tokens = chunk
      .split(/\s+/)
      .map((t) => sanitizeGeminiKey(t))
      .filter(Boolean);
    for (const tok of tokens) {
      if (!seen.has(tok)) {
        seen.add(tok);
        out.push(tok);
        if (out.length >= MAX_GEMINI_KEYS) return out;
      }
    }
  }
  return out;
}

function keySlotId(cleanKey) {
  return "gk_" + hash53(String(cleanKey || ""), 7);
}

function hasReadyGeminiKey(apiKeys, now = Date.now()) {
  if (!Array.isArray(apiKeys) || !apiKeys.length) return false;
  return apiKeys.some((k) => (keyBlockedUntil.get(keySlotId(k)) || 0) <= now);
}

function markKeySuccess(cleanKey) {
  const kid = keySlotId(cleanKey);
  const changed = keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  blockedUntil.delete("gemini");
  if (changed) saveCooldown();
}

function markKeyFailure(cleanKey, err) {
  const kid = keySlotId(cleanKey);
  const code = (err && err.code) || "ERROR";
  let duration = TRANSIENT_KEY_COOLDOWN_MS;
  if (code === "BAD_KEY") {
    duration = BAD_KEY_COOLDOWN_MS;
  } else if (code === "QUOTA") {
    const msg = String((err && (err.apiMessage || err.message)) || "");
    duration = /per\s*day|daily|per_day/i.test(msg) ? COOLDOWN_MS : RPM_COOLDOWN_MS;
  }
  keyBlockedUntil.set(kid, Date.now() + duration);
  keyBlockReason.set(kid, code);
  saveCooldown();
}

function buildKeyStatusSnapshot(cleanList) {
  const list = Array.isArray(cleanList) ? cleanList : [];
  const now = Date.now();
  return {
    hasKey: list.length > 0,
    count: list.length,
    maskedHint: list.length ? maskKeyHint(list[0]) : "",
    keys: list.map((k, idx) => {
      const kid = keySlotId(k);
      const until = keyBlockedUntil.get(kid) || 0;
      const coolingSec = until > now ? Math.ceil((until - now) / 1000) : 0;
      const reason = coolingSec > 0 ? keyBlockReason.get(kid) || "COOLDOWN" : "";
      return {
        index: idx,
        maskedHint: maskKeyHint(k),
        status: coolingSec > 0 ? (reason === "BAD_KEY" ? "error" : "cooldown") : "ready",
        coolingSec,
        reason,
      };
    }),
  };
}

export async function getGeminiSecret() {
  try {
    const got = await chrome.storage.local.get(GEMINI_SECRET_KEY);
    const raw = got && got[GEMINI_SECRET_KEY];
    let list = [];
    if (raw && Array.isArray(raw.apiKeys)) {
      list = parseGeminiKeyList(raw.apiKeys);
    } else if (raw && typeof raw.apiKey === "string") {
      list = parseGeminiKeyList([raw.apiKey]);
    }
    return {
      apiKey: list[0] || "",
      apiKeys: list,
    };
  } catch (e) {
    return { apiKey: "", apiKeys: [] };
  }
}

async function persistGeminiKeyList(cleanList) {
  if (!cleanList.length) {
    await chrome.storage.local.remove(GEMINI_SECRET_KEY);
    blockedUntil.delete("gemini");
    keyBlockedUntil.clear();
    keyBlockReason.clear();
    deprecatedModelRedirects.clear();
    saveCooldown();
    return buildKeyStatusSnapshot([]);
  }
  await chrome.storage.local.set({
    [GEMINI_SECRET_KEY]: {
      apiKey: cleanList[0],
      apiKeys: cleanList,
    },
  });
  blockedUntil.delete("gemini");
  deprecatedModelRedirects.clear();
  saveCooldown();
  return buildKeyStatusSnapshot(cleanList);
}

export async function setGeminiSecret(apiKeyOrList) {
  const cleanList = parseGeminiKeyList(apiKeyOrList);
  keyBlockedUntil.clear();
  keyBlockReason.clear();
  return persistGeminiKeyList(cleanList);
}

export async function addGeminiKeys(rawInput) {
  await loadCooldown();
  const { apiKeys: current } = await getGeminiSecret();
  const incoming = parseGeminiKeyList(rawInput);
  if (!incoming.length) {
    return { ...buildKeyStatusSnapshot(current), addedCount: 0 };
  }
  for (const k of incoming) {
    const kid = keySlotId(k);
    keyBlockedUntil.delete(kid);
    keyBlockReason.delete(kid);
  }
  const merged = parseGeminiKeyList([...current, ...incoming]);
  const snap = await persistGeminiKeyList(merged);
  return { ...snap, addedCount: Math.max(0, merged.length - current.length) };
}

export async function removeGeminiKeyAt(index) {
  await loadCooldown();
  const { apiKeys: current } = await getGeminiSecret();
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
    return buildKeyStatusSnapshot(current);
  }
  const removed = current[idx];
  const kid = keySlotId(removed);
  keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  const next = current.filter((_, i) => i !== idx);
  return persistGeminiKeyList(next);
}

export async function promoteGeminiKeyAt(index) {
  await loadCooldown();
  const { apiKeys: current } = await getGeminiSecret();
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx <= 0 || idx >= current.length) {
    return buildKeyStatusSnapshot(current);
  }
  const picked = current[idx];
  const kid = keySlotId(picked);
  keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  const next = [picked, ...current.filter((_, i) => i !== idx)];
  return persistGeminiKeyList(next);
}

export async function getGeminiKeyStatus() {
  await loadCooldown();
  const { apiKeys } = await getGeminiSecret();
  return buildKeyStatusSnapshot(apiKeys);
}

// Chạy tác vụ Gemini với cơ chế tự động xoay vòng qua danh sách nhiều API key dự phòng.
export async function runWithGeminiKeyPool(
  workerFn,
  { explicitKey = null, allowRetryCoolingKey = false, noKeyMessage = "" } = {}
) {
  await loadCooldown();
  if (explicitKey != null && sanitizeGeminiKey(explicitKey)) {
    const single = sanitizeGeminiKey(explicitKey);
    const out = await workerFn(single, 0, 1);
    return { result: out, key: single, keyIndex: 0, totalKeys: 1 };
  }

  const { apiKeys } = await getGeminiSecret();
  if (!apiKeys.length) {
    const err = new Error(noKeyMessage || "Bạn chưa nhập Gemini API key.");
    err.code = "NO_KEY";
    throw err;
  }

  const now = Date.now();
  const ready = [];
  const cooling = [];
  for (let i = 0; i < apiKeys.length; i++) {
    const k = apiKeys[i];
    const until = keyBlockedUntil.get(keySlotId(k)) || 0;
    if (until <= now) ready.push({ key: k, index: i });
    else cooling.push({ key: k, index: i, until });
  }

  let attemptQueue = ready;
  if (!attemptQueue.length) {
    if (allowRetryCoolingKey && cooling.length) {
      cooling.sort((a, b) => a.until - b.until);
      attemptQueue = [cooling[0]];
    } else {
      const err = new Error("Tất cả Gemini API key đều đang tạm nghỉ hết hạn mức.");
      err.code = "QUOTA";
      throw err;
    }
  }

  let lastError = null;
  for (const slot of attemptQueue) {
    try {
      const out = await workerFn(slot.key, slot.index, apiKeys.length);
      markKeySuccess(slot.key);
      return { result: out, key: slot.key, keyIndex: slot.index, totalKeys: apiKeys.length };
    } catch (err) {
      lastError = err;
      if (
        err &&
        (err.code === "NETWORK" ||
          err.code === "TIMEOUT" ||
          err.code === "PARSE_ERROR" ||
          err.code === "EMPTY")
      ) {
        // Không khoá oan API key khi lỗi mạng/quá hạn thời gian thực hoặc do LLM trả JSON lệch dòng!
        throw err;
      }
      markKeyFailure(slot.key, err);
    }
  }

  throw lastError || new Error("Không gọi được Gemini API với các key hiện có.");
}

function maskKeyHint(key) {
  const k = sanitizeGeminiKey(key);
  if (!k) return "";
  if (k.length <= 10) return "••••••••";
  const head = k.startsWith("AQ.") ? k.slice(0, 6) : k.slice(0, 4);
  return `${head}…${k.slice(-4)}`;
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
      openrouterModel: DEFAULT_OPENROUTER_MODEL,
      protectProperNouns: false,
      liveSubtitle: false,
      context: {},
    };
  }
  const opts = options || {};
  const model = String(opts.geminiModel || "").trim();
  const orModel = String(opts.openrouterModel || "").trim();
  return {
    from: opts.from || "en",
    to: opts.to || "vi",
    engine: opts.engine || "auto",
    geminiModel: /^[a-zA-Z0-9._:-]{2,80}$/.test(model) ? model : DEFAULT_GEMINI_MODEL,
    openrouterModel: /^[a-zA-Z0-9._:/-]{2,120}$/.test(orModel)
      ? orModel
      : DEFAULT_OPENROUTER_MODEL,
    protectProperNouns: !!opts.protectProperNouns,
    liveSubtitle: !!opts.liveSubtitle,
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

export function parseGeminiArrayResponse(rawText, expectedLength) {
  let clean = stripReasoningBlocks(rawText);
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
      try {
        parsed = JSON.parse(clean.slice(start, end + 1));
      } catch (innerErr) {
        const err = new Error("Gemini trả JSON không hợp lệ");
        err.code = "PARSE_ERROR";
        throw err;
      }
    } else {
      const err = new Error("Gemini trả JSON không hợp lệ");
      err.code = "PARSE_ERROR";
      throw err;
    }
  }

  // Hỗ trợ tự động mở hộp nếu một số model :free trên OpenRouter bọc mảng trong object { translations: [...] }
  if (parsed && !Array.isArray(parsed) && typeof parsed === "object") {
    const candidateArr =
      parsed.translations || parsed.sentences || parsed.items || parsed.data || parsed.result;
    if (Array.isArray(candidateArr)) {
      parsed = candidateArr;
    }
  }

  if (!Array.isArray(parsed) || parsed.length !== expectedLength) {
    const err = new Error(
      `Gemini trả ${Array.isArray(parsed) ? parsed.length : "không phải mảng"}/${expectedLength} phần tử`
    );
    err.code = "PARSE_ERROR";
    throw err;
  }

  const out = parsed.map((item) =>
    String(item == null ? "" : item)
      .replace(/\[\s*\[\s*t\s*\d+\s*\]\s*\]/gi, "")
      .replace(/\s+/g, " ")
      .trim()
  );
  if (out.some((s) => !s)) {
    const err = new Error("Gemini trả phần tử rỗng");
    err.code = "PARSE_ERROR";
    throw err;
  }
  return out;
}

// Đọc chi tiết lỗi JSON từ máy chủ Gemini để báo chính xác nguyên nhân (key lộ bị khoá, project chưa verify, sai tham số, 404, 429...).
export async function parseGeminiHttpError(resp, modelName) {
  let apiMessage = "";
  let apiStatus = "";
  try {
    const errJson = await resp.json();
    if (errJson && errJson.error) {
      apiMessage = String(errJson.error.message || "").trim();
      apiStatus = String(errJson.error.status || "").trim();
    }
  } catch (e) {
    /* phản hồi không phải JSON */
  }

  const detailSuffix = apiMessage ? ` — Chi tiết từ Google: "${apiMessage}"` : "";

  if (resp.status === 404 || /not\s+found|is\s+not\s+supported/i.test(apiMessage)) {
    const err = new Error(
      `Không tìm thấy hoặc đã ngừng hỗ trợ model "${modelName}" (${resp.status})${detailSuffix}`
    );
    err.code = "MODEL_NOT_FOUND";
    err.status = resp.status;
    err.apiMessage = apiMessage;
    return err;
  }

  if (resp.status === 429 || apiStatus === "RESOURCE_EXHAUSTED") {
    const err = new Error(
      `Đã chạm giới hạn tốc độ / hết hạn mức miễn phí Gemini (429)${detailSuffix}`
    );
    err.code = "QUOTA";
    err.status = resp.status;
    err.apiMessage = apiMessage;
    return err;
  }

  if (
    resp.status === 400 &&
    /thinking|generation_config|invalid\s+argument|unknown\s+name/i.test(apiMessage) &&
    !/api\s*key/i.test(apiMessage)
  ) {
    const err = new Error(`Tham số cấu hình model chưa khớp (400)${detailSuffix}`);
    err.code = "CONFIG_MISMATCH";
    err.status = 400;
    err.apiMessage = apiMessage;
    return err;
  }

  if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
    let hint = `API key không hợp lệ hoặc project chưa cấp quyền (${resp.status})`;
    if (/referr?er|ip\s+address|application\s+restriction/i.test(apiMessage)) {
      hint = "Key đang bật giới hạn IP / Website (Application restriction) chặn extension — hãy chỉ giới hạn API (Restrict to Gemini API only)";
    } else if (/verify|verification|billing/i.test(apiMessage)) {
      hint = "Google Cloud Project của key này cần xác minh (Project Verification) hoặc bật quyền Free Tier trong AI Studio";
    } else if (/leaked|compromised|blocked/i.test(apiMessage)) {
      hint = "Key này đã bị Google tự động khoá (do phát hiện lộ hoặc bị chặn) — hãy tạo key mới trong AI Studio";
    }
    const err = new Error(hint + detailSuffix);
    err.code = "BAD_KEY";
    err.status = resp.status;
    err.apiMessage = apiMessage;
    return err;
  }

  const err = new Error(`Gemini lỗi HTTP ${resp.status}${detailSuffix}`);
  err.code = "HTTP_" + resp.status;
  err.status = resp.status;
  err.apiMessage = apiMessage;
  return err;
}

// Truy vấn danh sách model thực tế mà API key của người dùng được phép gọi (hỗ trợ cả Gemini 3.x / 4.x năm 2026+).
const PREFERRED_FAST_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

const deprecatedModelRedirects = new Map(); // deadModel -> replacementModel

async function fetchModelsForSingleKey(cleanKey) {
  let resp;
  try {
    resp = await fetchWithTimeout(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      {
        method: "GET",
        headers: { "x-goog-api-key": cleanKey },
      },
      12000
    );
  } catch (netErr) {
    const err = new Error(
      "Không kết nối được tới generativelanguage.googleapis.com (kiểm tra mạng/VPN)."
    );
    err.code = "NETWORK";
    throw err;
  }

  if (!resp.ok) {
    throw await parseGeminiHttpError(resp, "models");
  }

  const data = await resp.json();
  const rawModels = Array.isArray(data && data.models) ? data.models : [];
  const names = rawModels
    .filter((m) => {
      if (!m || !m.name) return false;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      return !methods.length || methods.includes("generateContent");
    })
    .map((m) => String(m.name).replace(/^models\//i, ""))
    .filter((id) => /^gemini-/i.test(id) && !/embedding|imagen|veo|aqa|tts|audio/i.test(id));

  const rank = (id) => {
    const exactIdx = PREFERRED_FAST_MODELS.indexOf(id.toLowerCase());
    if (exactIdx >= 0) return exactIdx;
    if (/flash-lite|hydrogen/i.test(id)) return 10;
    if (/flash/i.test(id)) return 20;
    return 50;
  };
  return [...new Set(names)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export async function listGeminiModels(explicitKey) {
  try {
    const { result: sorted } = await runWithGeminiKeyPool(
      (key) => fetchModelsForSingleKey(key),
      { explicitKey, allowRetryCoolingKey: true }
    );
    return { ok: true, models: sorted };
  } catch (err) {
    return {
      ok: false,
      code: (err && err.code) || "ERROR",
      error: (err && err.message) || "Không lấy được danh sách model Gemini.",
      models: [],
    };
  }
}

// Gọi trực tiếp Gemini generateContent. Key truyền qua header x-goog-api-key (hỗ trợ cả key AQ.* mới lẫn AIza...).
async function callGeminiBatchOnce({
  sentences,
  apiKey,
  model,
  from,
  to,
  entries,
  context,
  timeoutMs = GEMINI_TIMEOUT_MS,
  allowPlainRetry = true,
}) {
  const cleanKey = sanitizeGeminiKey(apiKey);
  if (!cleanKey) {
    const err = new Error("Chưa cấu hình Gemini API key");
    err.code = "NO_KEY";
    throw err;
  }
  const rawRequestedModel = String(model || DEFAULT_GEMINI_MODEL)
    .trim()
    .replace(/^models\//i, "");
  const cleanModel = deprecatedModelRedirects.get(rawRequestedModel) || rawRequestedModel;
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
    spokenMode: !!(context && context.spokenMode),
  });

  const generationConfig = {
    temperature: 0.2,
    responseMimeType: "application/json",
  };
  if (allowPlainRetry) {
    if (/^gemini-2\.5-flash/i.test(cleanModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (/^gemini-(?:4|3\.[5-9])/i.test(cleanModel) && !/lite/i.test(cleanModel)) {
      generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
    }
  }

  let resp;
  try {
    resp = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": cleanKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig,
        }),
      },
      timeoutMs
    );
  } catch (netErr) {
    const isAbort = !!(netErr && netErr.name === "AbortError");
    const err = new Error(
      isAbort
        ? "Quá thời gian chờ phản hồi từ Gemini"
        : "Không kết nối được tới máy chủ Gemini (kiểm tra mạng)"
    );
    err.code = isAbort ? "TIMEOUT" : "NETWORK";
    throw err;
  }

  if (!resp.ok) {
    const parsedErr = await parseGeminiHttpError(resp, cleanModel);
    // Nếu lỗi 400 do tham số thinkingConfig không tương thích (vd gemini-2.5-flash tự route sang gemini-3.5-flash-lite),
    // tự động gọi lại ngay KHÔNG kèm thinkingConfig!
    if (
      allowPlainRetry &&
      generationConfig.thinkingConfig &&
      (parsedErr.code === "CONFIG_MISMATCH" || resp.status === 400)
    ) {
      return callGeminiBatchOnce({
        sentences,
        apiKey: cleanKey,
        model: cleanModel,
        from,
        to,
        entries,
        context,
        timeoutMs,
        allowPlainRetry: false,
      });
    }
    throw parsedErr;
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

// Gọi Gemini với tối đa 1 lần thử lại nếu trả sai độ dài mảng JSON hoặc tự chuyển sang model mới nếu model cũ bị gỡ (404).
async function geminiTranslateBatch(
  sentences,
  { apiKey, model, from, to, entries, context, timeoutMs = GEMINI_TIMEOUT_MS, allowFormatRetry = true }
) {
  try {
    return await callGeminiBatchOnce({
      sentences,
      apiKey,
      model,
      from,
      to,
      entries,
      context,
      timeoutMs,
    });
  } catch (firstErr) {
    const reqModel = String(model || DEFAULT_GEMINI_MODEL)
      .trim()
      .replace(/^models\//i, "");
    if (firstErr && firstErr.code === "MODEL_NOT_FOUND") {
      const listed = await listGeminiModels(apiKey);
      if (listed.ok && listed.models.length) {
        const currentEffective = deprecatedModelRedirects.get(reqModel) || reqModel;
        const altModel =
          listed.models.find((m) => m !== reqModel && m !== currentEffective) || listed.models[0];
        if (altModel && altModel !== currentEffective) {
          deprecatedModelRedirects.set(reqModel, altModel);
          return await callGeminiBatchOnce({
            sentences,
            apiKey,
            model: altModel,
            from,
            to,
            entries,
            context,
            timeoutMs,
          });
        }
      }
    }
    const nonRetryable =
      !allowFormatRetry ||
      (firstErr &&
        ["NO_KEY", "BAD_KEY", "MODEL_NOT_FOUND", "QUOTA", "NETWORK", "TIMEOUT"].includes(
          firstErr.code
        ));
    if (nonRetryable) throw firstErr;
    return await callGeminiBatchOnce({
      sentences,
      apiKey,
      model,
      from,
      to,
      entries,
      context,
      timeoutMs,
    });
  }
}

async function callOpenRouterBatchOnce({
  sentences,
  apiKey,
  model,
  from,
  to,
  entries,
  context,
  timeoutMs,
}) {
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
    spokenMode: !!(context && context.spokenMode),
  });
  const out = await callOpenRouterChat({
    systemPrompt:
      "You are an accurate subtitle translator. Return ONLY a valid JSON array of translated strings with the exact same number of elements as the input array. Do not add markdown fences, reasoning, or explanations.",
    prompt,
    apiKey,
    model: model || DEFAULT_OPENROUTER_MODEL,
    temperature: 0.2,
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return parseGeminiArrayResponse(out.text, sentences.length);
}

async function openrouterTranslateBatch(
  sentences,
  { apiKey, model, from, to, entries, context, timeoutMs, allowFormatRetry = true }
) {
  try {
    return await callOpenRouterBatchOnce({
      sentences,
      apiKey,
      model,
      from,
      to,
      entries,
      context,
      timeoutMs,
    });
  } catch (firstErr) {
    const nonRetryable =
      !allowFormatRetry ||
      (firstErr &&
        [
          "NO_KEY",
          "BAD_KEY",
          "CREDITS",
          "MODEL_NOT_FOUND",
          "QUOTA",
          "NETWORK",
          "TIMEOUT",
        ].includes(firstErr.code));
    if (nonRetryable) throw firstErr;
    return await callOpenRouterBatchOnce({
      sentences,
      apiKey,
      model,
      from,
      to,
      entries,
      context,
      timeoutMs,
    });
  }
}

const BASIC_ENGINES = {
  google: googleGtxRaw,
  mymemory: myMemoryRaw,
};

function buildEngineOrder(requestedEngine, hasGeminiKey, hasOpenRouterKey) {
  if (requestedEngine === "google") return ["google"];
  if (requestedEngine === "mymemory") return ["mymemory"];
  if (requestedEngine === "openrouter") {
    const ai = ["openrouter", ...(hasGeminiKey ? ["gemini"] : [])];
    return [...ai, "google", "mymemory"];
  }
  if (requestedEngine === "gemini") {
    const ai = ["gemini", ...(hasOpenRouterKey ? ["openrouter"] : [])];
    return [...ai, "google", "mymemory"];
  }
  // "auto": ưu tiên Gemini -> OpenRouter -> Google -> MyMemory dựa trên các kho key người dùng đã nhập
  const ai = [];
  if (hasGeminiKey) ai.push("gemini");
  if (hasOpenRouterKey) ai.push("openrouter");
  return [...ai, "google", "mymemory"];
}

export async function translate(text, options = {}) {
  const opts = normalizeOptions(options);
  const {
    from,
    to,
    engine,
    geminiModel,
    openrouterModel,
    protectProperNouns,
    liveSubtitle,
    context,
  } = opts;
  const value = normalizeText(text);
  if (!value) return { text: "", engine: null, cached: false };

  if (!["auto", "gemini", "openrouter", "google", "mymemory"].includes(engine)) {
    throw new Error("Engine không hỗ trợ: " + engine);
  }

  const [allGlossary, { apiKeys: geminiKeys }, { apiKeys: orKeys }] = await Promise.all([
    getGlossary(),
    getGeminiSecret(),
    getOpenRouterSecret(),
    loadCooldown(),
  ]);
  const hasGemini = geminiKeys.length > 0;
  const hasOpenRouter = orKeys.length > 0;
  const entries = activeEntriesForScope(allGlossary, context.courseScope, from, to);
  const ruleSig = ruleSignatureForSentence(value, entries, protectProperNouns);

  const order = buildEngineOrder(engine, hasGemini, hasOpenRouter).filter((name) => {
    if (name === "gemini") return hasGemini;
    if (name === "openrouter") return hasOpenRouter;
    return true;
  });
  if (!order.length) {
    throw new Error("Không có engine dịch khả dụng");
  }

  // 1) Kiểm tra cache lâu dài theo thứ tự ưu tiên engine.
  for (const name of order) {
    const hit = await cacheGet(cacheKey(value, from, to, name, ruleSig));
    if (hit) return { text: hit, engine: name, cached: true };
  }

  // 2) Lọc các engine đang bị cooldown (với Gemini / OpenRouter: còn ít nhất 1 key trong kho chưa nghỉ là còn chạy được).
  const now = Date.now();
  let candidates = order;
  if (order.length > 1) {
    candidates = order.filter((name) => {
      if (name === "gemini") return hasReadyGeminiKey(geminiKeys, now);
      if (name === "openrouter") return hasReadyOpenRouterKey(orKeys, now);
      return (blockedUntil.get(name) || 0) <= now;
    });
    if (!candidates.length) candidates = [order[0]];
  }

  // Với câu phụ đề đang hiển thị trực tiếp trên video (liveSubtitle: true) và có Google dự phòng ở dưới:
  // Áp trần thời gian AI tổng cộng 1.65s để nếu Gemini/OpenRouter (:free suy luận <think>) phản hồi chậm,
  // hệ thống rơi TỨC THÌ sang Google GTX (~120ms, kèm Glossary) giúp câu sub hiện kịp trước khi người nói qua câu mới!
  const hasFastFallback =
    liveSubtitle &&
    order.length > 1 &&
    candidates.some((n) => n === "google" || n === "mymemory");
  const liveAiDeadline = hasFastFallback ? Date.now() + LIVE_SUBTITLE_BUDGET_MS : Infinity;

  let lastError;
  for (const name of candidates) {
    try {
      let result;
      if (name === "gemini") {
        const remainMs = liveAiDeadline < Infinity ? liveAiDeadline - Date.now() : GEMINI_TIMEOUT_MS;
        if (remainMs < 260) continue;
        const { result: arr } = await runWithGeminiKeyPool(
          (key) => {
            const keyRemain =
              liveAiDeadline < Infinity ? liveAiDeadline - Date.now() : GEMINI_TIMEOUT_MS;
            if (keyRemain < 220) {
              const tErr = new Error("Hết ngân sách thời gian thực cho câu phụ đề đang phát");
              tErr.code = "TIMEOUT";
              throw tErr;
            }
            return geminiTranslateBatch([value], {
              apiKey: key,
              model: geminiModel,
              from,
              to,
              entries,
              context,
              timeoutMs: keyRemain,
              allowFormatRetry: !hasFastFallback,
            });
          },
          { allowRetryCoolingKey: order.length === 1 }
        );
        result = arr[0];
      } else if (name === "openrouter") {
        const remainMs = liveAiDeadline < Infinity ? liveAiDeadline - Date.now() : undefined;
        if (remainMs !== undefined && remainMs < 260) continue;
        const { result: arr } = await runWithOpenRouterKeyPool(
          (key) => {
            const keyRemain =
              liveAiDeadline < Infinity ? liveAiDeadline - Date.now() : undefined;
            if (keyRemain !== undefined && keyRemain < 220) {
              const tErr = new Error("Hết ngân sách thời gian thực cho câu phụ đề đang phát");
              tErr.code = "TIMEOUT";
              throw tErr;
            }
            return openrouterTranslateBatch([value], {
              apiKey: key,
              model: openrouterModel,
              from,
              to,
              entries,
              context,
              timeoutMs: keyRemain,
              allowFormatRetry: !hasFastFallback,
            });
          },
          { allowRetryCoolingKey: order.length === 1 }
        );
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
      if (name !== "gemini" && name !== "openrouter") {
        blockedUntil.delete(name);
        saveCooldown();
      }
      return { text: result, engine: name, cached: false };
    } catch (e) {
      lastError = e;
      if (order.length > 1 && name !== "gemini" && name !== "openrouter") {
        blockedUntil.set(name, Date.now() + COOLDOWN_MS);
        saveCooldown();
      }
    }
  }

  throw lastError || new Error("Không có engine dịch khả dụng");
}

// Dịch theo lô (8–15 câu mỗi lượt cho Gemini / OpenRouter, hoặc prefetch hàng loạt).
// Trả về: { items: [{ text, translated, engine, cached }], engine }
export async function translateBatch(texts, options = {}) {
  const opts = normalizeOptions(options);
  const { from, to, engine, geminiModel, openrouterModel, protectProperNouns, context } = opts;
  const rawList = Array.isArray(texts) ? texts : [];
  const normalized = rawList.map((t) => normalizeText(t));

  if (!normalized.some(Boolean)) {
    return { items: normalized.map((t) => ({ text: t, translated: "", engine: null, cached: false })) };
  }

  const [allGlossary, { apiKeys: geminiKeys }, { apiKeys: orKeys }] = await Promise.all([
    getGlossary(),
    getGeminiSecret(),
    getOpenRouterSecret(),
    loadCooldown(),
  ]);
  const hasGemini = geminiKeys.length > 0;
  const hasOpenRouter = orKeys.length > 0;
  const entries = activeEntriesForScope(allGlossary, context.courseScope, from, to);
  const order = buildEngineOrder(engine, hasGemini, hasOpenRouter).filter((name) => {
    if (name === "gemini") return hasGemini;
    if (name === "openrouter") return hasOpenRouter;
    return true;
  });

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

  // Chạy dịch theo lô qua các AI provider khả dụng theo thứ tự ưu tiên (Gemini <-> OpenRouter)
  const aiProviders = order.filter((name) => name === "gemini" || name === "openrouter");
  for (const aiName of aiProviders) {
    const providerReady =
      aiName === "gemini"
        ? hasReadyGeminiKey(geminiKeys, Date.now())
        : hasReadyOpenRouterKey(orKeys, Date.now());
    if (!providerReady) continue;

    const pendingForProvider = uncachedIndices.filter((idx) => !results[idx]);
    if (!pendingForProvider.length) break;

    const providerBatchSize = aiName === "openrouter" ? 8 : MAX_BATCH_SIZE;
    for (let offset = 0; offset < pendingForProvider.length; offset += providerBatchSize) {
      const chunkIdx = pendingForProvider.slice(offset, offset + providerBatchSize);
      const chunkSentences = chunkIdx.map((idx) => normalized[idx]);

      const firstIdx = chunkIdx[0];
      const prevFromBatch = normalized.slice(Math.max(0, firstIdx - 3), firstIdx).filter(Boolean);
      const prevContext = prevFromBatch.length
        ? prevFromBatch
        : (context.previousSentences || []).slice(-3);

      try {
        const { result: translatedChunk } =
          aiName === "gemini"
            ? await runWithGeminiKeyPool(
                (key) =>
                  geminiTranslateBatch(chunkSentences, {
                    apiKey: key,
                    model: geminiModel,
                    from,
                    to,
                    entries,
                    context: { ...context, previousSentences: prevContext },
                    timeoutMs: PREFETCH_AI_TIMEOUT_MS,
                  }),
                { allowRetryCoolingKey: false }
              )
            : await runWithOpenRouterKeyPool(
                (key) =>
                  openrouterTranslateBatch(chunkSentences, {
                    apiKey: key,
                    model: openrouterModel,
                    from,
                    to,
                    entries,
                    context: { ...context, previousSentences: prevContext },
                    timeoutMs: PREFETCH_AI_TIMEOUT_MS,
                  }),
                { allowRetryCoolingKey: false }
              );

        for (let k = 0; k < chunkIdx.length; k++) {
          const origIdx = chunkIdx[k];
          const val = normalized[origIdx];
          const tr = translatedChunk[k];
          const sig = ruleSignatureForSentence(val, entries, protectProperNouns);
          await cacheSet(cacheKey(val, from, to, aiName, sig), tr);
          results[origIdx] = { text: val, translated: tr, engine: aiName, cached: false };
        }
      } catch (e) {
        // Kho key của provider này đã cạn -> tự chuyển sang AI provider dự phòng kế tiếp (hoặc Google gtx bên dưới)
        break;
      }
    }

    if (uncachedIndices.every((idx) => !!results[idx])) {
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

// Nút "Thử key" ở trang Options: kiểm tra toàn bộ các key trong kho (hỗ trợ cả AQ.* lẫn AIza...),
// cập nhật trạng thái từng key và tự dò model khả dụng nếu tên model cũ đã ngừng hỗ trợ.
export async function testGeminiConnection({ apiKey, model } = {}) {
  await loadCooldown();
  const stored = await getGeminiSecret();
  const keysToTest =
    apiKey != null ? parseGeminiKeyList(apiKey) : stored.apiKeys;
  if (!keysToTest.length) {
    return { ok: false, code: "NO_KEY", error: "Bạn chưa nhập Gemini API key." };
  }
  const requestedModel =
    String(model || DEFAULT_GEMINI_MODEL)
      .trim()
      .replace(/^models\//i, "") || DEFAULT_GEMINI_MODEL;
  deprecatedModelRedirects.delete(requestedModel);

  let activeModel = requestedModel;
  let autoSwitchedFrom = "";
  let availableModels = [];
  const keyResults = [];

  const tryKeyWithModel = async (singleKey, targetModel) => {
    const out = await callGeminiBatchOnce({
      sentences: ["We are eating bunny chow while learning Docker."],
      apiKey: singleKey,
      model: targetModel,
      from: "en",
      to: "vi",
      entries: [
        { source: "bunny chow", target: "", mode: "keep", scope: "" },
        { source: "Docker", target: "", mode: "keep", scope: "" },
      ],
      context: { courseTitle: "Kiểm tra kết nối Gemini", lectureTitle: "Test API Key" },
    });
    return out[0];
  };

  for (let i = 0; i < keysToTest.length; i++) {
    const singleKey = keysToTest[i];
    const started = Date.now();
    try {
      const sample = await tryKeyWithModel(singleKey, activeModel);
      if (apiKey == null) markKeySuccess(singleKey);
      if (!availableModels.length) {
        const listed = await listGeminiModels(singleKey).catch(() => ({ ok: false, models: [] }));
        if (listed.ok && listed.models.length) availableModels = listed.models;
      }
      keyResults.push({
        index: i + 1,
        maskedHint: maskKeyHint(singleKey),
        ok: true,
        model: activeModel,
        sample,
        latencyMs: Date.now() - started,
      });
    } catch (firstErr) {
      let recovered = false;
      if (firstErr && (firstErr.code === "MODEL_NOT_FOUND" || firstErr.status === 404)) {
        const listed = await listGeminiModels(singleKey);
        if (listed.ok && listed.models.length) {
          availableModels = listed.models;
          const altModel = listed.models.find((m) => m !== activeModel) || listed.models[0];
          if (altModel && altModel !== activeModel) {
            try {
              const sample = await tryKeyWithModel(singleKey, altModel);
              deprecatedModelRedirects.set(requestedModel, altModel);
              autoSwitchedFrom = requestedModel;
              activeModel = altModel;
              if (apiKey == null) markKeySuccess(singleKey);
              keyResults.push({
                index: i + 1,
                maskedHint: maskKeyHint(singleKey),
                ok: true,
                model: activeModel,
                sample,
                latencyMs: Date.now() - started,
              });
              recovered = true;
            } catch (secondErr) {
              if (apiKey == null && secondErr.code !== "NETWORK") {
                markKeyFailure(singleKey, secondErr);
              }
              keyResults.push({
                index: i + 1,
                maskedHint: maskKeyHint(singleKey),
                ok: false,
                code: (secondErr && secondErr.code) || "ERROR",
                error: (secondErr && secondErr.message) || "Không gọi được Gemini API.",
              });
              recovered = true;
            }
          }
        } else if (!listed.ok && listed.error) {
          if (apiKey == null && listed.code !== "NETWORK") {
            markKeyFailure(singleKey, { code: listed.code });
          }
          keyResults.push({
            index: i + 1,
            maskedHint: maskKeyHint(singleKey),
            ok: false,
            code: listed.code || "ERROR",
            error: listed.error,
          });
          recovered = true;
        }
      }

      if (!recovered) {
        if (apiKey == null && (!firstErr || firstErr.code !== "NETWORK")) {
          markKeyFailure(singleKey, firstErr);
        }
        keyResults.push({
          index: i + 1,
          maskedHint: maskKeyHint(singleKey),
          ok: false,
          code: (firstErr && firstErr.code) || "ERROR",
          error: (firstErr && firstErr.message) || "Không gọi được Gemini API.",
        });
        if (firstErr && firstErr.code === "NETWORK") break;
      }
    }
  }

  const working = keyResults.filter((r) => r.ok);
  if (working.length > 0) {
    const firstOk = working[0];
    const out = {
      ok: true,
      model: firstOk.model,
      availableModels,
      sample: firstOk.sample,
      latencyMs: firstOk.latencyMs,
      totalKeys: keysToTest.length,
      workingKeys: working.length,
      keyResults,
    };
    if (autoSwitchedFrom) out.autoSwitchedFrom = autoSwitchedFrom;
    return out;
  }

  const firstFail = keyResults[0] || { code: "ERROR", error: "Không gọi được Gemini API." };
  return {
    ok: false,
    code: firstFail.code || "ERROR",
    availableModels,
    totalKeys: keysToTest.length,
    workingKeys: 0,
    keyResults,
    error:
      keyResults.length > 1
        ? `Cả ${keyResults.length} key đều lỗi — Key #1 (${firstFail.maskedHint}): ${firstFail.error}`
        : firstFail.error,
  };
}
