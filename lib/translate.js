// Lớp dịch dùng chung (chạy trong service worker).
//
// Interface:
//   translate(text, { from: "en", to: "vi", engine: "auto" | "google" | "mymemory" })
//   -> { text, engine, cached }
//
// - auto: thử Google trước, lỗi/429/timeout thì chuyển MyMemory.
// - Engine vừa lỗi bị "nghỉ" 5 phút (chỉ áp dụng cho auto) để không gọi liên tục.
// - Cache lâu dài theo (text, from, to, engine): lib/translate-cache.js.
// TODO (Phase 6): thêm engine Gemini (người dùng tự nhập key ở trang Options).

import { cacheGet, cacheSet } from "./translate-cache.js";

const REQUEST_TIMEOUT_MS = 10000;
const COOLDOWN_MS = 5 * 60 * 1000;
const COOLDOWN_KEY = "miniEjoyEngineCooldownV1";
const blockedUntil = new Map(); // tên engine -> timestamp
let cooldownLoaded = false;

// Ghi nhớ engine lỗi trong storage.session: service worker có thể bị Chrome dừng
// sau ~30 giây rảnh, nhưng bộ nhớ session vẫn còn cho tới khi đóng trình duyệt.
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

function normalizeText(text) {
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
    .replace(/[[(]\s*(music|applause|laughter|inaudible|silence|sound effect|background noise)\s*[\])]/gi, " ")
    .replace(/[♪♫♬♩]/g, " ");
  return value.replace(/\s+/g, " ").trim();
}

// Hash 53-bit (cyrb53) -> đủ tốt để làm key cache, tránh lưu cả câu dài.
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

function cacheKey(text, from, to, engine) {
  return `${from}|${to}|${engine}|${text.length}|${hash53(text)}`;
}

function normalizeOptions(options) {
  if (typeof options === "string") {
    return { from: "en", to: options || "vi", engine: "auto" };
  }
  const opts = options || {};
  return {
    from: opts.from || "en",
    to: opts.to || "vi",
    engine: opts.engine || "auto",
  };
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function googleGtx(text, from, to) {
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

async function myMemory(text, from, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text) +
    "&langpair=" +
    encodeURIComponent(from + "|" + to);
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error("mymemory " + r.status);
  const d = await r.json();
  if (d.responseStatus && Number(d.responseStatus) >= 400) {
    throw new Error("mymemory " + d.responseStatus);
  }
  return d.responseData.translatedText;
}

const ENGINES = {
  google: googleGtx,
  mymemory: myMemory,
};

const ENGINE_ORDER = ["google", "mymemory"];

export async function translate(text, options = {}) {
  const { from, to, engine } = normalizeOptions(options);
  const value = normalizeText(text);
  if (!value) return { text: "", engine: null, cached: false };

  if (engine !== "auto" && !ENGINES[engine]) {
    throw new Error("Engine không hỗ trợ: " + engine);
  }

  const order = engine === "auto" ? ENGINE_ORDER : [engine];
  if (engine === "auto") await loadCooldown();

  // 1) Cache lâu dài (theo từng engine để còn biết nguồn).
  for (const name of order) {
    const hit = await cacheGet(cacheKey(value, from, to, name));
    if (hit) return { text: hit, engine: name, cached: true };
  }

  // 2) Gọi API. Với auto: bỏ qua engine đang trong thời gian nghỉ.
  const now = Date.now();
  let candidates = order;
  if (engine === "auto") {
    candidates = order.filter((name) => (blockedUntil.get(name) || 0) <= now);
    // Tất cả đang nghỉ -> vẫn thử engine đầu để không "chết" phụ đề.
    if (!candidates.length) candidates = order.slice(0, 1);
  }

  let lastError;
  for (const name of candidates) {
    try {
      const result = await ENGINES[name](value, from, to);
      if (!result) throw new Error(name + " trả về rỗng");
      await cacheSet(cacheKey(value, from, to, name), result);
      blockedUntil.delete(name);
      saveCooldown();
      return { text: result, engine: name, cached: false };
    } catch (e) {
      lastError = e;
      if (engine === "auto") {
        blockedUntil.set(name, Date.now() + COOLDOWN_MS);
        saveCooldown();
      }
    }
  }

  throw lastError || new Error("Không có engine dịch khả dụng");
}

export { normalizeText };
