// Chạy nền: nhận yêu cầu từ trang, Popup & Options (dịch đơn/lô đa ngôn ngữ, Gemini key, Glossary,
// từ điển đa ngữ, phiên âm Pinyin/Romaji, sổ từ & bookmark IndexedDB, quy tắc trang,
// đăng ký động content script cho trang mới Phase 10D, fetch VTT, chuyển tiếp phím tắt).
import {
  translate,
  translateBatch,
  getGeminiKeyStatus,
  setGeminiSecret,
  addGeminiKeys,
  removeGeminiKeyAt,
  promoteGeminiKeyAt,
  testGeminiConnection,
  listGeminiModels,
} from "../lib/translate.js";
import {
  getOpenRouterKeyStatus,
  setOpenRouterSecret,
  addOpenRouterKeys,
  removeOpenRouterKeyAt,
  promoteOpenRouterKeyAt,
  testOpenRouterConnection,
  listOpenRouterModels,
} from "../lib/openrouter.js";
import {
  translateSelectionPassage,
  translateArticleBatch,
  readingCacheClear,
} from "../lib/reading-ai.js";
import {
  synthesizeDubSpeech,
  clearDubAudioCache,
  GEMINI_TTS_VOICES,
} from "../lib/tts-dub.js";
import {
  getGlossary,
  saveGlossary,
  upsertGlossaryEntry,
  removeGlossaryEntry,
} from "../lib/glossary.js";
import { lookup, annotateSentenceReading } from "../lib/dictionary.js";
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

export const CUSTOM_SITES_KEY = "miniEjoyCustomSitesV1";
export const SITE_RULES_KEY = "miniEjoySiteRulesV1";
const DYNAMIC_SCRIPT_ID = "mini-ejoy-custom-sites";

const BUILTIN_HOST_RE = /(^|\.)(udemy\.com|udemybusiness\.com|coursera\.org|youtube\.com|bilibili\.com)$/i;

const CONTENT_JS_FILES = [
  "lib/languages.js",
  "lib/settings-schema.js",
  "content/config.js",
  "lib/cache.js",
  "lib/vtt-parser.js",
  "content/site-utils.js",
  "content/sentence-merger.js",
  "content/settings.js",
  "content/sites/udemy.js",
  "content/sites/coursera.js",
  "content/sites/youtube.js",
  "content/detectors/saved-rule.js",
  "content/detectors/presets.js",
  "content/detectors/text-tracks.js",
  "content/detectors/vtt-track.js",
  "content/detectors/dom-heuristic.js",
  "content/detectors/subtitle-file.js",
  "content/picker.js",
  "content/report.js",
  "content/word-utils.js",
  "content/overlay.js",
  "content/translator.js",
  "content/subtitle-engine.js",
  "content/transcript-panel.js",
  "content/ai-modal.js",
  "content/word-popup.js",
  "content/player-controls.js",
  "content/dubbing.js",
  "content/reading-translator.js",
  "content/main.js",
];

function normalizeOriginPattern(input) {
  const s = String(input || "").trim();
  if (!s) return "";
  try {
    if (s.endsWith("/*") && /^https?:\/\/[^/]+\/\*$/i.test(s)) {
      const u = new URL(s.slice(0, -1));
      if (BUILTIN_HOST_RE.test(u.hostname)) return "";
      return `${u.protocol}//${u.hostname}/*`;
    }
    const u = new URL(s);
    if (!/^https?:$/i.test(u.protocol)) return "";
    if (BUILTIN_HOST_RE.test(u.hostname)) return "";
    return `${u.protocol}//${u.hostname}/*`;
  } catch (e) {
    return "";
  }
}

async function getCustomSites() {
  try {
    const got = await chrome.storage.local.get(CUSTOM_SITES_KEY);
    const list = Array.isArray(got && got[CUSTOM_SITES_KEY]) ? got[CUSTOM_SITES_KEY] : [];
    return [...new Set(list.map(normalizeOriginPattern).filter(Boolean))];
  } catch (e) {
    return [];
  }
}

async function saveCustomSites(list) {
  const clean = [...new Set((list || []).map(normalizeOriginPattern).filter(Boolean))];
  await chrome.storage.local.set({ [CUSTOM_SITES_KEY]: clean });
  await syncDynamicContentScripts(clean);
  return clean;
}

async function syncDynamicContentScripts(explicitSites) {
  if (!chrome.scripting || !chrome.scripting.registerContentScripts) return;
  const sites = explicitSites || (await getCustomSites());
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_SCRIPT_ID] });
  } catch (e) {
    /* chưa đăng ký trước đó */
  }
  if (!sites.length) return;
  try {
    await chrome.scripting.registerContentScripts([
      {
        id: DYNAMIC_SCRIPT_ID,
        matches: sites,
        js: CONTENT_JS_FILES,
        css: ["content/styles.css"],
        runAt: "document_idle",
        allFrames: true,
        persistAcrossSessions: true,
      },
    ]);
  } catch (e) {
    /* một số origin có thể đã bị người dùng thu hồi quyền */
  }
}

async function injectIntoTabNow(tabId) {
  if (tabId == null || !chrome.scripting) return;
  try {
    if (chrome.scripting.insertCSS) {
      await chrome.scripting.insertCSS({
        target: { tabId, allFrames: true },
        files: ["content/styles.css"],
      });
    }
    if (chrome.scripting.executeScript) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: CONTENT_JS_FILES,
      });
    }
  } catch (e) {
    /* tab hệ thống hoặc frame khác miền chưa cấp quyền */
  }
}

async function getSiteRulesMap() {
  try {
    const got = await chrome.storage.local.get(SITE_RULES_KEY);
    return (got && got[SITE_RULES_KEY] && typeof got[SITE_RULES_KEY] === "object")
      ? got[SITE_RULES_KEY]
      : {};
  } catch (e) {
    return {};
  }
}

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

async function dispatchReadingCommandToTab(tabId, payload = {}) {
  if (tabId == null || !chrome.tabs) {
    return { ok: false, error: "Không tìm thấy tab hiện tại." };
  }
  const message = { type: "reading-command", ...payload };
  try {
    const first = await chrome.tabs.sendMessage(tabId, message);
    if (first && first.ok) return first;
  } catch (e) {
    /* Tab chưa nạp reading-translator.js -> tự tiêm nhanh qua quyền activeTab */
  }
  if (chrome.scripting && chrome.scripting.executeScript) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [
          "lib/languages.js",
          "lib/settings-schema.js",
          "content/reading-translator.js",
        ],
      });
      const second = await chrome.tabs.sendMessage(tabId, message);
      if (second) return second;
    } catch (injErr) {
      return {
        ok: false,
        error:
          "Không thể chèn bộ dịch vào trang hệ thống này (hãy thử trên trang web http/https thông thường).",
      };
    }
  }
  return { ok: false, error: "Không gửi được lệnh dịch bài viết tới trang." };
}

function setupContextMenus() {
  if (!chrome.contextMenus || !chrome.contextMenus.create) return;
  try {
    chrome.contextMenus.removeAll(() => {
      const ignoreErr = () => {
        void (chrome.runtime && chrome.runtime.lastError);
      };
      chrome.contextMenus.create(
        {
          id: "mini-ejoy-translate-selection",
          title: "📖 Mini Ejoy: Dịch đoạn bôi đen (chuẩn ngữ cảnh)",
          contexts: ["selection"],
        },
        ignoreErr
      );
      chrome.contextMenus.create(
        {
          id: "mini-ejoy-translate-article",
          title: "📰 Mini Ejoy: Dịch song ngữ cả bài viết này",
          contexts: ["page", "frame"],
        },
        ignoreErr
      );
    });
  } catch (e) {}
}

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab || tab.id == null) return;
    if (info.menuItemId === "mini-ejoy-translate-selection") {
      dispatchReadingCommandToTab(tab.id, {
        action: "translate-selection",
        fallbackText: info.selectionText || "",
      }).catch(() => {});
    } else if (info.menuItemId === "mini-ejoy-translate-article") {
      dispatchReadingCommandToTab(tab.id, {
        action: "translate-article",
      }).catch(() => {});
    }
  });
}

// Đồng bộ lại danh sách trang tự bật & menu chuột phải khi khởi động service worker
syncDynamicContentScripts().catch(() => {});
setupContextMenus();
if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    syncDynamicContentScripts().catch(() => {});
    setupContextMenus();
  });
}
if (chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    syncDynamicContentScripts().catch(() => {});
  });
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
          openrouterModel: msg.openrouterModel,
          protectProperNouns: !!msg.protectProperNouns,
          liveSubtitle: !!msg.liveSubtitle,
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
          openrouterModel: msg.openrouterModel,
          protectProperNouns: !!msg.protectProperNouns,
          context: msg.context || {},
        });
        return { ok: true, ...result };
      }
      case "annotate-reading": {
        const reading = await annotateSentenceReading(msg.text, msg.lang || "auto");
        return { ok: true, reading };
      }
      case "gemini-key-status":
        return { ok: true, ...(await getGeminiKeyStatus()) };
      case "gemini-save-key":
        return { ok: true, ...(await setGeminiSecret(msg.apiKey)) };
      case "gemini-add-keys":
        return { ok: true, ...(await addGeminiKeys(msg.apiKey)) };
      case "gemini-remove-key":
        return { ok: true, ...(await removeGeminiKeyAt(msg.index)) };
      case "gemini-promote-key":
        return { ok: true, ...(await promoteGeminiKeyAt(msg.index)) };
      case "gemini-test-key":
        return await testGeminiConnection({ apiKey: msg.apiKey, model: msg.model });
      case "gemini-list-models":
        return await listGeminiModels(msg.apiKey);

      case "openrouter-key-status":
        return { ok: true, ...(await getOpenRouterKeyStatus()) };
      case "openrouter-save-key":
        return { ok: true, ...(await setOpenRouterSecret(msg.apiKey)) };
      case "openrouter-add-keys":
        return { ok: true, ...(await addOpenRouterKeys(msg.apiKey)) };
      case "openrouter-remove-key":
        return { ok: true, ...(await removeOpenRouterKeyAt(msg.index)) };
      case "openrouter-promote-key":
        return { ok: true, ...(await promoteOpenRouterKeyAt(msg.index)) };
      case "openrouter-test-key":
        return await testOpenRouterConnection({ apiKey: msg.apiKey, model: msg.model });
      case "openrouter-list-models":
        return await listOpenRouterModels(msg.apiKey);

      case "reading-translate-selection":
        return await translateSelectionPassage({
          text: msg.text,
          from: msg.from || "auto",
          to: msg.to || "vi",
          style: msg.style || "natural",
          engine: msg.engine || "auto",
          geminiModel: msg.geminiModel,
          openrouterModel: msg.openrouterModel,
          context: msg.context || {},
          forceRefresh: !!msg.forceRefresh,
        });
      case "reading-translate-article-batch":
        return await translateArticleBatch({
          blocks: msg.blocks || [],
          from: msg.from || "auto",
          to: msg.to || "vi",
          style: msg.style || "natural",
          engine: msg.engine || "auto",
          geminiModel: msg.geminiModel,
          openrouterModel: msg.openrouterModel,
          context: msg.context || {},
        });
      case "trigger-reading-in-tab":
        return await dispatchReadingCommandToTab(msg.tabId, {
          action: msg.action || "translate-selection",
          fallbackText: msg.fallbackText || "",
        });

      case "dub-synthesize":
        return await synthesizeDubSpeech({
          text: msg.text,
          provider: msg.provider || "auto",
          voice: msg.voice || "Kore",
          lang: msg.lang || "vi",
          isPrefetch: !!msg.isPrefetch,
        });
      case "dub-voices":
        return { ok: true, voices: GEMINI_TTS_VOICES };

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
        return { ok: true, data: await lookup(msg.word, msg.lang || "en") };

      // Quản lý trang mới đã bật động (Phase 10D)
      case "custom-sites-list":
        return { ok: true, sites: await getCustomSites() };
      case "custom-site-enable": {
        const incoming = Array.isArray(msg.origins) ? msg.origins : [msg.origin];
        const current = await getCustomSites();
        const next = await saveCustomSites([...current, ...incoming]);
        if (msg.tabId != null) {
          await injectIntoTabNow(msg.tabId);
        }
        return { ok: true, sites: next };
      }
      case "custom-site-remove": {
        const target = normalizeOriginPattern(msg.origin);
        const current = await getCustomSites();
        const next = await saveCustomSites(current.filter((x) => x !== target));
        if (target && chrome.permissions && chrome.permissions.remove) {
          try {
            await chrome.permissions.remove({ origins: [target] });
          } catch (e) {}
        }
        return { ok: true, sites: next };
      }

      // Quản lý quy tắc phụ đề theo trang (Phase 10B)
      case "site-rules-get":
        return { ok: true, rules: await getSiteRulesMap() };
      case "site-rules-save": {
        const map = await getSiteRulesMap();
        const rule = msg.rule || {};
        const host = String(rule.host || "").trim().toLowerCase().replace(/^www\./, "");
        if (!host || !rule.selector) throw new Error("Thiếu tên miền hoặc selector");
        const next = { ...map, [host]: { ...rule, host, updatedAt: Date.now() } };
        await chrome.storage.local.set({ [SITE_RULES_KEY]: next });
        return { ok: true, rules: next };
      }
      case "site-rules-remove": {
        const host = String(msg.host || "").trim().toLowerCase().replace(/^www\./, "");
        const map = await getSiteRulesMap();
        const next = { ...map };
        delete next[host];
        await chrome.storage.local.set({ [SITE_RULES_KEY]: next });
        return { ok: true, rules: next };
      }
      case "site-rules-replace": {
        const raw = msg.rules && typeof msg.rules === "object" ? msg.rules : {};
        const clean = {};
        for (const [k, v] of Object.entries(raw)) {
          if (!v || typeof v !== "object" || !v.selector) continue;
          const host = String(v.host || k).trim().toLowerCase().replace(/^www\./, "");
          if (!host) continue;
          clean[host] = {
            host,
            selector: String(v.selector).trim(),
            fallbackSelectors: Array.isArray(v.fallbackSelectors) ? v.fallbackSelectors.slice(0, 3) : [],
            anchorMode: v.anchorMode === "bottom" ? "bottom" : "above",
            hideNative: v.hideNative !== false,
            sourceLang: String(v.sourceLang || ""),
            sampleText: String(v.sampleText || "").slice(0, 160),
            updatedAt: Number(v.updatedAt) || Date.now(),
          };
        }
        await chrome.storage.local.set({ [SITE_RULES_KEY]: clean });
        return { ok: true, rules: clean };
      }

      case "ai-explain-sentence":
        return await explainSentence({
          sentence: msg.sentence,
          from: msg.from || "en",
          to: msg.to || "vi",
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
          from: msg.from || "en",
          to: msg.to || "vi",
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
        clearDubAudioCache();
        await Promise.all([cacheClear(), aiCacheClear(), readingCacheClear()]);
        return { ok: true };
      case "wipe-all-data": {
        clearDubAudioCache();
        await Promise.all([
          cacheClear(),
          aiCacheClear(),
          readingCacheClear(),
          vocabClear(),
          bookmarkClear(),
          setGeminiSecret(""),
          setOpenRouterSecret(""),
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
        await syncDynamicContentScripts([]);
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
