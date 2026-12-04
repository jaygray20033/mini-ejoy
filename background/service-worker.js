// Chạy nền: nhận yêu cầu từ trang & Options (dịch đơn/lô, Gemini key, Glossary, từ điển,
// sổ từ & bookmark IndexedDB, fetch VTT, chuyển tiếp phím tắt manifest.commands).
import {
  translate,
  translateBatch,
  getGeminiKeyStatus,
  setGeminiSecret,
  testGeminiConnection,
} from "../lib/translate.js";
import {
  getGlossary,
  saveGlossary,
  upsertGlossaryEntry,
  removeGlossaryEntry,
} from "../lib/glossary.js";
import { lookup } from "../lib/dictionary.js";
import { cacheClear, cacheStats } from "../lib/translate-cache.js";
import {
  explainSentence,
  explainWordInContext,
  summarizeLecture,
  aiCacheClear,
} from "../lib/ai-plus.js";
import {
  vocabSave,
  vocabUpdate,
  vocabReview,
  vocabRemove,
  vocabList,
  vocabKeys,
  vocabClear,
  bookmarkSave,
  bookmarkRemove,
  bookmarkList,
  bookmarkClear,
  getVocabStats,
  exportAllData,
  importAllData,
} from "../lib/vocab-db.js";

async function fetchText(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error("URL không hợp lệ");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const r = await fetch(url, { credentials: "include", signal: controller.signal });
    if (!r.ok) throw new Error("fetch " + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// Phím tắt toàn cục khai báo trong manifest.commands -> gửi vào tab đang xem video.
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tabs || !tabs[0] || tabs[0].id == null) return;
      chrome.tabs.sendMessage(tabs[0].id, { type: "player-command", command }).catch(() => {});
    } catch (e) {
      /* bỏ qua nếu tab không nạp content script */
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg && msg.type) {
      case "translate": {
        const result = await translate(msg.text, {
          from: msg.from || "en",
          to: msg.to || "vi",
          engine: msg.engine || "auto",
          geminiModel: msg.geminiModel,
          protectProperNouns: !!msg.protectProperNouns,
          context: msg.context || {},
        });
        return { ok: true, ...result };
      }
      case "translate-batch": {
        const result = await translateBatch(msg.texts, {
          from: msg.from || "en",
          to: msg.to || "vi",
          engine: msg.engine || "auto",
          geminiModel: msg.geminiModel,
          protectProperNouns: !!msg.protectProperNouns,
          context: msg.context || {},
        });
        return { ok: true, ...result };
      }
      case "gemini-key-status":
        return { ok: true, ...(await getGeminiKeyStatus()) };
      case "gemini-save-key":
        return { ok: true, ...(await setGeminiSecret(msg.apiKey)) };
      case "gemini-test-key":
        return await testGeminiConnection({ apiKey: msg.apiKey, model: msg.model });

      case "glossary-get":
        return { ok: true, entries: await getGlossary() };
      case "glossary-save":
        return { ok: true, entries: await saveGlossary(msg.entries) };
      case "glossary-upsert":
        return { ok: true, entries: await upsertGlossaryEntry(msg.entry) };
      case "glossary-remove":
        return {
          ok: true,
          entries: await removeGlossaryEntry({
            id: msg.id,
            source: msg.source,
            scope: msg.scope,
          }),
        };

      case "lookup":
        return { ok: true, data: await lookup(msg.word) };

      case "ai-explain-sentence":
        return await explainSentence({
          sentence: msg.sentence,
          surroundingBefore: msg.surroundingBefore,
          surroundingAfter: msg.surroundingAfter,
          courseTitle: msg.courseTitle,
          lectureTitle: msg.lectureTitle,
          model: msg.model,
          forceRefresh: !!msg.forceRefresh,
        });
      case "ai-word-context":
        return await explainWordInContext({
          word: msg.word,
          sentence: msg.sentence,
          surroundingBefore: msg.surroundingBefore,
          surroundingAfter: msg.surroundingAfter,
          courseTitle: msg.courseTitle,
          lectureTitle: msg.lectureTitle,
          model: msg.model,
          forceRefresh: !!msg.forceRefresh,
        });
      case "ai-summarize-lecture":
        return await summarizeLecture({
          sentences: msg.sentences,
          courseTitle: msg.courseTitle,
          lectureTitle: msg.lectureTitle,
          model: msg.model,
          forceRefresh: !!msg.forceRefresh,
        });
      case "open-options":
        await chrome.runtime.openOptionsPage();
        return { ok: true };

      case "vocab-save":
        return { ok: true, item: await vocabSave(msg.item) };
      case "vocab-update":
        return { ok: true, item: await vocabUpdate(msg.id, msg.patch || {}) };
      case "vocab-review":
        return { ok: true, ...(await vocabReview({ id: msg.id, grade: msg.grade })) };
      case "vocab-stats":
        return { ok: true, stats: await getVocabStats() };
      case "backup-export":
        return { ok: true, backup: await exportAllData() };
      case "backup-import":
        return {
          ok: true,
          ...(await importAllData(msg.backup, { mode: msg.mode || "merge" })),
        };
      case "vocab-remove":
        await vocabRemove(msg.word || msg.id);
        return { ok: true, ...(await vocabKeys()) };
      case "vocab-list":
        return { ok: true, items: await vocabList() };
      case "vocab-keys":
        return { ok: true, ...(await vocabKeys()) };
      case "vocab-clear":
        await vocabClear();
        return { ok: true };

      case "bookmark-save":
        return { ok: true, item: await bookmarkSave(msg.item) };
      case "bookmark-remove":
        await bookmarkRemove({
          id: msg.id,
          sentence_en: msg.sentence_en,
          courseUrl: msg.courseUrl,
        });
        return { ok: true, ...(await vocabKeys()) };
      case "bookmark-list":
        return { ok: true, items: await bookmarkList() };

      case "fetch-vtt":
        return { ok: true, text: await fetchText(msg.url) };
      case "cache-stats":
        return { ok: true, ...(await cacheStats()) };
      case "clear-translate-cache":
        await Promise.all([cacheClear(), aiCacheClear()]);
        return { ok: true };
      case "wipe-all-data": {
        await Promise.all([
          cacheClear(),
          aiCacheClear(),
          vocabClear(),
          bookmarkClear(),
          setGeminiSecret(""),
        ]);
        try {
          await chrome.storage.local.clear();
        } catch (e) {}
        try {
          await chrome.storage.sync.clear();
        } catch (e) {}
        try {
          if (chrome.storage.session) await chrome.storage.session.clear();
        } catch (e) {}
        // Nạp lại danh sách thuật ngữ mẫu mặc định sạch sẽ
        await getGlossary();
        return { ok: true };
      }
      case "ping":
        return { ok: true, version: chrome.runtime.getManifest().version };
      default:
        return { ok: false, error: "unknown message type" };
    }
  };
  run()
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});
