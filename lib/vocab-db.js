// Cơ sở dữ liệu từ vựng, ôn tập lặp lại ngắt quãng (Leitner SRS), Bookmark câu & Sao lưu JSON.
// Chạy trong service worker (origin của extension) để dùng chung dữ liệu giữa Udemy, Coursera và YouTube.
// Có fallback sang chrome.storage.local nếu môi trường test không có indexedDB.

import { getGlossary, saveGlossary } from "./glossary.js";

const DB_NAME = "miniEjoyVocabDB";
const DB_VERSION = 2;
const STORE_WORDS = "words";
const STORE_BOOKMARKS = "bookmarks";
const FALLBACK_WORDS_KEY = "miniEjoyVocabFallbackV1";
const FALLBACK_BOOKMARKS_KEY = "miniEjoyBookmarksFallbackV1";
const STUDY_LOG_KEY = "miniEjoyStudyLogV1";
const SETTINGS_KEY = "miniEjoySettingsV1";

const DAY_MS = 24 * 60 * 60 * 1000;
// Chuỗi khoảng cách ôn tập kiểu Leitner (ngày): Hộp 1 -> 1 ngày, Hộp 2 -> 3 ngày, Hộp 3 -> 7 ngày, Hộp 4 -> 14 ngày.
export const LEITNER_INTERVAL_DAYS = [0, 1, 3, 7, 14];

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

export function localDateKey(ts = Date.now()) {
  const d = new Date(Number(ts) || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function readStudyLog() {
  try {
    const got = await chrome.storage.local.get(STUDY_LOG_KEY);
    const raw = got && got[STUDY_LOG_KEY];
    return raw && raw.days && typeof raw.days === "object" ? raw : { days: {} };
  } catch (e) {
    return { days: {} };
  }
}

async function recordStudyActivity(field = "added", delta = 1, ts = Date.now()) {
  try {
    const log = await readStudyLog();
    const key = localDateKey(ts);
    const cur = log.days[key] || { added: 0, reviewed: 0 };
    cur[field] = Math.max(0, (Number(cur[field]) || 0) + delta);
    log.days[key] = cur;
    await chrome.storage.local.set({ [STUDY_LOG_KEY]: log });
  } catch (e) {
    /* bỏ qua */
  }
}

function clampBox(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(LEITNER_INTERVAL_DAYS.length - 1, Math.round(n)));
}

export function sanitizeVocabRecord(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const word = String(raw.word != null ? raw.word : (existing && existing.word) || "")
    .replace(/\s+/g, " ")
    .trim();
  const id = normalizeWordKey(word);
  if (!id || word.length > 160) return null;

  const now = Date.now();
  const lemma = String(
    raw.lemma != null ? raw.lemma : (existing && existing.lemma) || ""
  )
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  const pickStr = (key) =>
    raw[key] != null
      ? String(raw[key]).trim()
      : String((existing && existing[key]) || "").trim();

  const createdAt = (existing && existing.createdAt) || Number(raw.createdAt) || now;
  const box =
    raw.box != null
      ? clampBox(raw.box)
      : existing && existing.box != null
      ? clampBox(existing.box)
      : 0;
  const nextReviewAt =
    raw.nextReviewAt != null && Number.isFinite(Number(raw.nextReviewAt))
      ? Number(raw.nextReviewAt)
      : existing && Number.isFinite(Number(existing.nextReviewAt))
      ? Number(existing.nextReviewAt)
      : createdAt;

  return {
    id,
    word,
    lemma,
    ipa: pickStr("ipa"),
    pos: pickStr("pos"),
    audio: pickStr("audio"),
    meaning_vi: pickStr("meaning_vi"),
    definition_en: pickStr("definition_en"),
    example_en: pickStr("example_en"),
    sentence_en: pickStr("sentence_en"),
    sentence_vi: pickStr("sentence_vi"),
    courseUrl: pickStr("courseUrl"),
    courseTitle: pickStr("courseTitle"),
    lectureTitle: pickStr("lectureTitle"),
    timestamp:
      raw.timestamp != null && Number.isFinite(Number(raw.timestamp))
        ? Math.max(0, Math.round(Number(raw.timestamp)))
        : existing && existing.timestamp != null
        ? existing.timestamp
        : 0,
    box,
    nextReviewAt,
    lastReviewedAt:
      raw.lastReviewedAt != null
        ? Number(raw.lastReviewedAt) || 0
        : (existing && Number(existing.lastReviewedAt)) || 0,
    reviewCount:
      raw.reviewCount != null
        ? Math.max(0, Math.round(Number(raw.reviewCount) || 0))
        : (existing && Number(existing.reviewCount)) || 0,
    lapseCount:
      raw.lapseCount != null
        ? Math.max(0, Math.round(Number(raw.lapseCount) || 0))
        : (existing && Number(existing.lapseCount)) || 0,
    createdAt,
    updatedAt: now,
  };
}

export function sanitizeBookmarkRecord(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const sentenceEn = String(
    raw.sentence_en != null ? raw.sentence_en : (existing && existing.sentence_en) || ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const courseUrl = String(
    raw.courseUrl != null ? raw.courseUrl : (existing && existing.courseUrl) || ""
  ).trim();
  const id = String(raw.id || "").trim() || normalizeBookmarkKey(sentenceEn, courseUrl);
  if (!sentenceEn || !id) return null;

  const now = Date.now();
  return {
    id,
    sentence_en: sentenceEn,
    sentence_vi: String(
      raw.sentence_vi != null ? raw.sentence_vi : (existing && existing.sentence_vi) || ""
    ).trim(),
    note: String(raw.note != null ? raw.note : (existing && existing.note) || "").trim(),
    courseUrl,
    courseTitle: String(
      raw.courseTitle != null ? raw.courseTitle : (existing && existing.courseTitle) || ""
    ).trim(),
    lectureTitle: String(
      raw.lectureTitle != null
        ? raw.lectureTitle
        : (existing && existing.lectureTitle) || ""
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

async function getWordById(id) {
  const key = normalizeWordKey(id);
  if (!key) return null;
  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_WORDS_KEY);
    return map[key] || null;
  }
  return (
    (await reqToPromise(
      db.transaction(STORE_WORDS, "readonly").objectStore(STORE_WORDS).get(key)
    )) || null
  );
}

async function putWordRecord(record) {
  const db = await openDB();
  if (!db) {
    const map = await readFallbackMap(FALLBACK_WORDS_KEY);
    map[record.id] = record;
    await writeFallbackMap(FALLBACK_WORDS_KEY, map);
    return record;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORDS, "readwrite");
    tx.objectStore(STORE_WORDS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return record;
}

// --- Từ vựng CRUD ---
export async function vocabSave(raw) {
  const key = normalizeWordKey(raw && raw.word);
  if (!key) throw new Error("Từ vựng rỗng");

  const existing = await getWordById(key);
  const record = sanitizeVocabRecord(raw, existing);
  if (!record) throw new Error("Từ vựng không hợp lệ");

  await putWordRecord(record);
  if (!existing) {
    await recordStudyActivity("added", 1);
  }
  return record;
}

// Chỉnh sửa từ đã lưu (nếu người dùng sửa luôn chữ 'word' làm đổi id thì xoá bản ghi cũ).
export async function vocabUpdate(originalId, patch) {
  const oldKey = normalizeWordKey(originalId);
  const existing = oldKey ? await getWordById(oldKey) : null;
  if (!existing) throw new Error("Không tìm thấy từ cần sửa");

  const record = sanitizeVocabRecord({ ...existing, ...patch }, existing);
  if (!record) throw new Error("Dữ liệu cập nhật không hợp lệ");

  if (record.id !== oldKey) {
    await vocabRemove(oldKey);
  }
  return putWordRecord(record);
}

// Đánh giá kết quả ôn tập Flashcard theo thuật toán Leitner (1 -> 3 -> 7 -> 14 ngày):
// - grade = "again" (Quên)  : lùi về Hộp 1 (ôn lại sau 1 ngày), tăng lapseCount
// - grade = "hard"  (Khó)   : giữ nguyên hộp hiện tại (tối thiểu Hộp 1 = 1 ngày)
// - grade = "good"  (Nhớ)   : tăng +1 hộp (1 -> 3 -> 7 -> 14 ngày)
// - grade = "easy"  (Rất dễ): nhảy +2 hộp (tối đa Hộp 4 = 14 ngày)
export function computeLeitnerNext(currentBox, grade, now = Date.now()) {
  const cur = clampBox(currentBox);
  const maxBox = LEITNER_INTERVAL_DAYS.length - 1; // 4 (14 ngày)
  let nextBox;
  let lapsed = false;

  switch (grade) {
    case "again":
      nextBox = 1;
      lapsed = true;
      break;
    case "hard":
      nextBox = Math.max(1, cur);
      break;
    case "easy":
      nextBox = Math.min(maxBox, Math.max(2, cur + 2));
      break;
    case "good":
    default:
      nextBox = Math.min(maxBox, cur + 1);
      break;
  }

  const intervalDays = LEITNER_INTERVAL_DAYS[nextBox] || 1;
  return {
    box: nextBox,
    intervalDays,
    nextReviewAt: now + intervalDays * DAY_MS,
    lapsed,
  };
}

export async function vocabReview({ id, grade = "good", now = Date.now() } = {}) {
  const existing = await getWordById(id);
  if (!existing) throw new Error("Không tìm thấy từ vựng để cập nhật SRS");

  const step = computeLeitnerNext(existing.box, grade, now);
  const updated = sanitizeVocabRecord(
    {
      ...existing,
      box: step.box,
      nextReviewAt: step.nextReviewAt,
      lastReviewedAt: now,
      reviewCount: (Number(existing.reviewCount) || 0) + 1,
      lapseCount: (Number(existing.lapseCount) || 0) + (step.lapsed ? 1 : 0),
    },
    existing
  );

  await putWordRecord(updated);
  await recordStudyActivity("reviewed", 1, now);
  return { item: updated, intervalDays: step.intervalDays };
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
  return (items || [])
    .map((it) => sanitizeVocabRecord(it, it))
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function vocabKeys() {
  const [items, bItems] = await Promise.all([vocabList(), bookmarkList()]);
  const words = new Set();
  const now = Date.now();
  let dueCount = 0;

  for (const item of items) {
    if (item.id) words.add(item.id);
    if (item.lemma) words.add(item.lemma.toLowerCase());
    if ((Number(item.nextReviewAt) || 0) <= now) dueCount++;
  }
  return {
    count: items.length,
    dueCount,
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
  const id =
    String((raw && raw.id) || "").trim() ||
    normalizeBookmarkKey(raw && raw.sentence_en, raw && raw.courseUrl);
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
  return (items || [])
    .map((it) => sanitizeBookmarkRecord(it, it))
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function bookmarkClear() {
  const db = await openDB();
  if (!db) {
    await writeFallbackMap(FALLBACK_BOOKMARKS_KEY, {});
    return;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    tx.objectStore(STORE_BOOKMARKS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Thống kê học tập: từ/tuần, đến hạn ôn, phân bổ hộp Leitner, chuỗi ngày liên tiếp (streak) ---
export async function getVocabStats(now = Date.now()) {
  const [words, bookmarks, log] = await Promise.all([
    vocabList(),
    bookmarkList(),
    readStudyLog(),
  ]);

  const activeDays = new Set(
    Object.entries(log.days || {})
      .filter(([, v]) => v && ((v.added || 0) > 0 || (v.reviewed || 0) > 0))
      .map(([k]) => k)
  );
  // Bổ sung cả ngày tạo/ôn từ các bản ghi thực tế để streak chính xác cả khi mới nhập dữ liệu
  for (const w of words) {
    if (w.createdAt) activeDays.add(localDateKey(w.createdAt));
    if (w.lastReviewedAt) activeDays.add(localDateKey(w.lastReviewedAt));
  }

  let streakDays = 0;
  const cursor = new Date(now);
  cursor.setHours(12, 0, 0, 0);
  const todayStr = localDateKey(cursor.getTime());
  if (!activeDays.has(todayStr)) {
    // Nếu hôm nay chưa học nhưng hôm qua có học -> streak vẫn còn nguyên chờ nối tiếp hôm nay
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDays.has(localDateKey(cursor.getTime()))) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const weekAgo = now - 7 * DAY_MS;
  let wordsThisWeek = 0;
  let dueCount = 0;
  const boxCounts = [0, 0, 0, 0, 0];

  for (const w of words) {
    if ((w.createdAt || 0) >= weekAgo) wordsThisWeek++;
    if ((w.nextReviewAt || 0) <= now) dueCount++;
    const b = clampBox(w.box);
    boxCounts[b] = (boxCounts[b] || 0) + 1;
  }

  const todayEntry = (log.days && log.days[todayStr]) || { added: 0, reviewed: 0 };

  return {
    totalWords: words.length,
    totalBookmarks: bookmarks.length,
    dueCount,
    wordsThisWeek,
    reviewedToday: Number(todayEntry.reviewed) || 0,
    streakDays,
    boxCounts,
  };
}

// --- Sao lưu & Khôi phục toàn bộ dữ liệu (JSON, KHÔNG chứa Gemini API key bí mật) ---
export async function exportAllData() {
  const [words, bookmarks, glossary, log] = await Promise.all([
    vocabList(),
    bookmarkList(),
    getGlossary(),
    readStudyLog(),
  ]);

  let settings = null;
  try {
    const syncGot = await chrome.storage.sync.get(SETTINGS_KEY);
    settings = (syncGot && syncGot[SETTINGS_KEY]) || null;
  } catch (e) {}
  if (!settings) {
    try {
      const localGot = await chrome.storage.local.get(SETTINGS_KEY);
      settings = (localGot && localGot[SETTINGS_KEY]) || null;
    } catch (e) {}
  }

  return {
    app: "mini-ejoy",
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    settings,
    glossary,
    words,
    bookmarks,
    studyLog: log,
  };
}

export async function importAllData(payload, { mode = "merge" } = {}) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Dữ liệu sao lưu không đúng định dạng JSON Object.");
  }

  const replace = mode === "replace";
  if (replace) {
    await Promise.all([vocabClear(), bookmarkClear()]);
  }

  let importedWords = 0;
  if (Array.isArray(payload.words)) {
    for (const raw of payload.words) {
      const existing = replace ? null : await getWordById(raw && raw.word);
      const clean = sanitizeVocabRecord(raw, existing);
      if (clean) {
        await putWordRecord(clean);
        importedWords++;
      }
    }
  }

  let importedBookmarks = 0;
  if (Array.isArray(payload.bookmarks)) {
    for (const raw of payload.bookmarks) {
      if (raw && raw.sentence_en) {
        await bookmarkSave(raw);
        importedBookmarks++;
      }
    }
  }

  let importedGlossary = 0;
  if (Array.isArray(payload.glossary)) {
    const existingGlossary = replace ? [] : await getGlossary();
    const saved = await saveGlossary([...existingGlossary, ...payload.glossary]);
    importedGlossary = saved.length;
  }

  if (payload.settings && typeof payload.settings === "object") {
    try {
      await chrome.storage.sync.set({ [SETTINGS_KEY]: payload.settings });
    } catch (e) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: payload.settings });
    }
  }

  if (payload.studyLog && payload.studyLog.days && typeof payload.studyLog.days === "object") {
    const curLog = replace ? { days: {} } : await readStudyLog();
    for (const [day, val] of Object.entries(payload.studyLog.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !val) continue;
      const prev = curLog.days[day] || { added: 0, reviewed: 0 };
      curLog.days[day] = {
        added: Math.max(Number(prev.added) || 0, Number(val.added) || 0),
        reviewed: Math.max(Number(prev.reviewed) || 0, Number(val.reviewed) || 0),
      };
    }
    await chrome.storage.local.set({ [STUDY_LOG_KEY]: curLog });
  }

  return {
    importedWords,
    importedBookmarks,
    importedGlossary,
    stats: await getVocabStats(),
  };
}
