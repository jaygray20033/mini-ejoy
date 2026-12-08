// Quản lý kho nhiều API key OpenRouter (hỗ trợ các model miễn phí :free & openrouter/free)
// - Chỉ lưu cục bộ trong chrome.storage.local (không đồng bộ đám mây, không xuất ra file backup, không log).
// - Tự động xoay vòng sang key dự phòng tiếp theo khi chạm giới hạn 429 (nghỉ 5 phút) hoặc lỗi key/hết credit (nghỉ 30 phút).
// - Tự động bóc sạch thẻ suy luận <think>...</think> của các model reasoning miễn phí (DeepSeek, Qwen...) và tự chuyển sang "openrouter/free" nếu model lẻ tạm ngừng endpoint (404/503).

export const OPENROUTER_SECRET_KEY = "miniEjoyOpenRouterSecretV1";
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

const OR_COOLDOWN_STORAGE_KEY = "miniEjoyOpenRouterCooldownV1";
const OR_QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
const OR_RPM_COOLDOWN_MS = 65 * 1000;
const OR_BAD_KEY_COOLDOWN_MS = 30 * 60 * 1000;
const OR_TRANSIENT_COOLDOWN_MS = 60 * 1000;
const OR_TIMEOUT_MS = 18000;
const MAX_OPENROUTER_KEYS = 20;

const PREFERRED_FREE_MODELS = [
  "openrouter/free",
  "google/gemma-3-27b-it:free",
  "deepseek/deepseek-chat:free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen3-32b:free",
  "mistralai/mistral-small-3.1-24b-instruct:free",
];

const keyBlockedUntil = new Map(); // keySlotId -> timestamp
const keyBlockReason = new Map(); // keySlotId -> reason
const deadModelRedirects = new Map(); // deadModel -> replacementModel
let cooldownLoaded = false;

function hash53(input, seed = 19) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  const s = String(input || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function keySlotId(cleanKey) {
  return "ork_" + hash53(cleanKey);
}

async function loadCooldown() {
  if (cooldownLoaded) return;
  cooldownLoaded = true;
  try {
    const got = await chrome.storage.session.get(OR_COOLDOWN_STORAGE_KEY);
    const raw = (got && got[OR_COOLDOWN_STORAGE_KEY]) || {};
    const now = Date.now();
    for (const [kid, info] of Object.entries(raw)) {
      const until = Number(info && typeof info === "object" ? info.until : info);
      if (until > now) {
        keyBlockedUntil.set(kid, until);
        if (info && info.reason) keyBlockReason.set(kid, String(info.reason));
      }
    }
  } catch (e) {
    /* bỏ qua nếu không có storage.session */
  }
}

function saveCooldown() {
  const now = Date.now();
  const payload = {};
  for (const [kid, until] of keyBlockedUntil) {
    if (until <= now) {
      keyBlockedUntil.delete(kid);
      keyBlockReason.delete(kid);
    } else {
      payload[kid] = { until, reason: keyBlockReason.get(kid) || "" };
    }
  }
  try {
    Promise.resolve(chrome.storage.session.set({ [OR_COOLDOWN_STORAGE_KEY]: payload })).catch(
      () => {}
    );
  } catch (e) {}
}

export function sanitizeOpenRouterKey(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s
    .replace(/^(?:export\s+)?OPENROUTER_API_KEY\s*=\s*/i, "")
    .replace(/^Bearer\s+/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, "");
  return s;
}

export function parseOpenRouterKeyList(rawInput) {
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
      .replace(/^(?:export\s+)?OPENROUTER_API_KEY\s*=\s*/i, "")
      .replace(/^Bearer\s+/i, "")
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim();
    if (!chunk) continue;
    const tokens = chunk
      .split(/\s+/)
      .map((t) => sanitizeOpenRouterKey(t))
      .filter(Boolean);
    for (const tok of tokens) {
      if (!seen.has(tok)) {
        seen.add(tok);
        out.push(tok);
        if (out.length >= MAX_OPENROUTER_KEYS) return out;
      }
    }
  }
  return out;
}

export function maskOpenRouterKeyHint(key) {
  const k = sanitizeOpenRouterKey(key);
  if (!k) return "";
  if (k.length <= 12) return "••••••••";
  const head = k.startsWith("sk-or-") ? k.slice(0, 8) : k.slice(0, 5);
  return `${head}…${k.slice(-4)}`;
}

export function stripReasoningBlocks(rawText) {
  return String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .trim();
}

export function hasReadyOpenRouterKey(apiKeys, now = Date.now()) {
  if (!Array.isArray(apiKeys) || !apiKeys.length) return false;
  return apiKeys.some((k) => (keyBlockedUntil.get(keySlotId(k)) || 0) <= now);
}

function markKeySuccess(cleanKey) {
  const kid = keySlotId(cleanKey);
  const changed = keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  if (changed) saveCooldown();
}

function markKeyFailure(cleanKey, err) {
  const kid = keySlotId(cleanKey);
  const code = (err && err.code) || "ERROR";
  let duration = OR_TRANSIENT_COOLDOWN_MS;
  if (code === "BAD_KEY" || code === "CREDITS") {
    duration = OR_BAD_KEY_COOLDOWN_MS;
  } else if (code === "QUOTA") {
    const msg = String((err && err.message) || "");
    duration = /per\s*day|daily|free-models-per-day/i.test(msg)
      ? OR_QUOTA_COOLDOWN_MS
      : OR_RPM_COOLDOWN_MS;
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
    maskedHint: list.length ? maskOpenRouterKeyHint(list[0]) : "",
    keys: list.map((k, idx) => {
      const kid = keySlotId(k);
      const until = keyBlockedUntil.get(kid) || 0;
      const coolingSec = until > now ? Math.ceil((until - now) / 1000) : 0;
      const reason = coolingSec > 0 ? keyBlockReason.get(kid) || "COOLDOWN" : "";
      return {
        index: idx,
        maskedHint: maskOpenRouterKeyHint(k),
        status:
          coolingSec > 0
            ? reason === "BAD_KEY" || reason === "CREDITS"
              ? "error"
              : "cooldown"
            : "ready",
        coolingSec,
        reason,
      };
    }),
  };
}

export async function getOpenRouterSecret() {
  await loadCooldown();
  try {
    const got = await chrome.storage.local.get(OPENROUTER_SECRET_KEY);
    const raw = got && got[OPENROUTER_SECRET_KEY];
    let list = [];
    if (raw && Array.isArray(raw.apiKeys)) {
      list = parseOpenRouterKeyList(raw.apiKeys);
    } else if (raw && typeof raw.apiKey === "string") {
      list = parseOpenRouterKeyList([raw.apiKey]);
    }
    return {
      apiKey: list[0] || "",
      apiKeys: list,
    };
  } catch (e) {
    return { apiKey: "", apiKeys: [] };
  }
}

async function persistOpenRouterKeyList(cleanList) {
  if (!cleanList.length) {
    await chrome.storage.local.remove(OPENROUTER_SECRET_KEY);
    keyBlockedUntil.clear();
    keyBlockReason.clear();
    deadModelRedirects.clear();
    saveCooldown();
    return buildKeyStatusSnapshot([]);
  }
  await chrome.storage.local.set({
    [OPENROUTER_SECRET_KEY]: {
      apiKey: cleanList[0],
      apiKeys: cleanList,
    },
  });
  deadModelRedirects.clear();
  saveCooldown();
  return buildKeyStatusSnapshot(cleanList);
}

export async function setOpenRouterSecret(apiKeyOrList) {
  await loadCooldown();
  const cleanList = parseOpenRouterKeyList(apiKeyOrList);
  keyBlockedUntil.clear();
  keyBlockReason.clear();
  return persistOpenRouterKeyList(cleanList);
}

export async function addOpenRouterKeys(rawInput) {
  await loadCooldown();
  const { apiKeys: current } = await getOpenRouterSecret();
  const incoming = parseOpenRouterKeyList(rawInput);
  if (!incoming.length) {
    return { ...buildKeyStatusSnapshot(current), addedCount: 0 };
  }
  for (const k of incoming) {
    const kid = keySlotId(k);
    keyBlockedUntil.delete(kid);
    keyBlockReason.delete(kid);
  }
  const merged = parseOpenRouterKeyList([...current, ...incoming]);
  const snap = await persistOpenRouterKeyList(merged);
  return { ...snap, addedCount: Math.max(0, merged.length - current.length) };
}

export async function removeOpenRouterKeyAt(index) {
  await loadCooldown();
  const { apiKeys: current } = await getOpenRouterSecret();
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
    return buildKeyStatusSnapshot(current);
  }
  const kid = keySlotId(current[idx]);
  keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  return persistOpenRouterKeyList(current.filter((_, i) => i !== idx));
}

export async function promoteOpenRouterKeyAt(index) {
  await loadCooldown();
  const { apiKeys: current } = await getOpenRouterSecret();
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx <= 0 || idx >= current.length) {
    return buildKeyStatusSnapshot(current);
  }
  const picked = current[idx];
  const kid = keySlotId(picked);
  keyBlockedUntil.delete(kid);
  keyBlockReason.delete(kid);
  return persistOpenRouterKeyList([picked, ...current.filter((_, i) => i !== idx)]);
}

export async function getOpenRouterKeyStatus() {
  await loadCooldown();
  const { apiKeys } = await getOpenRouterSecret();
  return buildKeyStatusSnapshot(apiKeys);
}

export async function runWithOpenRouterKeyPool(
  workerFn,
  { explicitKey = null, allowRetryCoolingKey = false, noKeyMessage = "" } = {}
) {
  await loadCooldown();
  if (explicitKey != null && sanitizeOpenRouterKey(explicitKey)) {
    const single = sanitizeOpenRouterKey(explicitKey);
    const out = await workerFn(single, 0, 1);
    return { result: out, key: single, keyIndex: 0, totalKeys: 1 };
  }

  const { apiKeys } = await getOpenRouterSecret();
  if (!apiKeys.length) {
    const err = new Error(noKeyMessage || "Bạn chưa nhập OpenRouter API key.");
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
      const err = new Error("Tất cả OpenRouter API key đều đang tạm nghỉ hết hạn mức.");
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
        // Không khoá oan API key khi lỗi mạng/quá hạn thời gian thực hoặc do LLM trả JSON rỗng/lệch dòng!
        throw err;
      }
      markKeyFailure(slot.key, err);
    }
  }

  throw lastError || new Error("Không gọi được OpenRouter API với các key hiện có.");
}

async function fetchWithTimeout(url, init = {}, timeoutMs = OR_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function parseOpenRouterHttpError(resp, modelName) {
  let apiMessage = "";
  try {
    const data = await resp.json();
    if (data && data.error) {
      apiMessage = String(data.error.message || "").trim();
      const rawMeta = data.error.metadata && data.error.metadata.raw;
      if (rawMeta && typeof rawMeta === "string" && rawMeta.length < 180) {
        apiMessage = apiMessage ? `${apiMessage} (${rawMeta})` : rawMeta;
      }
    }
  } catch (e) {}

  const detail = apiMessage ? ` — Chi tiết: "${apiMessage}"` : "";

  if (resp.status === 404 || /no\s+endpoints\s+found|model.*not\s+found/i.test(apiMessage)) {
    const err = new Error(
      `Model OpenRouter "${modelName}" hiện không khả dụng hoặc đổi tên (${resp.status})${detail}`
    );
    err.code = "MODEL_NOT_FOUND";
    err.status = resp.status;
    return err;
  }

  if (resp.status === 402 || /insufficient\s+credits|requires\s+more\s+credits/i.test(apiMessage)) {
    const err = new Error(
      `Model "${modelName}" yêu cầu trả phí mà key này chưa nạp credit — hãy chọn model có đuôi ":free" hoặc "openrouter/free"${detail}`
    );
    err.code = "CREDITS";
    err.status = 402;
    return err;
  }

  if (resp.status === 429 || /rate\s*limit/i.test(apiMessage)) {
    const err = new Error(`Chạm giới hạn tốc độ / hạn mức miễn phí OpenRouter (429)${detail}`);
    err.code = "QUOTA";
    err.status = 429;
    return err;
  }

  if (resp.status === 401 || resp.status === 403) {
    const err = new Error(`OpenRouter API key không hợp lệ hoặc đã bị thu hồi (${resp.status})${detail}`);
    err.code = "BAD_KEY";
    err.status = resp.status;
    return err;
  }

  const err = new Error(`OpenRouter lỗi HTTP ${resp.status}${detail}`);
  err.code = "HTTP_" + resp.status;
  err.status = resp.status;
  return err;
}

export async function listOpenRouterModels(explicitKey) {
  let cleanKey = sanitizeOpenRouterKey(explicitKey || "");
  if (!cleanKey) {
    const stored = await getOpenRouterSecret();
    cleanKey = stored.apiKey;
  }
  const headers = {};
  if (cleanKey) headers.authorization = `Bearer ${cleanKey}`;

  let resp;
  try {
    resp = await fetchWithTimeout("https://openrouter.ai/api/v1/models", { method: "GET", headers }, 12000);
  } catch (e) {
    return {
      ok: false,
      code: "NETWORK",
      error: "Không kết nối được tới openrouter.ai (kiểm tra kết nối mạng).",
      models: [],
    };
  }

  if (!resp.ok) {
    const parsed = await parseOpenRouterHttpError(resp, "models");
    return { ok: false, code: parsed.code, error: parsed.message, models: [] };
  }

  const data = await resp.json();
  const rawList = Array.isArray(data && data.data) ? data.data : [];
  const freeIds = ["openrouter/free"];

  for (const m of rawList) {
    if (!m || !m.id) continue;
    const id = String(m.id).trim();
    const isFreeSuffix = /:free$/i.test(id) || id === "openrouter/free";
    const isZeroPriced =
      m.pricing &&
      String(m.pricing.prompt) === "0" &&
      String(m.pricing.completion) === "0";
    if ((isFreeSuffix || isZeroPriced) && !/vision-only|guard|moderation|embed/i.test(id)) {
      freeIds.push(id);
    }
  }

  const rank = (id) => {
    const idx = PREFERRED_FREE_MODELS.indexOf(id);
    if (idx >= 0) return idx;
    if (/gemma|deepseek|llama|qwen|mistral/i.test(id)) return 20;
    return 50;
  };
  const sorted = [...new Set(freeIds)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { ok: true, models: sorted };
}

export async function callOpenRouterChat({
  prompt,
  systemPrompt = "",
  apiKey,
  model = DEFAULT_OPENROUTER_MODEL,
  temperature = 0.2,
  timeoutMs = OR_TIMEOUT_MS,
  allowRouterFallback = true,
}) {
  const cleanKey = sanitizeOpenRouterKey(apiKey);
  if (!cleanKey) {
    const err = new Error("Chưa cấu hình OpenRouter API key.");
    err.code = "NO_KEY";
    throw err;
  }

  const rawRequested = String(model || DEFAULT_OPENROUTER_MODEL).trim() || DEFAULT_OPENROUTER_MODEL;
  const effectiveModel = deadModelRedirects.get(rawRequested) || rawRequested;

  const messages = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  messages.push({ role: "user", content: prompt });

  let resp;
  try {
    resp = await fetchWithTimeout(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cleanKey}`,
          "http-referer": "https://mini-ejoy.local",
          "x-title": "Mini Ejoy Bilingual Translator",
        },
        body: JSON.stringify({
          model: effectiveModel,
          messages,
          temperature,
        }),
      },
      timeoutMs
    );
  } catch (netErr) {
    const isAbort = !!(netErr && netErr.name === "AbortError");
    const err = new Error(
      isAbort
        ? "Quá thời gian chờ phản hồi từ OpenRouter."
        : "Không kết nối được tới máy chủ OpenRouter (kiểm tra mạng)."
    );
    err.code = isAbort ? "TIMEOUT" : "NETWORK";
    throw err;
  }

  if (!resp.ok) {
    const parsedErr = await parseOpenRouterHttpError(resp, effectiveModel);
    // Nếu model :free cụ thể đang bảo trì hoặc tắt endpoint (404 / 502 / 503), tự động chuyển về bộ định tuyến "openrouter/free"!
    if (
      allowRouterFallback &&
      effectiveModel !== "openrouter/free" &&
      (parsedErr.code === "MODEL_NOT_FOUND" || resp.status === 502 || resp.status === 503)
    ) {
      if (parsedErr.code === "MODEL_NOT_FOUND") {
        deadModelRedirects.set(rawRequested, "openrouter/free");
      }
      return callOpenRouterChat({
        prompt,
        systemPrompt,
        apiKey: cleanKey,
        model: "openrouter/free",
        temperature,
        timeoutMs,
        allowRouterFallback: false,
      });
    }
    throw parsedErr;
  }

  const data = await resp.json();
  if (data && data.error && data.error.message) {
    const code = Number(data.error.code) || 500;
    const err = new Error(`OpenRouter báo lỗi (${code}): ${data.error.message}`);
    err.code = code === 429 ? "QUOTA" : code === 401 || code === 403 ? "BAD_KEY" : "ERROR";
    throw err;
  }

  const content =
    data &&
    Array.isArray(data.choices) &&
    data.choices[0] &&
    data.choices[0].message &&
    typeof data.choices[0].message.content === "string"
      ? data.choices[0].message.content
      : "";

  const cleaned = stripReasoningBlocks(content);
  if (!cleaned) {
    const err = new Error("OpenRouter trả phản hồi rỗng. Hãy thử lại hoặc đổi model :free khác.");
    err.code = "EMPTY";
    throw err;
  }

  return {
    text: cleaned,
    model: (data && data.model) || effectiveModel,
    effectiveRequestedModel: effectiveModel,
  };
}

export async function testOpenRouterConnection({ apiKey, model } = {}) {
  await loadCooldown();
  const stored = await getOpenRouterSecret();
  const keysToTest = apiKey != null ? parseOpenRouterKeyList(apiKey) : stored.apiKeys;
  if (!keysToTest.length) {
    return { ok: false, code: "NO_KEY", error: "Bạn chưa nhập OpenRouter API key." };
  }

  const requestedModel =
    String(model || DEFAULT_OPENROUTER_MODEL).trim() || DEFAULT_OPENROUTER_MODEL;
  deadModelRedirects.delete(requestedModel);

  const listed = await listOpenRouterModels(keysToTest[0]).catch(() => ({ ok: false, models: [] }));
  const availableModels = listed.ok ? listed.models : [];
  const keyResults = [];

  for (let i = 0; i < keysToTest.length; i++) {
    const singleKey = keysToTest[i];
    const started = Date.now();
    try {
      const out = await callOpenRouterChat({
        systemPrompt: "You are a concise Vietnamese translator. Reply ONLY with the Vietnamese translation.",
        prompt: 'Translate to natural Vietnamese, keeping "Docker" unchanged: "We are learning Docker deployment."',
        apiKey: singleKey,
        model: requestedModel,
        temperature: 0.1,
        timeoutMs: 18000,
      });
      if (apiKey == null) markKeySuccess(singleKey);
      keyResults.push({
        index: i + 1,
        maskedHint: maskOpenRouterKeyHint(singleKey),
        ok: true,
        model: out.model || requestedModel,
        effectiveRequestedModel: out.effectiveRequestedModel,
        sample: out.text.replace(/^["']+|["']+$/g, "").slice(0, 140),
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      if (apiKey == null && (!err || err.code !== "NETWORK")) {
        markKeyFailure(singleKey, err);
      }
      keyResults.push({
        index: i + 1,
        maskedHint: maskOpenRouterKeyHint(singleKey),
        ok: false,
        code: (err && err.code) || "ERROR",
        error: (err && err.message) || "Không gọi được OpenRouter API.",
      });
      if (err && err.code === "NETWORK") break;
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
    if (
      firstOk.effectiveRequestedModel &&
      firstOk.effectiveRequestedModel !== requestedModel
    ) {
      out.autoSwitchedFrom = requestedModel;
      out.recommendedModel = firstOk.effectiveRequestedModel;
    }
    return out;
  }

  const firstFail = keyResults[0] || { code: "ERROR", error: "Không gọi được OpenRouter API." };
  return {
    ok: false,
    code: firstFail.code || "ERROR",
    availableModels,
    totalKeys: keysToTest.length,
    workingKeys: 0,
    keyResults,
    error:
      keyResults.length > 1
        ? `Cả ${keyResults.length} key OpenRouter đều lỗi — Key #1 (${firstFail.maskedHint}): ${firstFail.error}`
        : firstFail.error,
  };
}
