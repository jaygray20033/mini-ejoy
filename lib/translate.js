// Lớp dịch: thử lần lượt nhiều nguồn, nguồn nào lỗi thì chuyển nguồn kế tiếp.
// Nguồn vừa lỗi (429/timeout...) sẽ bị "nghỉ" vài phút để không gọi lại liên tục.
// TODO (Phase 6): thêm engine Gemini (người dùng tự nhập key ở trang Options).

const REQUEST_TIMEOUT_MS = 10000;
const COOLDOWN_MS = 5 * 60 * 1000;
const blockedUntil = new Map(); // tên engine -> timestamp

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function googleGtx(text, to) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=" +
    encodeURIComponent(to) + "&dt=t&q=" + encodeURIComponent(text);
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error("google " + r.status);
  const d = await r.json();
  return d[0].map((x) => x[0]).join("");
}

async function myMemory(text, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) +
    "&langpair=en|" + to;
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error("mymemory " + r.status);
  const d = await r.json();
  if (d.responseStatus && Number(d.responseStatus) >= 400) {
    throw new Error("mymemory " + d.responseStatus);
  }
  return d.responseData.translatedText;
}

const ENGINES = [
  { name: "google", run: googleGtx },
  { name: "mymemory", run: myMemory },
];

export async function translate(text, to = "vi") {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (!value) return "";

  let lastError;
  for (const engine of ENGINES) {
    const until = blockedUntil.get(engine.name) || 0;
    if (Date.now() < until) continue;
    try {
      const result = await engine.run(value, to);
      if (result) return result;
      throw new Error(engine.name + " trả về rỗng");
    } catch (e) {
      lastError = e;
      blockedUntil.set(engine.name, Date.now() + COOLDOWN_MS);
    }
  }
  throw lastError || new Error("Không có engine dịch khả dụng");
}
