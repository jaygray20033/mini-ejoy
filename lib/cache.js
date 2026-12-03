// Bộ nhớ tạm cho bản dịch (trong trang). Giới hạn số câu để không phình bộ nhớ.
// TODO: lưu lâu dài bằng chrome.storage.local / IndexedDB.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  const store = new Map();
  ME.cache = {
    get: (k) => store.get(k),
    set(k, v) {
      store.set(k, v);
      const max = (ME.config && ME.config.cacheMax) || 500;
      if (store.size > max) store.delete(store.keys().next().value);
    },
    clear: () => store.clear(),
  };
})();
