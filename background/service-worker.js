// Chạy nền: nhận yêu cầu từ trang (dịch, tra từ), gọi API, trả kết quả.
import { translate } from "../lib/translate.js";
import { lookup } from "../lib/dictionary.js";

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg && msg.type) {
      case "translate":
        return { ok: true, text: await translate(msg.text, msg.to || "vi") };
      case "lookup": // dùng cho popup tra từ (Phase 4)
        return { ok: true, data: await lookup(msg.word) };
      default:
        return { ok: false, error: "unknown message type" };
    }
  };
  run()
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true; // giữ kênh mở để trả lời bất đồng bộ
});
