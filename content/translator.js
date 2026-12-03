// Hàng đợi dịch phía content script.
// - Gộp các câu trùng nhau (đang chờ thì không gửi lại)
// - Giới hạn số request đồng thời để không bị API chặn
// - Có timeout để phụ đề không bị treo ở "…" mãi
(() => {
  const ME = window.MiniEjoy;
  const MAX_CONCURRENT = 2;
  const TIMEOUT_MS = 12000;

  const pending = new Map(); // text -> Promise<string|null>
  const queue = [];
  let active = 0;

  function send(text) {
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
          { type: "translate", text, to: ME.config.targetLang },
          (res) => {
            if (chrome.runtime.lastError) return finish(null);
            if (res && res.ok && typeof res.text === "string") {
              ME.cache.set(text, res.text);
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
      send(job.text).then((result) => {
        active--;
        pending.delete(job.text);
        job.resolve(result);
        pump();
      });
    }
  }

  function peek(text) {
    return ME.cache.get(text);
  }

  function request(text) {
    const value = String(text || "").trim();
    if (!value) return Promise.resolve("");
    const cached = peek(value);
    if (cached) return Promise.resolve(cached);
    if (pending.has(value)) return pending.get(value);

    const promise = new Promise((resolve) => {
      queue.push({ text: value, resolve });
      pump();
    });
    pending.set(value, promise);
    return promise;
  }

  function prefetch(texts) {
    if (!Array.isArray(texts)) return;
    // Tránh dồn hàng đợi vô hạn khi video bị tua liên tục.
    if (pending.size > 30) return;
    for (const text of texts) {
      const value = String(text || "").trim();
      if (!value || pending.has(value) || peek(value)) continue;
      request(value);
    }
  }

  // Khi đổi bài: bỏ các câu còn trong hàng đợi, trả null cho ai đang chờ.
  function cancelPending() {
    const jobs = queue.splice(0);
    jobs.forEach((job) => {
      pending.delete(job.text);
      job.resolve(null);
    });
  }

  ME.translator = { peek, request, prefetch, cancelPending };
})();
