// Cache bản dịch lâu dài trong service worker.
// - Lưu 1 object trong chrome.storage.local, ghi debounce để giảm I/O.
// - Giới hạn số mục; khi vượt thì xoá các mục cũ nhất.
// - Nếu storage đầy: xoá bớt một nửa rồi thử lại.

const STORAGE_KEY = "miniEjoyTranslateCacheV1";
const MAX_ENTRIES = 3000;
const FLUSH_DELAY_MS = 800;

let map = null;
let loadPromise = null;
let dirty = false;
let flushTimer = 0;
let flushing = null;

function trim() {
  if (!map || map.size <= MAX_ENTRIES) return;
  const entries = [...map.entries()].sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
  const remove = map.size - MAX_ENTRIES;
  for (let i = 0; i < remove; i++) map.delete(entries[i][0]);
}

async function writeAll() {
  const payload = { version: 1, updatedAt: Date.now(), entries: Object.fromEntries(map) };
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: payload });
  } catch (e) {
    // Hết quota: bỏ nửa số mục cũ rồi thử lại một lần.
    const entries = [...map.entries()].sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
    for (let i = 0; i < Math.ceil(entries.length / 2); i++) map.delete(entries[i][0]);
    try {
      await chrome.storage.local.set({
        [STORAGE_KEY]: { version: 1, updatedAt: Date.now(), entries: Object.fromEntries(map) },
      });
    } catch (e2) {
      // Bỏ qua: lần sau ghi lại.
    }
  }
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = 0;
    if (!dirty || !map) return;
    dirty = false;
    flushing = writeAll().finally(() => {
      flushing = null;
    });
  }, FLUSH_DELAY_MS);
}

async function load() {
  if (map) return map;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const got = await chrome.storage.local.get(STORAGE_KEY);
        const raw = got && got[STORAGE_KEY];
        map = new Map();
        if (raw && raw.entries && typeof raw.entries === "object") {
          for (const [key, value] of Object.entries(raw.entries)) {
            if (value && typeof value.v === "string") {
              map.set(key, { v: value.v, t: Number(value.t) || 0 });
            }
          }
        }
        trim();
      } catch (e) {
        map = new Map();
      }
      return map;
    })();
  }
  return loadPromise;
}

export async function cacheGet(key) {
  const m = await load();
  const entry = m.get(key);
  return entry ? entry.v : null;
}

export async function cacheSet(key, value) {
  if (!key || !value) return;
  const m = await load();
  m.set(key, { v: String(value), t: Date.now() });
  trim();
  scheduleFlush();
}

export async function cacheClear() {
  await load();
  map.clear();
  dirty = false;
  clearTimeout(flushTimer);
  flushTimer = 0;
  try {
    await chrome.storage.local.remove(STORAGE_KEY);
  } catch (e) {
    /* ignore */
  }
}

export async function cacheStats() {
  const m = await load();
  let bytes = 0;
  try {
    bytes = await chrome.storage.local.getBytesInUse(STORAGE_KEY);
  } catch (e) {
    /* ignore */
  }
  return { count: m.size, max: MAX_ENTRIES, bytes };
}

// Cho phép flush ngay khi service worker sắp bị dừng (nếu Chrome hỗ trợ).
self.addEventListener("suspend", () => {
  if (dirty && map) writeAll();
});
