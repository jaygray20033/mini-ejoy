// Hàng đợi dịch phía content script.
// - Gộp các câu trùng nhau (đang chờ thì không gửi lại)
// - Giới hạn số request đồng thời để không bị API chặn
// - Hỗ trợ dịch theo lô (translate-batch) cho prefetch 8–12 câu & Gemini có ngữ cảnh
// - Tự vô hiệu hoá cache trong trang khi người dùng cập nhật Glossary hoặc đổi engine/model
(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.translator) return;
  const MAX_CONCURRENT = 4;
  const TIMEOUT_MS = 20000;
  const BATCH_TIMEOUT_MS = 28000;
  const GLOSSARY_KEY = "miniEjoyGlossaryV1";

  const pending = new Map(); // cacheKey -> Promise<string|null> (chỉ cho câu đơn trực tiếp)
  const batchKeysInFlight = new Set(); // tách riêng với pending để prefetch lô 12 câu KHÔNG bao giờ chặn câu đang phát!
  const queue = [];
  const glossaryListeners = new Set();
  let active = 0;
  let batchInFlight = false;
  let glossaryRev = 0;

  // Khi người dùng thêm/xoá thuật ngữ trong Options hoặc bấm "Đừng dịch từ này" trên popup,
  // tăng glossaryRev để bỏ qua cache trang cũ và báo engine dịch lại câu đang hiện.
  try {
    if (chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[GLOSSARY_KEY]) {
          invalidateCache();
          for (const fn of glossaryListeners) {
            try {
              fn();
            } catch (e) {
              /* bỏ qua */
            }
          }
        }
      });
    }
  } catch (e) {
    /* bỏ qua */
  }

  function effectiveFromLang(sampleText = "") {
    if (ME.engine && ME.engine.getEffectiveSourceLang) {
      return ME.engine.getEffectiveSourceLang(sampleText);
    }
    const raw = (ME.config && ME.config.sourceLang) || "en";
    if (window.MiniEjoyLangs && window.MiniEjoyLangs.toTranslateLangCode) {
      return window.MiniEjoyLangs.toTranslateLangCode(raw, false);
    }
    return raw;
  }

  function effectiveToLang() {
    const raw = (ME.config && ME.config.targetLang) || "vi";
    if (window.MiniEjoyLangs && window.MiniEjoyLangs.toTranslateLangCode) {
      return window.MiniEjoyLangs.toTranslateLangCode(raw, true);
    }
    return raw;
  }

  function currentPayloadOptions(context, sampleText = "") {
    const baseCtx = context || (ME.util && ME.util.getPageContext ? ME.util.getPageContext() : {});
    return {
      from: effectiveFromLang(sampleText),
      to: effectiveToLang(),
      engine: ME.config.translateEngine || "auto",
      geminiModel: ME.config.geminiModel || "gemini-2.5-flash",
      openrouterModel: ME.config.openrouterModel || "openrouter/free",
      protectProperNouns: !!ME.config.protectProperNouns,
      context: ME.config.dubbingEnabled ? { ...baseCtx, spokenMode: true } : baseCtx,
    };
  }

  function cacheKey(text) {
    const from = effectiveFromLang(text);
    const to = effectiveToLang();
    const engine = ME.config.translateEngine || "auto";
    const model =
      engine === "openrouter"
        ? ME.config.openrouterModel || ""
        : engine === "gemini" || engine === "auto"
          ? `${ME.config.geminiModel || ""}:${ME.config.openrouterModel || ""}`
          : "";
    const pn = ME.config.protectProperNouns ? "1" : "0";
    return `${from}|${to}|${engine}|${model}|${pn}|g${glossaryRev}|${text}`;
  }

  function invalidateCache() {
    glossaryRev++;
    if (ME.cache && ME.cache.clear) ME.cache.clear();
  }

  function sendSingle(text, key, context) {
    const opts = currentPayloadOptions(context, text);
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
            liveSubtitle: true,
            ...opts,
          },
          (res) => {
            if (chrome.runtime.lastError) return finish(null);
            if (res && res.ok && typeof res.text === "string") {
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
      sendSingle(job.text, job.key, job.context).then((result) => {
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

  function request(text, context) {
    const value = String(text || "").trim();
    if (!value) return Promise.resolve("");
    const key = cacheKey(value);
    const cached = ME.cache.get(key);
    if (cached) return Promise.resolve(cached);
    if (pending.has(key)) return pending.get(key);

    const promise = new Promise((resolve) => {
      // Đưa câu đang phát hiện tại lên ĐẦU hàng đợi (LIFO) và tự cắt bỏ các câu cũ đã trôi qua quá 2 nhịp
      // để không làm kẹt 4 luồng xử lý và không đốt oan quota RPM của Gemini / OpenRouter!
      queue.unshift({ text: value, key, context, resolve });
      while (queue.length > 2) {
        const stale = queue.pop();
        if (stale) {
          pending.delete(stale.key);
          stale.resolve(null);
        }
      }
      pump();
    });
    pending.set(key, promise);
    return promise;
  }

  // Dịch trước theo lô (8–12 câu một lần qua service worker translate-batch).
  // Tách riêng batchKeysInFlight khỏi pending để nếu video chạm tới câu đang nằm trong lô chậm,
  // request() trực tiếp vẫn bắn câu đơn về ngay tức thì (~150 ms) thay vì chờ cả lô 12 câu!
  function prefetchBatch(texts, context) {
    if (!Array.isArray(texts) || !texts.length) return Promise.resolve();
    if (batchInFlight || pending.size > 30) return Promise.resolve();

    const unique = [];
    const keys = [];
    for (const raw of texts) {
      const val = String(raw || "").trim();
      if (!val) continue;
      const k = cacheKey(val);
      if (ME.cache.get(k) || pending.has(k) || batchKeysInFlight.has(k) || keys.includes(k)) {
        continue;
      }
      unique.push(val);
      keys.push(k);
      if (unique.length >= 12) break;
    }

    if (!unique.length) return Promise.resolve();

    const opts = currentPayloadOptions(context);
    batchInFlight = true;
    keys.forEach((k) => batchKeysInFlight.add(k));

    return new Promise((done) => {
      let settled = false;
      const finishAll = (items) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        batchInFlight = false;
        for (let i = 0; i < unique.length; i++) {
          batchKeysInFlight.delete(keys[i]);
          const item = items && items[i];
          const tr = item && typeof item.translated === "string" && item.translated ? item.translated : null;
          if (tr) ME.cache.set(keys[i], tr);
        }
        done();
      };

      const timer = setTimeout(() => finishAll(null), BATCH_TIMEOUT_MS);

      try {
        chrome.runtime.sendMessage(
          {
            type: "translate-batch",
            texts: unique,
            ...opts,
          },
          (res) => {
            if (chrome.runtime.lastError || !res || !res.ok || !Array.isArray(res.items)) {
              return finishAll(null);
            }
            finishAll(res.items);
          }
        );
      } catch (e) {
        finishAll(null);
      }
    });
  }

  function prefetch(texts, context) {
    return prefetchBatch(texts, context);
  }

  function cancelPending() {
    const jobs = queue.splice(0);
    jobs.forEach((job) => {
      pending.delete(job.key);
      job.resolve(null);
    });
  }

  function subscribeGlossaryChange(fn) {
    glossaryListeners.add(fn);
    return () => glossaryListeners.delete(fn);
  }

  ME.translator = {
    peek,
    request,
    prefetch,
    prefetchBatch,
    cancelPending,
    invalidateCache,
    subscribeGlossaryChange,
  };
})();
