// Cache bản dịch trong bộ nhớ trang. Giới hạn số câu để không phình bộ nhớ.
// Cache lâu dài (qua reload) nằm ở service worker: lib/translate-cache.js.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  const store = new Map();

  function trim() {
    const max = (ME.config && ME.config.cacheMax) || 500;
    while (store.size > max) store.delete(store.keys().next().value);
  }

  ME.cache = {
    get: (k) => store.get(k),
    has: (k) => store.has(k),
    set(k, v) {
      if (!k || typeof v !== "string") return;
      store.set(k, v);
      trim();
    },
    clear: () => store.clear(),
    size: () => store.size,
  };
})();
