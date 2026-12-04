// Cơ sở dữ liệu từ vựng & câu đánh dấu (Bookmark) bằng IndexedDB (chạy trong service worker).
// Đặt ở origin của extension để dữ liệu lưu trên Udemy, Coursera và YouTube nằm chung 1 nơi,
// không bị giới hạn dung lượng như chrome.storage.sync.
// Có fallback sang chrome.storage.local nếu môi trường test không có indexedDB.

const DB_NAME = "miniEjoyVocabDB";
const DB_VERSION = 2;
const STORE_WORDS = "words";
const STORE_BOOKMARKS = "bookmarks";
const FALLBACK_WORDS_KEY = "miniEjoyVocabFallbackV1";
const FALLBACK_BOOKMARKS_KEY = "miniEjoyBookmarksFallbackV1";

let dbPromise = null;

export function normalizeWordKey(word) {
  return String(word || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function normalizeBookmarkKey(sentenceEn, courseUrl = "") {
  const cleanText = String(sentenceEn || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!cleanText) return "";
  let baseUrl = String(courseUrl || "").trim();
  try {
    const u = new URL(baseUrl);
    u.searchParams.delete("t");
    u.hash = "";
    baseUrl = `${u.hostname}${u.pathname}${u.search}`.toLowerCase();
  } catch (e) {
    baseUrl = baseUrl.toLowerCase();
  }
  return `${baseUrl}|${cleanText}`;
}

export function sanitizeVocabRecord(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const word = String(raw.word || "")
    .replace(/\s+/g, " ")
    .trim();
  const id = normalizeWordKey(word);
  if (!id || word.length > 160) return null;

  const now = Date.now();
  const lemma = String(raw.lemma || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  return {
    id,
    word,
    lemma: lemma || (existing && existing.lemma) || "",
    ipa: String(raw.ipa || (existing && existing.ipa) || "").trim(),
    pos: String(raw.pos || (existing && existing.pos) || "").trim(),
    audio: String(raw.audio || (existing && existing.audio) || "").trim(),
    meaning_vi: String(raw.meaning_vi || (existing && existing.meaning_vi) || "").trim(),
    definition_en: String(
      raw.definition_en || (existing && existing.definition_en) || ""
    ).trim(),
    example_en: String(raw.example_en || (existing && existing.example_en) || "").trim(),
    sentence_en: String(
      raw.sentence_en || (existing && existing.sentence_en) || ""
    ).trim(),
    sentence_vi: String(
      raw.sentence_vi || (existing && existing.sentence_vi) || ""
    ).trim(),
    courseUrl: String(raw.courseUrl || (existing && existing.courseUrl) || "").trim(),
    courseTitle: String(
      raw.courseTitle || (existing && existing.courseTitle) || ""
    ).trim(),
    lectureTitle: String(
      raw.lectureTitle || (existing && existing.lectureTitle) || ""
    ).trim(),
    timestamp:
      raw.timestamp != null && Number.isFinite(Number(raw.timestamp))
        ? Math.max(0, Math.round(Number(raw.timestamp)))
        : existing && existing.timestamp != null
        ? existing.timestamp
        : 0,
    createdAt: (existing && existing.createdAt) || Number(raw.createdAt) || now,
    updatedAt: now,
  };
}

export function sanitizeBookmarkRecord(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const sentenceEn = String(raw.sentence_en || "")
    .replace(/\s+/g, " ")
    .trim();
  const courseUrl = String(raw.courseUrl || (existing && existing.courseUrl) || "").trim();
  const id = String(raw.id || "").trim() || normalizeBookmarkKey(sentenceEn, courseUrl);
  if (!sentenceEn || !id) return null;

  const now = Date.now();
  return {
    id,
    sentence_en: sentenceEn,
    sentence_vi: String(raw.sentence_vi || (existing && existing.sentence_vi) || "").trim(),
    note: String(raw.note || (existing && existing.note) || "").trim(),
    courseUrl,
    courseTitle: String(
      raw.courseTitle || (existing && existing.courseTitle) || ""
    ).trim(),
    lectureTitle: String(
      raw.lectureTitle || (existing && existing.lectureTitle) || ""
    ).trim(),
    timestamp:
      raw.timestamp != null && Number.isFinite(Number(raw.timestamp))
        ? Math.max(0, Math.round(Number(raw.timestamp)))
        : existing && existing.timestamp != null
        ? existing.timestamp
        : 0,
    createdAt: (existing && existing.createdAt) || Number(raw.createdAt) || now,
    updatedAt: now,
  };
}

function hasIndexedDB() {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDB() {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORDS)) {
        const store = db.createObjectStore(STORE_WORDS, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("lemma", "lemma", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
        const bStore = db.createObjectStore(STORE_BOOKMARKS, { keyPath: "id" });
        bStore.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("Không mở được IndexedDB"));
    };
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readFallbackMap(storageKey) {
  try {
    const got = await chrome.storage.local.get(storageKey);
    return (got && got[storageKey]) || {};
  } catch (e) {
    return {};
  }
}

async function writeFallbackMap(storageKey, obj) {
  await chrome.storage.local.set({ [storageKey]: obj });
}

// --- Từ vựng ---
export async function vocabSave(raw) {
  const key = normalizeWordKey(raw && raw.word);
  if (!key) throw new Error("Từ vựng rỗng");

  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_WORDS_KEY);
    const record = sanitizeVocabRecord(raw, map[key] || null);
    if (!record) throw new Error("Từ vựng không hợp lệ");
    map[key] = record;
    await writeFallbackMap(FALLBACK_WORDS_KEY, map);
    return record;
  }

  const existing = await reqToPromise(
    db.transaction(STORE_WORDS, "readonly").objectStore(STORE_WORDS).get(key)
  );
  const record = sanitizeVocabRecord(raw, existing || null);
  if (!record) throw new Error("Từ vựng không hợp lệ");

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORDS, "readwrite");
    tx.objectStore(STORE_WORDS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return record;
}

export async function vocabRemove(wordOrId) {
  const key = normalizeWordKey(wordOrId);
  if (!key) return false;

  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_WORDS_KEY);
    delete map[key];
    await writeFallbackMap(FALLBACK_WORDS_KEY, map);
    return true;
  }

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORDS, "readwrite");
    tx.objectStore(STORE_WORDS).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return true;
}

export async function vocabList() {
  const db = await openDB();
  let items;
  if (!db) {
    const map = await readFallbackMap(FALLBACK_WORDS_KEY);
    items = Object.values(map);
  } else {
    items = await reqToPromise(
      db.transaction(STORE_WORDS, "readonly").objectStore(STORE_WORDS).getAll()
    );
  }
  return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function vocabKeys() {
  const [items, bItems] = await Promise.all([vocabList(), bookmarkList()]);
  const words = new Set();
  for (const item of items) {
    if (item.id) words.add(item.id);
    if (item.lemma) words.add(item.lemma.toLowerCase());
  }
  return {
    count: items.length,
    bookmarkCount: bItems.length,
    keys: [...words],
    bookmarkIds: bItems.map((b) => b.id),
  };
}

export async function vocabClear() {
  const db = await openDB();
  if (!db) {
    await writeFallbackMap(FALLBACK_WORDS_KEY, {});
    return;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORDS, "readwrite");
    tx.objectStore(STORE_WORDS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Bookmark câu phụ đề ---
export async function bookmarkSave(raw) {
  const id = normalizeBookmarkKey(raw && raw.sentence_en, raw && raw.courseUrl);
  if (!id) throw new Error("Câu bookmark rỗng");

  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_BOOKMARKS_KEY);
    const record = sanitizeBookmarkRecord({ ...raw, id }, map[id] || null);
    if (!record) throw new Error("Bookmark không hợp lệ");
    map[id] = record;
    await writeFallbackMap(FALLBACK_BOOKMARKS_KEY, map);
    return record;
  }

  const existing = await reqToPromise(
    db.transaction(STORE_BOOKMARKS, "readonly").objectStore(STORE_BOOKMARKS).get(id)
  );
  const record = sanitizeBookmarkRecord({ ...raw, id }, existing || null);
  if (!record) throw new Error("Bookmark không hợp lệ");

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    tx.objectStore(STORE_BOOKMARKS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return record;
}

export async function bookmarkRemove({ id, sentence_en, courseUrl } = {}) {
  const key = String(id || "").trim() || normalizeBookmarkKey(sentence_en, courseUrl);
  if (!key) return false;

  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_BOOKMARKS_KEY);
    delete map[key];
    await writeFallbackMap(FALLBACK_BOOKMARKS_KEY, map);
    return true;
  }

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    tx.objectStore(STORE_BOOKMARKS).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return true;
}

export async function bookmarkList() {
  const db = await openDB();
  let items;
  if (!db) {
    const map = await readFallbackMap(FALLBACK_BOOKMARKS_KEY);
    items = Object.values(map);
  } else {
    items = await reqToPromise(
      db.transaction(STORE_BOOKMARKS, "readonly").objectStore(STORE_BOOKMARKS).getAll()
    );
  }
  return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
