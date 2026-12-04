// Cơ sở dữ liệu từ vựng bằng IndexedDB (chạy trong service worker / trang extension).
// Đặt ở origin của extension để từ lưu trên Udemy, Coursera và YouTube nằm chung 1 sổ từ,
// không bị giới hạn dung lượng như chrome.storage.sync.
// Có fallback bộ nhớ/storage.local nếu môi trường test không có indexedDB.

const DB_NAME = "miniEjoyVocabDB";
const DB_VERSION = 1;
const STORE_NAME = "words";
const FALLBACK_KEY = "miniEjoyVocabFallbackV1";

let dbPromise = null;

export function normalizeWordKey(word) {
  return String(word || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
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
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("lemma", "lemma", { unique: false });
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

async function readFallbackMap() {
  try {
    const got = await chrome.storage.local.get(FALLBACK_KEY);
    return (got && got[FALLBACK_KEY]) || {};
  } catch (e) {
    return {};
  }
}

async function writeFallbackMap(obj) {
  await chrome.storage.local.set({ [FALLBACK_KEY]: obj });
}

export async function vocabSave(raw) {
  const key = normalizeWordKey(raw && raw.word);
  if (!key) throw new Error("Từ vựng rỗng");

  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap();
    const record = sanitizeVocabRecord(raw, map[key] || null);
    if (!record) throw new Error("Từ vựng không hợp lệ");
    map[key] = record;
    await writeFallbackMap(map);
    return record;
  }

  const existing = await reqToPromise(
    db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key)
  );
  const record = sanitizeVocabRecord(raw, existing || null);
  if (!record) throw new Error("Từ vựng không hợp lệ");

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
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
    const map = await readFallbackMap();
    delete map[key];
    await writeFallbackMap(map);
    return true;
  }

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return true;
}

export async function vocabList() {
  const db = await openDB();
  let items;
  if (!db) {
    const map = await readFallbackMap();
    items = Object.values(map);
  } else {
    items = await reqToPromise(
      db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll()
    );
  }
  return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

// Trả về danh sách các từ + dạng gốc đã lưu để content script tô màu nhanh trong phụ đề.
export async function vocabKeys() {
  const items = await vocabList();
  const words = new Set();
  for (const item of items) {
    if (item.id) words.add(item.id);
    if (item.lemma) words.add(item.lemma.toLowerCase());
  }
  return { count: items.length, keys: [...words] };
}

export async function vocabClear() {
  const db = await openDB();
  if (!db) {
    await writeFallbackMap({});
    return;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
