// Chạy nền: nhận yêu cầu từ trang (dịch, tra từ, fetch VTT), gọi API, trả kết quả.
import { translate } from "../lib/translate.js";
import { lookup } from "../lib/dictionary.js";
import { cacheClear, cacheStats } from "../lib/translate-cache.js";

async function fetchText(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error("URL không hợp lệ");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const r = await fetch(url, { credentials: "include", signal: controller.signal });
    if (!r.ok) throw new Error("fetch " + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg && msg.type) {
      case "translate": {
        const result = await translate(msg.text, {
          from: msg.from || "en",
          to: msg.to || "vi",
          engine: msg.engine || "auto",
        });
        return { ok: true, ...result };
      }
      case "lookup": // dùng cho popup tra từ (Phase 4)
        return { ok: true, data: await lookup(msg.word) };
      case "fetch-vtt": // dự phòng 4B: tải file phụ đề (tránh CORS)
        return { ok: true, text: await fetchText(msg.url) };
      case "cache-stats":
        return { ok: true, ...(await cacheStats()) };
      case "clear-translate-cache":
        await cacheClear();
        return { ok: true };
      case "ping":
        return { ok: true, version: chrome.runtime.getManifest().version };
      default:
        return { ok: false, error: "unknown message type" };
    }
  };
  run()
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true; // giữ kênh mở để trả lời bất đồng bộ
});
