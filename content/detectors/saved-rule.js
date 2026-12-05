// Detector #1: Quy tắc phụ đề đã lưu theo từng trang (do người dùng chọn bằng chuột hoặc bấm "Đúng" xác nhận).
// Lưu trong chrome.storage.local (key: miniEjoySiteRulesV1) theo hostname đã chuẩn hoá (bỏ www.).
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  const RULES_KEY = "miniEjoySiteRulesV1";
  let rulesMap = {}; // normHost -> rule
  let loaded = false;
  let styleEl = null;
  let lastAppliedCss = "";
  let missPlayStartAt = 0;
  let brokenNotifiedForSelector = "";

  function normalizeHost(host = location.hostname) {
    return String(host || "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  }

  function sanitizeRule(raw) {
    if (!raw || typeof raw !== "object") return null;
    const host = normalizeHost(raw.host);
    const selector = String(raw.selector || "").trim();
    if (!host || !selector || selector.length > 360) return null;
    const fallbackSelectors = Array.isArray(raw.fallbackSelectors)
      ? raw.fallbackSelectors
          .map((s) => String(s || "").trim())
          .filter((s) => s && s !== selector && s.length <= 360)
          .slice(0, 3)
      : [];
    const anchorMode = raw.anchorMode === "bottom" ? "bottom" : "above";
    const hideNative = raw.hideNative !== false;
    const sourceLang = String(raw.sourceLang || "").trim() || "";
    return {
      host,
      selector,
      fallbackSelectors,
      anchorMode,
      hideNative,
      sourceLang,
      sampleText: String(raw.sampleText || "").slice(0, 160),
      updatedAt: Number(raw.updatedAt) || Date.now(),
    };
  }

  async function init() {
    if (loaded) return rulesMap;
    loaded = true;
    try {
      const got = await chrome.storage.local.get(RULES_KEY);
      const raw = (got && got[RULES_KEY]) || {};
      const next = {};
      for (const [k, v] of Object.entries(raw)) {
        const clean = sanitizeRule({ ...v, host: v && v.host ? v.host : k });
        if (clean) next[clean.host] = clean;
      }
      rulesMap = next;
    } catch (e) {
      rulesMap = {};
    }

    try {
      if (chrome && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && changes[RULES_KEY]) {
            const raw = changes[RULES_KEY].newValue || {};
            const next = {};
            for (const [k, v] of Object.entries(raw)) {
              const clean = sanitizeRule({ ...v, host: v && v.host ? v.host : k });
              if (clean) next[clean.host] = clean;
            }
            rulesMap = next;
            missPlayStartAt = 0;
            brokenNotifiedForSelector = "";
          }
        });
      }
    } catch (e) {}

    return rulesMap;
  }

  function getRuleForHost(host = location.hostname) {
    const h = normalizeHost(host);
    if (!h) return null;
    if (rulesMap[h]) return rulesMap[h];
    // Khớp subdomain (vd player.example.com khớp example.com)
    for (const [key, rule] of Object.entries(rulesMap)) {
      if (h === key || h.endsWith("." + key)) return rule;
    }
    return null;
  }

  async function saveRule(ruleInput) {
    await init();
    const clean = sanitizeRule({
      ...ruleInput,
      host: ruleInput && ruleInput.host ? ruleInput.host : location.hostname,
      updatedAt: Date.now(),
    });
    if (!clean) throw new Error("Quy tắc trang không hợp lệ");
    rulesMap = { ...rulesMap, [clean.host]: clean };
    missPlayStartAt = 0;
    brokenNotifiedForSelector = "";
    await chrome.storage.local.set({ [RULES_KEY]: rulesMap });
    return clean;
  }

  async function removeRule(host = location.hostname) {
    await init();
    const h = normalizeHost(host);
    if (rulesMap[h]) {
      const next = { ...rulesMap };
      delete next[h];
      rulesMap = next;
      await chrome.storage.local.set({ [RULES_KEY]: rulesMap });
    }
    clearInjectedHideCss();
  }

  function queryRuleElements(rule) {
    if (!rule) return { els: [], usedSelector: "" };
    const candidates = [rule.selector, ...(rule.fallbackSelectors || [])];
    for (const sel of candidates) {
      if (!sel) continue;
      try {
        const list = [...document.querySelectorAll(sel)].filter(
          (el) => !el.closest || !el.closest("[data-mini-ejoy-host]")
        );
        if (list.length) return { els: list, usedSelector: sel };
      } catch (e) {
        /* selector hỏng -> thử selector dự phòng tiếp theo */
      }
    }
    return { els: [], usedSelector: "" };
  }

  function applyInjectedHideCss(rule, shouldHide) {
    if (!shouldHide || !rule || !rule.hideNative) {
      clearInjectedHideCss();
      return;
    }
    const sels = [rule.selector, ...(rule.fallbackSelectors || [])].filter(Boolean);
    const css = `html.mini-ejoy-hide-native :is(${sels.join(", ")}) { opacity: 0 !important; pointer-events: none !important; }`;
    if (styleEl && lastAppliedCss === css) return;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.setAttribute("data-mini-ejoy-rule-css", "1");
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css;
    lastAppliedCss = css;
  }

  function clearInjectedHideCss() {
    if (styleEl) {
      styleEl.textContent = "";
      lastAppliedCss = "";
    }
  }

  const savedRuleDetector = {
    id: "saved-rule",
    priority: 1,
    label: "Quy tắc đã lưu của trang",
    RULES_KEY,
    init,
    normalizeHost,
    sanitizeRule,
    getRuleForHost,
    saveRule,
    removeRule,
    clearInjectedHideCss,

    hasRule() {
      return !!getRuleForHost();
    },

    getSourceLangOverride() {
      const r = getRuleForHost();
      return r && r.sourceLang ? r.sourceLang : "";
    },

    probe(ctx) {
      const rule = getRuleForHost();
      if (!rule) {
        clearInjectedHideCss();
        return null;
      }
      const { els, usedSelector } = queryRuleElements(rule);
      const text = els
        .map((e) => (e.innerText || e.textContent || "").trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      applyInjectedHideCss(rule, !!(ctx && ctx.hideNative));

      // Phát hiện selector đã lưu bị hỏng khi video đang chạy > 12 giây mà không tìm thấy phần tử nào
      const now = (ctx && ctx.now) || performance.now();
      const video = ctx && ctx.video;
      if (!els.length && video && !video.paused && !video.ended) {
        if (!missPlayStartAt) missPlayStartAt = now;
        else if (
          now - missPlayStartAt > 12000 &&
          brokenNotifiedForSelector !== rule.selector &&
          ctx &&
          typeof ctx.onBrokenRule === "function"
        ) {
          brokenNotifiedForSelector = rule.selector;
          ctx.onBrokenRule(rule);
        }
      } else if (els.length) {
        missPlayStartAt = 0;
      }

      if (!text) return null;

      return {
        detectorId: "saved-rule",
        text,
        lang: (els[0] && els[0].getAttribute && els[0].getAttribute("lang")) || rule.sourceLang || "",
        showOriginal: !!rule.hideNative,
        usedSelector,
        anchor() {
          if (rule.anchorMode === "above" && els[0] && els[0].getBoundingClientRect) {
            const r = els[0].getBoundingClientRect();
            if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top - 6 };
          }
          const v = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
          if (!v) return null;
          const vr = v.getBoundingClientRect();
          return { x: vr.left + vr.width / 2, y: vr.bottom - 68 };
        },
      };
    },
  };

  ME.detectors.savedRule = savedRuleDetector;
})();
