// Chạy nền: nhận câu tiếng Anh từ trang Udemy, trả về bản dịch.

async function googleTranslate(text, to) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=" +
    encodeURIComponent(to) + "&dt=t&q=" + encodeURIComponent(text);
  const r = await fetch(url);
  if (!r.ok) throw new Error("google " + r.status);
  const d = await r.json();
  return d[0].map((x) => x[0]).join("");
}

async function myMemory(text, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) +
    "&langpair=en|" + to;
  const r = await fetch(url);
  if (!r.ok) throw new Error("mymemory " + r.status);
  const d = await r.json();
  return d.responseData.translatedText;
}

async function translate(text, to) {
  try {
    return await googleTranslate(text, to);
  } catch (e1) {
    return await myMemory(text, to); // dự phòng
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "translate") {
    translate(msg.text, msg.to || "vi")
      .then((t) => sendResponse({ ok: true, text: t }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true; // giữ kênh mở để trả lời bất đồng bộ
  }
});
