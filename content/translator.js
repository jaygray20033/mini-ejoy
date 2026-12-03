// Hàng đợi dịch phía content script.
// - Gộp các câu trùng nhau (đang chờ thì không gửi lại)
// - Giới hạn số request đồng thời để không bị API chặn
// - Có timeout để phụ đề không bị treo ở "…" mãi
// - Cache trong trang theo (text, from, to, engine); cache lâu dài ở service worker
(() => {
  const ME = window.MiniEjoy;
  const MAX_CONCURRENT = 2;
  const TIMEOUT_MS = 12000;

  const pending = new Map(); // cacheKey -> Promise<string|null>
  const queue = [];
  let active = 0;

  function cacheKey(text) {
    const from = "en";
    const to = ME.config.targetLang || "vi";
    const engine = ME.config.translateEngine || "auto";
    return `${from}|${to}|${engine}|${text}`;
  }

  function send(text, key) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), TIMEOUT_MS);

      try {
        chrome.runtime.sendMessage(
          {
            type: "translate",
            text,
            from: "en",
            to: ME.config.targetLang || "vi",
            engine: ME.config.translateEngine || "auto",
          },
          (res) => {
            if (chrome.runtime.lastError) return finish(null);
            if (res && res.ok && typeof res.text === "string") {
              // Dùng key lúc gửi (engine/ngôn ngữ có thể đã đổi trong lúc chờ).
              ME.cache.set(key, res.text);
              return finish(res.text);
            }
            finish(null);
          }
        );
      } catch (e) {
        finish(null);
      }
    });
  }

  function pump() {
    while (active < MAX_CONCURRENT && queue.length) {
      const job = queue.shift();
      active++;
      send(job.text, job.key).then((result) => {
        active--;
        pending.delete(job.key);
        job.resolve(result);
        pump();
      });
    }
  }

  function peek(text) {
    const value = String(text || "").trim();
    return value ? ME.cache.get(cacheKey(value)) : undefined;
  }

  function request(text) {
    const value = String(text || "").trim();
    if (!value) return Promise.resolve("");
    const key = cacheKey(value);
    const cached = ME.cache.get(key);
    if (cached) return Promise.resolve(cached);
    if (pending.has(key)) return pending.get(key);

    const promise = new Promise((resolve) => {
      queue.push({ text: value, key, resolve });
      pump();
    });
    pending.set(key, promise);
    return promise;
  }

  function prefetch(texts) {
    if (!Array.isArray(texts)) return;
    // Tránh dồn hàng đợi vô hạn khi video bị tua liên tục.
    if (pending.size > 30) return;
    for (const text of texts) {
      const value = String(text || "").trim();
      if (!value) continue;
      const key = cacheKey(value);
      if (pending.has(key) || ME.cache.get(key)) continue;
      request(value);
    }
  }

  // Khi đổi bài: bỏ các câu còn trong hàng đợi, trả null cho ai đang chờ.
  function cancelPending() {
    const jobs = queue.splice(0);
    jobs.forEach((job) => {
      pending.delete(job.key);
      job.resolve(null);
    });
  }

  ME.translator = { peek, request, prefetch, cancelPending };
})();
