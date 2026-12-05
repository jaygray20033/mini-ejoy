// Chế độ "🎯 Chọn phụ đề bằng chuột" (Phase 10B – thay thế hoàn toàn việc mở DevTools dán lệnh Console).
// - Rê chuột để viền sáng phần tử dưới con trỏ; click để khoá phần tử phụ đề.
// - Tự sinh CSS selector bền vững (ưu tiên data-*, aria-*, class có nghĩa; tự lọc bỏ hậu tố băm
//   kiểu CSS-Modules `captions-cue-text--KMBV6` -> `[class*="captions-cue-text"]`) kèm 1–2 selector dự phòng.
// - Xem trước ngay chữ đọc được + chỉnh tuỳ chọn riêng cho trang (ẩn phụ đề gốc, vị trí, ngôn ngữ nguồn).
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  const TRANSIENT_CLASSES = new Set([
    "active", "selected", "hover", "hovered", "focus", "focused", "open",
    "opened", "visible", "show", "showing", "current", "playing", "paused",
  ]);

  // Class thuần mã băm của styled-components / emotion / jsx -> bỏ qua hoàn toàn
  const PURE_HASH_CLASS_RE =
    /^(?:css|sc|jsx|emotion|svelte|tw|style)-[a-z0-9_-]{4,}$|^[a-z]{1,2}[0-9][a-z0-9]{3,}$/i;

  let host = null;
  let shadow = null;
  let highlightBox = null;
  let bannerEl = null;
  let dialogEl = null;
  let active = false;
  let frozenEl = null;
  let hoveredEl = null;
  let currentBundle = null;

  function cssEscapeIdent(str) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(str);
    }
    return String(str).replace(/([^a-zA-Z0-9_-])/g, "\\$1");
  }

  function cssEscapeAttrVal(str) {
    return String(str || "")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
  }

  // Phân tích 1 class name:
  // - Nếu là class ổn định có nghĩa (vd "ytp-caption-segment") -> trả { exact: ".ytp-caption-segment" }
  // - Nếu có hậu tố băm ngẫu nhiên (vd "captions-cue-text--KMBV6", "_subtitle_1a9f2_1") -> trả { prefix: "captions-cue-text" }
  // - Nếu là băm vô nghĩa -> trả null
  function analyzeClassName(cls) {
    const c = String(cls || "").trim();
    if (!c || c.length < 2 || c.length > 80) return null;
    if (TRANSIENT_CLASSES.has(c.toLowerCase())) return null;
    if (PURE_HASH_CLASS_RE.test(c)) return null;

    // Dạng BEM/CSS-Modules có hậu tố băm sau -- hoặc __ hoặc _ hoặc -
    // Ví dụ: captions-display--captions-cue-text--KMBV6, Subtitle_cueText__9xA2b, _caption_8f3k1_2
    const trimmedLeading = c.replace(/^_+/, "");
    const hashSuffixMatch = trimmedLeading.match(
      /^([a-zA-Z][a-zA-Z0-9_-]{3,}?)(?:--|__|_|-)(?=[a-zA-Z0-9]*\d|[A-Z0-9]{5,})([a-zA-Z0-9]{4,12})(?:_\d+)?$/
    );
    if (hashSuffixMatch) {
      const stem = hashSuffixMatch[1].replace(/[-_]+$/, "");
      if (stem.length >= 4) return { exact: null, prefix: stem };
    }

    // Nếu cuối class có >= 4 chữ số/chữ hoa trộn lẫn kiểu ngẫu nhiên
    if (/[A-Z0-9]{5,}$/.test(c) || /[a-f0-9]{6,}$/i.test(c)) {
      const cleanStem = c.replace(/[-_]*[A-Za-z0-9]{5,}$/, "");
      if (cleanStem.length >= 4) return { exact: null, prefix: cleanStem };
      return null;
    }

    return { exact: "." + cssEscapeIdent(c), prefix: null };
  }

  function isStableId(id) {
    const s = String(id || "").trim();
    if (!s || s.length > 64) return false;
    if (/^\d|[0-9]{4,}|[a-f0-9]{8,}/i.test(s)) return false;
    return /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s);
  }

  function singleElementSelectors(el) {
    if (!el || el.nodeType !== 1) return [];
    const tag = el.tagName.toLowerCase();
    const out = [];

    // 1) Ưu tiên thuộc tính ngữ nghĩa ổn định nhất (data-purpose, data-testid, data-cue, role...)
    for (const attr of ["data-purpose", "data-testid", "data-test", "data-cue", "data-role", "itemprop"]) {
      const val = el.getAttribute && el.getAttribute(attr);
      if (val && val.length <= 80 && !/[0-9]{5,}/.test(val)) {
        out.push(`[${attr}="${cssEscapeAttrVal(val)}"]`);
      }
    }

    // 2) ID ổn định không chứa số ngẫu nhiên
    if (isStableId(el.id)) {
      out.push(`#${cssEscapeIdent(el.id)}`);
    }

    // 3) Các class ổn định hoặc tiền tố class đã gọt bỏ hậu tố băm
    const classes = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean) : [];
    const exactClasses = [];
    const prefixMatchers = [];
    for (const cls of classes) {
      const info = analyzeClassName(cls);
      if (!info) continue;
      if (info.exact) exactClasses.push(info.exact);
      else if (info.prefix) prefixMatchers.push(`[class*="${cssEscapeAttrVal(info.prefix)}"]`);
    }

    if (exactClasses.length) {
      // Ưu tiên class chứa từ khoá caption/subtitle/cue trước
      const semantic = exactClasses.filter((c) => /caption|subtitle|sub|cue|text|line/i.test(c));
      if (semantic.length) out.push(semantic.slice(0, 2).join(""));
      out.push(exactClasses.slice(0, 2).join(""));
    }
    for (const pm of prefixMatchers) {
      out.push(`${tag}${pm}`);
      out.push(pm);
    }

    // 4) aria-label ổn định (chỉ khi không phải nội dung câu phụ đề đang đổi liên tục)
    const aria = el.getAttribute && el.getAttribute("aria-label");
    if (aria && aria.length <= 40 && /caption|subtitle|phụ đề|字幕/i.test(aria)) {
      out.push(`${tag}[aria-label*="${cssEscapeAttrVal(aria)}"]`);
    }

    return [...new Set(out)];
  }

  function safeCountMatches(sel) {
    try {
      return [...document.querySelectorAll(sel)].filter(
        (n) => !n.closest || !n.closest("[data-mini-ejoy-host]")
      ).length;
    } catch (e) {
      return 0;
    }
  }

  // Leo nhẹ từ thẻ con vụn (vd <i>, <font>, <span> lẻ trong 1 dòng) lên phần tử dòng phụ đề hợp lý
  function normalizePickedTarget(rawEl) {
    let el = rawEl;
    if (!el || el.nodeType !== 1) return null;
    // Nếu người dùng bấm trúng lớp phủ video trong suốt trùm lên chữ, dò phần tử chữ ngay tại toạ độ
    const text = (el.innerText || el.textContent || "").trim();
    if (!text && el.parentElement) {
      el = el.parentElement;
    }
    // Nếu bấm vào 1 từ/mảnh nhỏ trong khi thẻ cha trực tiếp là dòng phụ đề gọn (<= 200 ký tự)
    if (
      el.parentElement &&
      (el.tagName === "SPAN" || el.tagName === "I" || el.tagName === "B" || el.tagName === "FONT")
    ) {
      const parentSig =
        (el.parentElement.className || "") +
        " " +
        (el.parentElement.getAttribute ? el.parentElement.getAttribute("data-purpose") || "" : "");
      const parentText = (el.parentElement.innerText || el.parentElement.textContent || "").trim();
      if (
        /line|cue|text|panel/i.test(parentSig) &&
        parentText.length > 0 &&
        parentText.length <= 220 &&
        el.parentElement.children.length <= 6
      ) {
        // Giữ nguyên nếu bản thân phần tử con đã có selector rất rõ (vd .ytp-caption-segment hoặc data-purpose)
        const ownSels = singleElementSelectors(el);
        const hasStrongOwn = ownSels.some((s) => /segment|cue-text|data-purpose|data-testid/i.test(s));
        if (!hasStrongOwn) el = el.parentElement;
      }
    }
    return el;
  }

  // Tạo bộ { selector, fallbackSelectors, sampleText } bền vững cho phần tử được chọn.
  function buildSelectorBundle(rawEl) {
    const el = normalizePickedTarget(rawEl);
    if (!el) return null;

    const candidates = [];
    const own = singleElementSelectors(el);
    candidates.push(...own);

    // Kết hợp tổ tiên có selector ổn định (tối đa 3 bậc trên) + phần tử con
    let anc = el.parentElement;
    for (let depth = 0; depth < 3 && anc && anc !== document.body; depth++) {
      const ancSels = singleElementSelectors(anc);
      if (ancSels.length) {
        const bestAnc = ancSels[0];
        if (own.length) {
          candidates.push(`${bestAnc} ${own[0]}`);
        }
        candidates.push(`${bestAnc} ${el.tagName.toLowerCase()}`);
      }
      anc = anc.parentElement;
    }

    // Lọc các selector hợp lệ có khớp từ 1..12 phần tử (phụ đề có thể có 1-3 dòng/segment cùng lúc)
    const valid = [];
    for (const sel of candidates) {
      if (!sel || valid.includes(sel)) continue;
      const n = safeCountMatches(sel);
      if (n >= 1 && n <= 12) valid.push(sel);
    }

    // Dự phòng cuối cùng bằng đường dẫn thẻ ngắn từ tổ tiên có ID/class
    if (!valid.length) {
      const tagPath = [];
      let cur = el;
      for (let i = 0; i < 4 && cur && cur !== document.body && cur.tagName; i++) {
        const s = singleElementSelectors(cur)[0] || cur.tagName.toLowerCase();
        tagPath.unshift(s);
        if (s.startsWith("#") || s.startsWith("[data-")) break;
        cur = cur.parentElement;
      }
      const joined = tagPath.join(" > ");
      if (joined && safeCountMatches(joined) >= 1) valid.push(joined);
    }

    if (!valid.length) return null;

    const primary = valid[0];
    const fallbacks = valid.slice(1, 3);
    const matchedEls = [...document.querySelectorAll(primary)];
    const sampleText = matchedEls
      .map((n) => (n.innerText || n.textContent || "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    return {
      element: el,
      selector: primary,
      fallbackSelectors: fallbacks,
      sampleText,
    };
  }

  // Tìm phần tử chữ thật sự bên dưới toạ độ chuột (xuyên qua các lớp phủ điều khiển rỗng của video player).
  function findCaptionElementAtPoint(x, y) {
    if (!document.elementsFromPoint) {
      return document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    }
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (!el || el.nodeType !== 1) continue;
      if (el === document.body || el === document.documentElement) continue;
      if (el.tagName === "VIDEO" || el.tagName === "IFRAME") continue;
      if (el.closest && el.closest("[data-mini-ejoy-host]")) continue;
      const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (txt && txt.length <= 260) return el;
    }
    return stack.find(
      (el) =>
        el &&
        el.tagName !== "VIDEO" &&
        el !== document.body &&
        (!el.closest || !el.closest("[data-mini-ejoy-host]"))
    ) || null;
  }

  function ensureUi() {
    if (host) return;
    host = document.createElement("div");
    host.setAttribute("data-mini-ejoy-host", "picker");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .hl{position:fixed;display:none;border:2.5px solid #8b74ff;background:rgba(106,76,255,.18);
          border-radius:6px;pointer-events:none;box-shadow:0 0 0 2px rgba(0,0,0,.35);transition:all .05s ease;}
        .banner{position:fixed;top:14px;left:50%;transform:translateX(-50%);
          background:#161929;color:#f3f4f8;border:1px solid #8b74ff;border-radius:999px;
          padding:8px 16px;font:600 13px/1.3 system-ui,"Segoe UI",Arial,sans-serif;
          box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:auto;display:none;align-items:center;gap:10px;}
        .banner button{border:0;background:#2b3048;color:#fff;border-radius:999px;padding:4px 10px;
          font:600 12px system-ui,sans-serif;cursor:pointer;}
        .dialog{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);width:min(440px,94vw);
          background:#161929;color:#eef0f6;border:1px solid #8b74ff;border-radius:12px;padding:14px 16px;
          font:13px/1.45 system-ui,"Segoe UI",Arial,sans-serif;box-shadow:0 16px 40px rgba(0,0,0,.55);
          pointer-events:auto;display:none;flex-direction:column;gap:10px;}
        .d-title{font-weight:700;font-size:14px;color:#c4b5fd;}
        .preview{padding:8px 10px;border-radius:8px;background:#20253c;color:#ffe27a;font-weight:600;
          max-height:68px;overflow:auto;word-break:break-word;}
        .sel-code{font:11.5px/1.3 Consolas,monospace;color:#94a3b8;background:#101320;
          padding:5px 8px;border-radius:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
        .opt-row{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;}
        select{background:#20253c;color:#eef0f6;border:1px solid #353c5c;border-radius:6px;padding:4px 8px;font:inherit;}
        .btns{display:flex;gap:8px;justify-content:flex-end;margin-top:2px;}
        .btns button{border:0;border-radius:8px;padding:7px 13px;font:600 12.5px system-ui,sans-serif;cursor:pointer;}
        .btn-save{background:#6a4cff;color:#fff;}
        .btn-repick{background:#282e48;color:#e2e8f0;}
        .btn-cancel{background:transparent;color:#94a3b8;}
      </style>
      <div class="hl"></div>
      <div class="banner">
        <span>🎯 Rê chuột vào dòng phụ đề của video rồi <b>Click</b> để chọn (Esc để huỷ)</span>
        <button class="b-cancel" type="button">Huỷ</button>
      </div>
      <div class="dialog">
        <div class="d-title">🎯 Xác nhận vùng phụ đề cho trang này</div>
        <div class="preview"></div>
        <div class="sel-code"></div>
        <label class="opt-row">
          <span>Ẩn phụ đề gốc của trang</span>
          <input type="checkbox" class="opt-hide" checked>
        </label>
        <label class="opt-row">
          <span>Vị trí khung dịch</span>
          <select class="opt-anchor">
            <option value="above">Phía trên chữ gốc</option>
            <option value="bottom">Cố định đáy khung video</option>
          </select>
        </label>
        <label class="opt-row">
          <span>Ngôn ngữ gốc trên trang này</span>
          <select class="opt-lang">
            <option value="">Theo cài đặt chung</option>
            <option value="auto">Tự động nhận diện</option>
            <option value="en">Tiếng Anh (en)</option>
            <option value="ja">Tiếng Nhật (ja)</option>
            <option value="zh">Tiếng Trung (zh)</option>
            <option value="ko">Tiếng Hàn (ko)</option>
            <option value="fr">Tiếng Pháp (fr)</option>
            <option value="de">Tiếng Đức (de)</option>
            <option value="es">Tiếng Tây Ban Nha (es)</option>
          </select>
        </label>
        <div class="btns">
          <button class="btn-cancel" type="button">Huỷ</button>
          <button class="btn-repick" type="button">🔄 Chọn lại</button>
          <button class="btn-save" type="button">✓ Dùng cho trang này</button>
        </div>
      </div>`;

    highlightBox = shadow.querySelector(".hl");
    bannerEl = shadow.querySelector(".banner");
    dialogEl = shadow.querySelector(".dialog");

    shadow.querySelector(".b-cancel").addEventListener("click", stop);
    shadow.querySelector(".btn-cancel").addEventListener("click", stop);
    shadow.querySelector(".btn-repick").addEventListener("click", () => {
      frozenEl = null;
      currentBundle = null;
      dialogEl.style.display = "none";
      bannerEl.style.display = "inline-flex";
    });
    shadow.querySelector(".btn-save").addEventListener("click", async () => {
      if (!currentBundle || !ME.detectors || !ME.detectors.savedRule) {
        stop();
        return;
      }
      const hideNative = !!shadow.querySelector(".opt-hide").checked;
      const anchorMode = shadow.querySelector(".opt-anchor").value || "above";
      const sourceLang = shadow.querySelector(".opt-lang").value || "";

      await ME.detectors.savedRule.saveRule({
        host: location.hostname,
        selector: currentBundle.selector,
        fallbackSelectors: currentBundle.fallbackSelectors,
        hideNative,
        anchorMode,
        sourceLang,
        sampleText: currentBundle.sampleText,
      });
      stop();
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("✓ Đã lưu phụ đề cho " + location.hostname + "!", 3200);
      }
      if (ME.engine && ME.engine.retranslateCurrent) {
        ME.engine.retranslateCurrent();
      }
    });
  }

  function updateHighlight(el) {
    if (!highlightBox) return;
    if (!el || !el.getBoundingClientRect) {
      highlightBox.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      highlightBox.style.display = "none";
      return;
    }
    highlightBox.style.display = "block";
    highlightBox.style.left = Math.round(r.left - 3) + "px";
    highlightBox.style.top = Math.round(r.top - 3) + "px";
    highlightBox.style.width = Math.round(r.width + 6) + "px";
    highlightBox.style.height = Math.round(r.height + 6) + "px";
  }

  function onMouseMove(e) {
    if (!active || frozenEl) return;
    const cand = findCaptionElementAtPoint(e.clientX, e.clientY);
    hoveredEl = cand ? normalizePickedTarget(cand) : null;
    updateHighlight(hoveredEl);
  }

  function onClickCapture(e) {
    if (!active || frozenEl) return;
    if (e.composedPath && e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopPropagation();

    const target = hoveredEl || findCaptionElementAtPoint(e.clientX, e.clientY);
    const bundle = buildSelectorBundle(target);
    if (!bundle) {
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("Chưa chọn được phần tử chữ hợp lệ — hãy thử click thẳng vào chữ phụ đề.", 3000);
      }
      return;
    }

    frozenEl = bundle.element;
    currentBundle = bundle;
    updateHighlight(frozenEl);
    bannerEl.style.display = "none";
    dialogEl.style.display = "flex";
    shadow.querySelector(".preview").textContent =
      bundle.sampleText || "(Phần tử đang rỗng — sẽ tự đọc chữ khi video phát phụ đề)";
    const fbCount = bundle.fallbackSelectors.length;
    shadow.querySelector(".sel-code").textContent =
      `Selector: ${bundle.selector}` + (fbCount ? ` (+${fbCount} dự phòng)` : "");
  }

  function onKeyDown(e) {
    if (!active) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      stop();
    }
  }

  function start() {
    ensureUi();
    if (!host.parentNode && document.body) document.body.appendChild(host);
    active = true;
    frozenEl = null;
    hoveredEl = null;
    currentBundle = null;
    dialogEl.style.display = "none";
    bannerEl.style.display = "inline-flex";
    highlightBox.style.display = "none";

    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("keydown", onKeyDown, true);
  }

  function stop() {
    active = false;
    frozenEl = null;
    hoveredEl = null;
    currentBundle = null;
    if (highlightBox) highlightBox.style.display = "none";
    if (bannerEl) bannerEl.style.display = "none";
    if (dialogEl) dialogEl.style.display = "none";

    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("click", onClickCapture, true);
    window.removeEventListener("keydown", onKeyDown, true);
  }

  ME.picker = {
    start,
    stop,
    isActive: () => active,
    analyzeClassName,
    buildSelectorBundle,
  };
})();
