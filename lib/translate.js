// Lớp dịch: thử lần lượt nhiều nguồn, nguồn nào lỗi thì chuyển nguồn kế tiếp.
// TODO (Phase 6): thêm engine Gemini (người dùng tự nhập key ở trang Options).

async function googleGtx(text, to) {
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

const ENGINES = [googleGtx, myMemory];

export async function translate(text, to = "vi") {
  let lastError;
  for (const engine of ENGINES) {
    try {
      return await engine(text, to);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
