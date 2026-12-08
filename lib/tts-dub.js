// Tầng tổng hợp giọng nói tiếng Việt giàu nhịp điệu & độ trễ thấp cho Video Dubbing (service worker):
// - Gọi thẳng dòng model mới nhất 2026: gemini-3.8-flash-lite-tts / gemini-3.8-flash-tts (KHÔNG tốn vòng GET /models lúc khởi động).
// - Bảng cooldown key của TTS tách độc lập hoàn toàn với bảng cooldown dịch phụ đề (tránh TTS chạm RPM làm chậm dịch sub).
// - Bộ tạo nhịp hơi tiếng Việt (shapeVietnameseProsody): chèn dấu nghỉ hơi tự nhiên sau từ chuyển ý và gọt bỏ cụm từ dịch máy khô cứng.
// - Hàng đợi nạp đón đầu (isPrefetch) chạy tuần tự nhẹ nhàng để luôn nhường đường ưu tiên tuyệt đối cho câu đang phát trực tiếp.

import { getGeminiSecret, parseGeminiHttpError } from "./translate.js";

export const GEMINI_TTS_VOICES = [
  { id: "Kore", label: "Kore — Nữ ấm áp, rõ nhịp (khuyến nghị học code)", gender: "female" },
  { id: "Aoede", label: "Aoede — Nữ trẻ trung, truyền cảm", gender: "female" },
  { id: "Charon", label: "Charon — Nam trầm ấm, điềm đạm (giảng viên)", gender: "male" },
  { id: "Puck", label: "Puck — Nam năng động, tự nhiên", gender: "male" },
  { id: "Fenrir", label: "Fenrir — Nam dày giọng, dứt khoát", gender: "male" },
];

// Ưu tiên thẳng kiến trúc Gemini 3.8 TTS năm 2026 (bỏ model 2.5 cũ đã ngừng hỗ trợ gây trễ vòng lặp fallback)
const CANDIDATE_GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
];

const LIVE_TTS_TIMEOUT_MS = 4200;
const PREFETCH_TTS_TIMEOUT_MS = 11000;
const TTS_QUOTA_COOLDOWN_MS = 65 * 1000; // nghỉ ngắn ~1 phút theo cửa sổ RPM của TTS
const TTS_BAD_KEY_COOLDOWN_MS = 20 * 60 * 1000;
const MAX_AUDIO_MEM_CACHE = 80;

let resolvedGeminiTtsModel = "";
const unsupportedTtsModels = new Set();
const ttsKeyBlockedUntil = new Map(); // key -> timestamp (độc lập với translate.js!)
const memAudioCache = new Map(); // cacheKey -> { audioDataUrl, mimeType, provider, model, voice }
const inflightSynthesis = new Map(); // cacheKey -> Promise

function putMemCache(key, val) {
  if (!key || !val) return;
  if (memAudioCache.has(key)) memAudioCache.delete(key);
  memAudioCache.set(key, val);
  if (memAudioCache.size > MAX_AUDIO_MEM_CACHE) {
    const oldest = memAudioCache.keys().next().value;
    memAudioCache.delete(oldest);
  }
}

function base64ToUint8Array(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

// Kiểm tra xem buffer âm thanh đã có header RIFF WAV chưa; nếu là raw 16-bit PCM (audio/L16) thì bọc thêm header WAV 44-byte chuẩn.
export function ensurePlayableWavBase64(rawBase64, mimeType = "audio/L16;rate=24000") {
  const pcmBytes = base64ToUint8Array(rawBase64);
  if (
    pcmBytes.length >= 12 &&
    pcmBytes[0] === 0x52 && // 'R'
    pcmBytes[1] === 0x49 && // 'I'
    pcmBytes[2] === 0x46 && // 'F'
    pcmBytes[3] === 0x46    // 'F'
  ) {
    return {
      base64: rawBase64,
      mimeType: "audio/wav",
    };
  }

  if (/audio\/(?:mpeg|mp3|ogg|webm)/i.test(mimeType)) {
    return { base64: rawBase64, mimeType };
  }

  const rateMatch = String(mimeType || "").match(/rate\s*=\s*(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.length;

  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  new Uint8Array(wavBuffer, 44).set(pcmBytes);
  return {
    base64: uint8ArrayToBase64(new Uint8Array(wavBuffer)),
    mimeType: "audio/wav",
  };
}

// Làm sạch ký hiệu code & tạo nhịp ngắt hơi tự nhiên cho câu tiếng Việt để giọng đọc có hồn, bớt đều đều
export function cleanTextForVietnameseSpeech(rawText) {
  let s = String(rawText || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[`*_~#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  s = s.replace(/\s*(?:->|=>|→)\s*/g, ", ");
  return s;
}

export function shapeVietnameseProsody(rawText) {
  let s = cleanTextForVietnameseSpeech(rawText);
  if (!s) return "";
  // Gọt nhẹ các cụm dịch viết rườm rà thành văn nói tự nhiên
  s = s
    .replace(/\bchúng ta sẽ tiến hành\s+/gi, "giờ mình ")
    .replace(/\bthực hiện việc\s+/gi, "")
    .replace(/\bmột cách\s+(nhanh chóng|dễ dàng|tự động|hiệu quả|chính xác)/gi, "$1");
  // Thêm dấu phẩy lấy hơi nhẹ sau các từ chuyển ý đầu câu nếu chưa có dấu ngắt
  s = s.replace(
    /^(Đầu tiên|Tiếp theo|Sau đó|Cuối cùng|Tuy nhiên|Ví dụ|Thực ra|Nói cách khác|Lưu ý rằng|Lưu ý là|Ở bước này|Như vậy)\s+(?![,.:;—-])/i,
    "$1, "
  );
  return s.replace(/\s+,/g, ",").replace(/\s+/g, " ").trim();
}

function pickInitialTtsModel() {
  if (resolvedGeminiTtsModel && !unsupportedTtsModels.has(resolvedGeminiTtsModel)) {
    return resolvedGeminiTtsModel;
  }
  for (const m of CANDIDATE_GEMINI_TTS_MODELS) {
    if (!unsupportedTtsModels.has(m)) return m;
  }
  return CANDIDATE_GEMINI_TTS_MODELS[0];
}

async function discoverAccountTtsModelOn404(apiKey) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let resp;
    try {
      resp = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
        {
          method: "GET",
          headers: { "x-goog-api-key": apiKey },
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timer);
    }
    if (resp && resp.ok) {
      const data = await resp.json();
      const ttsModels = (Array.isArray(data && data.models) ? data.models : [])
        .map((m) => String((m && m.name) || "").replace(/^models\//i, ""))
        .filter((id) => /tts/i.test(id) && !unsupportedTtsModels.has(id));
      if (ttsModels.length) {
        resolvedGeminiTtsModel = ttsModels[0];
        return ttsModels[0];
      }
    }
  } catch (e) {}
  return "";
}

async function callGeminiTtsWithKey({
  text,
  voiceName,
  apiKey,
  timeoutMs = LIVE_TTS_TIMEOUT_MS,
  modelOverride = "",
  retried404 = false,
}) {
  const model = modelOverride || pickInitialTtsModel();
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) +
    ":generateContent";

  const cleanVoice = GEMINI_TTS_VOICES.some((v) => v.id === voiceName) ? voiceName : "Kore";
  const prosodyText = shapeVietnameseProsody(text);
  // Style prompt ngắn gọn chuẩn Gemini 3.8 TTS: tạo nhịp điệu giảng viên thân thiện, nhấn nhá tự nhiên, không đều đều
  const spokenPrompt = `Say in a warm, engaging, natural Vietnamese lecturer cadence with lively rhythm: "${prosodyText}"`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: spokenPrompt }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: cleanVoice,
              },
            },
          },
        },
      }),
      signal: controller.signal,
    });
  } catch (netErr) {
    const err = new Error(
      netErr && netErr.name === "AbortError"
        ? "Quá thời gian chờ tổng hợp giọng Gemini TTS."
        : "Không kết nối được tới máy chủ Gemini TTS."
    );
    err.code = netErr && netErr.name === "AbortError" ? "TIMEOUT" : "NETWORK";
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    const parsedErr = await parseGeminiHttpError(resp, model);
    if (parsedErr.code === "MODEL_NOT_FOUND" && !retried404) {
      unsupportedTtsModels.add(model);
      if (resolvedGeminiTtsModel === model) resolvedGeminiTtsModel = "";
      let nextModel = CANDIDATE_GEMINI_TTS_MODELS.find((m) => !unsupportedTtsModels.has(m)) || "";
      if (!nextModel) {
        nextModel = await discoverAccountTtsModelOn404(apiKey);
      }
      if (nextModel) {
        return callGeminiTtsWithKey({
          text,
          voiceName: cleanVoice,
          apiKey,
          timeoutMs,
          modelOverride: nextModel,
          retried404: true,
        });
      }
    }
    throw parsedErr;
  }

  const body = await resp.json();
  const parts =
    (body &&
      body.candidates &&
      body.candidates[0] &&
      body.candidates[0].content &&
      body.candidates[0].content.parts) ||
    [];
  const audioPart = parts.find((p) => p && (p.inlineData || p.inline_data));
  const inline = audioPart && (audioPart.inlineData || audioPart.inline_data);
  if (!inline || !inline.data) {
    const err = new Error("Gemini TTS không trả dữ liệu âm thanh.");
    err.code = "EMPTY";
    throw err;
  }

  resolvedGeminiTtsModel = model;
  const wrapped = ensurePlayableWavBase64(inline.data, inline.mimeType || inline.mime_type || "");
  return {
    audioDataUrl: `data:${wrapped.mimeType};base64,${wrapped.base64}`,
    mimeType: wrapped.mimeType,
    provider: "gemini-tts",
    model,
    voice: cleanVoice,
  };
}

// Xoay vòng qua kho key Gemini nhưng chỉ đánh dấu cooldown riêng trong ttsKeyBlockedUntil (không ảnh hưởng dịch sub!)
async function runIsolatedTtsKeyPool(apiKeys, workerFn, allowCoolingRetry = false) {
  const now = Date.now();
  const ready = apiKeys.filter((k) => (ttsKeyBlockedUntil.get(k) || 0) <= now);
  let candidates = ready;
  if (!candidates.length) {
    if (!allowCoolingRetry) {
      const err = new Error("Tất cả key Gemini TTS đang tạm nghỉ RPM.");
      err.code = "QUOTA";
      throw err;
    }
    const sorted = [...apiKeys].sort(
      (a, b) => (ttsKeyBlockedUntil.get(a) || 0) - (ttsKeyBlockedUntil.get(b) || 0)
    );
    candidates = [sorted[0]];
  }

  let lastErr = null;
  for (const key of candidates) {
    try {
      const res = await workerFn(key);
      ttsKeyBlockedUntil.delete(key);
      return res;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === "NETWORK" || err.code === "TIMEOUT")) {
        throw err;
      }
      if (err && err.code === "BAD_KEY") {
        ttsKeyBlockedUntil.set(key, Date.now() + TTS_BAD_KEY_COOLDOWN_MS);
      } else if (err && err.code === "QUOTA") {
        ttsKeyBlockedUntil.set(key, Date.now() + TTS_QUOTA_COOLDOWN_MS);
      } else {
        ttsKeyBlockedUntil.set(key, Date.now() + 20000);
      }
    }
  }
  throw lastErr || new Error("Không tạo được giọng đọc Gemini TTS.");
}

function splitTextForShortTts(text, maxLen = 185) {
  const s = shapeVietnameseProsody(text);
  if (!s) return [];
  if (s.length <= maxLen) return [s];
  const clauses = s.split(/(?<=[.,;:!?])\s+/);
  const chunks = [];
  let cur = "";
  for (const c of clauses) {
    if (!c) continue;
    if (cur && cur.length + 1 + c.length > maxLen) {
      chunks.push(cur);
      cur = c;
    } else {
      cur = cur ? `${cur} ${c}` : c;
    }
  }
  if (cur) chunks.push(cur);
  const finalOut = [];
  for (const piece of chunks) {
    if (piece.length <= maxLen) {
      finalOut.push(piece);
      continue;
    }
    const words = piece.split(/\s+/);
    let wBuf = "";
    for (const w of words) {
      if (wBuf && wBuf.length + 1 + w.length > maxLen) {
        finalOut.push(wBuf);
        wBuf = w;
      } else {
        wBuf = wBuf ? `${wBuf} ${w}` : w;
      }
    }
    if (wBuf) finalOut.push(wBuf);
  }
  return finalOut;
}

async function synthesizeCloudFallbackMp3(text, lang = "vi") {
  const parts = splitTextForShortTts(text, 185);
  if (!parts.length) throw new Error("Câu rỗng");

  const buffers = [];
  let totalLen = 0;
  for (const piece of parts) {
    const url =
      "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=" +
      encodeURIComponent(lang || "vi") +
      "&q=" +
      encodeURIComponent(piece);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    let r;
    try {
      r = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!r.ok) throw new Error("TTS fallback HTTP " + r.status);
    const arr = new Uint8Array(await r.arrayBuffer());
    buffers.push(arr);
    totalLen += arr.length;
  }

  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const b of buffers) {
    merged.set(b, offset);
    offset += b.length;
  }
  return {
    audioDataUrl: `data:audio/mpeg;base64,${uint8ArrayToBase64(merged)}`,
    mimeType: "audio/mpeg",
    provider: "cloud-tts",
    model: "standard-vi",
    voice: "vi-VN",
  };
}

export async function synthesizeDubSpeech({
  text,
  provider = "auto", // auto | gemini | cloud
  voice = "Kore",
  lang = "vi",
  isPrefetch = false,
} = {}) {
  const cleaned = cleanTextForVietnameseSpeech(text);
  if (!cleaned) {
    return { ok: false, error: "Không có nội dung văn bản để đọc." };
  }

  // Dùng chung khoá cache giữa "auto" và "gemini" để âm thanh nạp trước (prefetch) khớp 100% lúc phát thật!
  const effectiveCacheGroup = provider === "cloud" ? "cloud" : "studio";
  const cacheKey = `${effectiveCacheGroup}|${voice}|${lang}|${cleaned}`;
  const hit = memAudioCache.get(cacheKey);
  if (hit) {
    return { ok: true, cached: true, ...hit };
  }

  // Gộp chung nếu câu này đang được prefetch giữa chừng mà video vừa chạy tới đúng câu đó!
  if (inflightSynthesis.has(cacheKey)) {
    return inflightSynthesis.get(cacheKey);
  }

  const task = (async () => {
    if (provider === "gemini" || provider === "auto") {
      const { apiKeys } = await getGeminiSecret();
      if (apiKeys.length > 0) {
        try {
          const timeoutMs = isPrefetch ? PREFETCH_TTS_TIMEOUT_MS : LIVE_TTS_TIMEOUT_MS;
          const result = await runIsolatedTtsKeyPool(
            apiKeys,
            (apiKey) =>
              callGeminiTtsWithKey({
                text: cleaned,
                voiceName: voice,
                apiKey,
                timeoutMs,
              }),
            provider === "gemini" && !isPrefetch
          );
          putMemCache(cacheKey, result);
          return { ok: true, cached: false, ...result };
        } catch (gemErr) {
          if (provider === "gemini" || isPrefetch) {
            return {
              ok: false,
              code: (gemErr && gemErr.code) || "ERROR",
              error: (gemErr && gemErr.message) || "Không tạo được giọng Gemini TTS.",
            };
          }
        }
      } else if (provider === "gemini") {
        return {
          ok: false,
          code: "NO_KEY",
          error:
            "Bạn cần thêm ít nhất 1 Gemini API key để dùng giọng Gemini Studio TTS (hoặc chuyển sang Giọng Neural Tự nhiên miễn phí).",
        };
      }
    }

    if (provider === "cloud") {
      try {
        const cloudOut = await synthesizeCloudFallbackMp3(cleaned, lang);
        putMemCache(cacheKey, cloudOut);
        return { ok: true, cached: false, ...cloudOut };
      } catch (e) {
        return {
          ok: false,
          code: "CLOUD_TTS_ERR",
          error: "Không tải được âm thanh dự phòng (kiểm tra kết nối mạng).",
        };
      }
    }

    return {
      ok: false,
      useBrowserNeuralOrCloud: true,
      cleanedText: shapeVietnameseProsody(cleaned),
    };
  })();

  inflightSynthesis.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflightSynthesis.delete(cacheKey);
  }
}

export function clearDubAudioCache() {
  memAudioCache.clear();
  inflightSynthesis.clear();
  unsupportedTtsModels.clear();
  ttsKeyBlockedUntil.clear();
  resolvedGeminiTtsModel = "";
}
