// Detector #5: Tự đoán phần tử phụ đề trong DOM bằng Heuristic + MutationObserver (Phase 10A).
// - Theo dõi các phần tử chữ ngắn (1–200 ký tự), nằm trong vùng video (ưu tiên nửa dưới, căn giữa),
//   đổi nội dung đều đặn khi video đang phát.
// - Loại trừ nhiễu nghiêm ngặt: bình luận bay / danmaku (Bilibili, Niconico), menu, nút bấm,
//   ô nhập, tooltip, tiêu đề, bộ đếm thời gian (01:23 / 10:00).
// - Khi tìm ra ứng viên đủ điểm: trả chữ ngay để dịch, đồng thời hiện thanh xác nhận nhỏ
//   "Đây có phải phụ đề không? [✓ Đúng] [🎯 Chọn lại]" -> bấm Đúng sẽ lưu vào saved-rule.js.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.detectors = ME.detectors || {};

  const NOISE_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "SVG", "PATH", "BUTTON", "INPUT",
    "TEXTAREA", "SELECT", "OPTION", "NAV", "HEADER", "FOOTER", "ASIDE",
    "A", "H1", "H2", "H3", "LABEL", "IFRAME", "VIDEO", "AUDIO", "CANVAS",
  ]);
  const NOISE_ROLES = new Set([
    "button", "menu", "menuitem", "menubar", "navigation", "tooltip",
    "slider", "progressbar", "tablist", "tab", "dialog", "textbox", "searchbox",
  ]);
  const NOISE_ATTR_RE =
    /danmaku|barrage|bullet[-_]?screen|bpx-player-row-dm|bili-danmaku|comment|live-chat|chat-item|tooltip|menu|navbar|header|toolbar|control[-_]?bar|progress|scrubber|time[-_]?display|duration|spinner|ads?[-_]|watermark|logo|recommend/i;
  const SUBTITLE_HINT_RE = /caption|subtitle|sub[-_]?text|cue|timed[-_]?text|cc[-_]?text/i;
  const TIMER_TEXT_RE =
    /^\s*-?\d{1,2}:\d{2}(?::\d{2})?(?:\s*\/\s*-?\d{1,2}:\d{2}(?::\d{2})?)?\s*$/;
  const UI_BADGE_RE = /^\s*(?:\d+(?:\.\d+)?x|\d{3,4}p|hd|4k|auto|cc|live|mute|play|pause|\d+%)\s*$/i;

  const statsMap = new Map(); // Element -> { changes, lastText, firstSeen, lastSeen, lastX }
  let observer = null;
  let observingDoc = false;
  let winnerEl = null;
  let winnerScore = 0;
  let confirmedOrDismissed = false;
  let promptHost = null;

  function cleanCandidateText(raw) {
    return String(raw || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function elementSignature(el) {
    if (!el || !el.tagName) return "";
    return [
      el.id || "",
      typeof el.className === "string" ? el.className : "",
      el.getAttribute ? el.getAttribute("data-purpose") || "" : "",
      el.getAttribute ? el.getAttribute("data-testid") || "" : "",
      el.getAttribute ? el.getAttribute("aria-label") || "" : "",
    ].join(" ");
  }

  // Phát hiện bình luận bay (danmaku) hoặc nhiễu giao diện.
  function isNoiseOrDanmaku(el, text) {
    if (!el || el.nodeType !== 1) return true;
    if (NOISE_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    if (el.closest && el.closest("[data-mini-ejoy-host]")) return true;

    const role = el.getAttribute ? (el.getAttribute("role") || "").toLowerCase() : "";
    if (role && NOISE_ROLES.has(role)) return true;

    // Kiểm tra chính phần tử và tối đa 3 tổ tiên gần nhất
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur.nodeType === 1; depth++) {
      if (NOISE_TAGS.has(cur.tagName)) return true;
      const r = cur.getAttribute ? (cur.getAttribute("role") || "").toLowerCase() : "";
      if (r && NOISE_ROLES.has(r)) return true;
      const sig = elementSignature(cur);
      if (NOISE_ATTR_RE.test(sig) && !SUBTITLE_HINT_RE.test(sig)) return true;
      cur = cur.parentElement || cur.parentNode;
    }

    if (!text || text.length < 2 || text.length > 200) return true;
    if (TIMER_TEXT_RE.test(text) || UI_BADGE_RE.test(text)) return true;

    // Danmaku kiểu nhiều dòng bình luận bay ngang cùng lúc trong cùng 1 container (> 4 anh em đang hiển thị)
    const parent = el.parentElement || el.parentNode;
    if (parent && parent.children && parent.children.length > 5) {
      let siblingShortTexts = 0;
      const ySet = new Set();
      for (let i = 0; i < Math.min(parent.children.length, 15); i++) {
        const sib = parent.children[i];
        const st = cleanCandidateText(sib.textContent);
        if (st && st.length <= 120) {
          siblingShortTexts++;
          if (sib.getBoundingClientRect) {
            const sr = sib.getBoundingClientRect();
            if (sr.width > 0 && sr.height > 0) ySet.add(Math.round(sr.top / 18));
          }
        }
      }
      // Nếu > 4 dòng rải ở >= 3 độ cao khác nhau cùng lúc -> đặc trưng danmaku / danh sách menu
      if (siblingShortTexts >= 5 && ySet.size >= 3) return true;
    }

    // Kiểm tra inline style transform trôi ngang (translateX / translate3d) đặc trưng của danmaku
    const inlineTransform = el.style && el.style.transform ? String(el.style.transform) : "";
    if (/translate3d\(\s*-?\d+|translateX\(\s*-?\d+/i.test(inlineTransform)) {
      const sig = elementSignature(el);
      if (!SUBTITLE_HINT_RE.test(sig)) return true;
    }

    return false;
  }

  function scoreElement(el, video, now) {
    if (!el || el.isConnected === false) return -100;
    const text = cleanCandidateText(el.innerText || el.textContent);
    if (isNoiseOrDanmaku(el, text)) return -100;

    // Tránh chọn container cha quá lớn bọc toàn bộ trang: ưu tiên phần tử lá hoặc chỉ chứa thẻ inline nhỏ
    if (el.children && el.children.length > 4) return -50;

    let score = 0;
    const sig = elementSignature(el);
    if (SUBTITLE_HINT_RE.test(sig)) score += 38;

    const st = statsMap.get(el);
    if (st) {
      score += Math.min(45, st.changes * 16);
      if (now - st.lastSeen < 8000) score += 10;
    }

    if (video && video.getBoundingClientRect && el.getBoundingClientRect) {
      const vr = video.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (er.width <= 0 || er.height <= 0 || er.height > vr.height * 0.45) return -60;

      const cx = er.left + er.width / 2;
      const cy = er.top + er.height / 2;
      const insideX = cx >= vr.left - 20 && cx <= vr.right + 20;
      const insideY = cy >= vr.top - 10 && cy <= vr.bottom + 30;
      if (!insideX || !insideY) return -40;

      score += 25;
      // Nằm ở 48% nửa dưới của khung video -> vị trí kinh điển của phụ đề
      const relY = vr.height > 0 ? (cy - vr.top) / vr.height : 0.8;
      if (relY >= 0.52 && relY <= 0.98) score += 26;
      else if (relY < 0.25) score -= 18; // Góc trên thường là tiêu đề / bình luận bay

      // Căn gần tâm ngang của video
      const vCenterX = vr.left + vr.width / 2;
      const distCenterRatio = vr.width > 0 ? Math.abs(cx - vCenterX) / (vr.width / 2) : 0;
      if (distCenterRatio <= 0.35) score += 20;
    }

    // Độ dài câu phụ đề điển hình (4..140 ký tự)
    if (text.length >= 4 && text.length <= 140) score += 10;

    return score;
  }

  function recordCandidateNode(node, now) {
    let el = node && node.nodeType === 3 ? node.parentElement || node.parentNode : node;
    if (!el || el.nodeType !== 1) return;
    if (el.closest && el.closest("[data-mini-ejoy-host]")) return;

    // Nếu node là thẻ inline nhỏ (span/i/b) nằm trong 1 dòng phụ đề gọn, ghi nhận cả phần tử dòng chứa nó
    const candidates = [el];
    if (
      (el.tagName === "SPAN" || el.tagName === "I" || el.tagName === "B") &&
      el.parentElement &&
      el.parentElement.children &&
      el.parentElement.children.length <= 4
    ) {
      candidates.push(el.parentElement);
    }

    for (const target of candidates) {
      const text = cleanCandidateText(target.innerText || target.textContent);
      if (!text || text.length > 200) continue;
      if (TIMER_TEXT_RE.test(text) || UI_BADGE_RE.test(text)) continue;

      let rec = statsMap.get(target);
      if (!rec) {
        rec = { changes: 1, lastText: text, firstSeen: now, lastSeen: now };
        statsMap.set(target, rec);
        if (statsMap.size > 120) {
          const firstKey = statsMap.keys().next().value;
          statsMap.delete(firstKey);
        }
      } else if (rec.lastText !== text) {
        rec.changes++;
        rec.lastText = text;
        rec.lastSeen = now;
      }
    }
  }

  function ensureObserver() {
    if (observingDoc || typeof MutationObserver !== "function") return;
    const root = document.body || document.documentElement;
    if (!root) return;
    observingDoc = true;
    observer = new MutationObserver((mutations) => {
      const now = performance.now();
      for (const m of mutations) {
        if (m.type === "characterData") {
          recordCandidateNode(m.target, now);
        } else if (m.type === "childList") {
          recordCandidateNode(m.target, now);
          if (m.addedNodes) {
            for (const n of m.addedNodes) recordCandidateNode(n, now);
          }
        }
      }
    });
    try {
      observer.observe(root, { childList: true, characterData: true, subtree: true });
    } catch (e) {
      observingDoc = false;
    }
  }

  function closeConfirmPrompt() {
    if (promptHost && promptHost.parentNode) {
      promptHost.parentNode.removeChild(promptHost);
    }
    promptHost = null;
  }

  function showConfirmPrompt(targetEl, sampleText) {
    if (confirmedOrDismissed || promptHost || !document.body) return;
    promptHost = document.createElement("div");
    promptHost.setAttribute("data-mini-ejoy-host", "heuristic-confirm");
    promptHost.style.cssText =
      "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;";
    const sh = promptHost.attachShadow({ mode: "open" });
    sh.innerHTML = `
      <style>
        .bar{font:13px/1.4 system-ui,"Segoe UI",Arial,sans-serif;background:#181b2c;color:#f3f4f8;
          border:1px solid rgba(139,116,255,.55);border-radius:10px;padding:10px 12px;
          box-shadow:0 10px 28px rgba(0,0,0,.45);max-width:340px;display:flex;flex-direction:column;gap:7px;}
        .title{font-weight:700;color:#c4b5fd;font-size:12.5px;}
        .sample{font-size:12px;color:#cbd5e1;background:rgba(255,255,255,.06);padding:4px 7px;
          border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
        .actions{display:flex;gap:6px;justify-content:flex-end;}
        button{border:0;border-radius:6px;padding:5px 10px;font:600 12px system-ui,sans-serif;cursor:pointer;}
        .yes{background:#6a4cff;color:#fff;}
        .pick{background:#2a3048;color:#e2e8f0;}
        .close{background:transparent;color:#94a3b8;padding:5px 7px;}
      </style>
      <div class="bar">
        <div class="title">🤖 Mini Ejoy tự dò thấy phụ đề — đúng chưa?</div>
        <div class="sample"></div>
        <div class="actions">
          <button class="yes" type="button">✓ Đúng, nhớ trang này</button>
          <button class="pick" type="button">🎯 Chọn lại</button>
          <button class="close" type="button" title="Đóng">✕</button>
        </div>
      </div>`;
    sh.querySelector(".sample").textContent = `"${sampleText.slice(0, 80)}"`;
    sh.querySelector(".yes").addEventListener("click", async () => {
      confirmedOrDismissed = true;
      closeConfirmPrompt();
      if (ME.picker && ME.picker.buildSelectorBundle && ME.detectors.savedRule) {
        const bundle = ME.picker.buildSelectorBundle(targetEl);
        if (bundle && bundle.selector) {
          await ME.detectors.savedRule.saveRule({
            host: location.hostname,
            selector: bundle.selector,
            fallbackSelectors: bundle.fallbackSelectors,
            anchorMode: "above",
            hideNative: !!ME.config.hideNativeCaptions,
            sampleText,
          });
          if (ME.overlay && ME.overlay.toast) {
            ME.overlay.toast("✓ Đã lưu quy tắc phụ đề cho " + location.hostname, 3000);
          }
        }
      }
    });
    sh.querySelector(".pick").addEventListener("click", () => {
      confirmedOrDismissed = true;
      closeConfirmPrompt();
      if (ME.picker && ME.picker.start) ME.picker.start();
    });
    sh.querySelector(".close").addEventListener("click", () => {
      confirmedOrDismissed = true;
      closeConfirmPrompt();
    });
    document.body.appendChild(promptHost);
  }

  function scanInitialCandidates() {
    const hinted = document.querySelectorAll(
      '[class*="caption" i], [class*="subtitle" i], [id*="caption" i], [id*="subtitle" i], [data-testid*="caption" i], [data-testid*="subtitle" i]'
    );
    const now = performance.now();
    for (const el of hinted) {
      recordCandidateNode(el, now);
    }
  }

  ME.detectors.domHeuristic = {
    id: "dom-heuristic",
    priority: 5,
    label: "Tự dò DOM (Heuristic)",
    isNoiseOrDanmaku,
    scoreElement,
    recordCandidateNode,

    reset() {
      winnerEl = null;
      winnerScore = 0;
      statsMap.clear();
      closeConfirmPrompt();
    },

    stop() {
      if (observer) {
        try {
          observer.disconnect();
        } catch (e) {}
        observer = null;
      }
      observingDoc = false;
      closeConfirmPrompt();
    },

    probe(ctx) {
      const video = (ctx && ctx.video) || (ME.util && ME.util.findVideo && ME.util.findVideo());
      if (!video) return null;

      ensureObserver();
      if (!statsMap.size) scanInitialCandidates();

      const now = (ctx && ctx.now) || performance.now();

      // Nếu đã có winner còn sống trong DOM và đang có chữ hợp lệ -> ưu tiên kiểm tra trước
      if (winnerEl && winnerEl.isConnected !== false) {
        const s = scoreElement(winnerEl, video, now);
        if (s >= 45) {
          const txt = cleanCandidateText(winnerEl.innerText || winnerEl.textContent);
          if (txt) {
            showConfirmPrompt(winnerEl, txt);
            return makeResult(winnerEl, video, txt, s);
          }
        } else {
          winnerEl = null;
          winnerScore = 0;
        }
      }

      let bestEl = null;
      let bestScore = 54; // Ngưỡng điểm tối thiểu để tránh nhận nhầm
      for (const cand of statsMap.keys()) {
        if (!cand || cand.isConnected === false) {
          statsMap.delete(cand);
          continue;
        }
        const s = scoreElement(cand, video, now);
        if (s > bestScore) {
          bestScore = s;
          bestEl = cand;
        }
      }

      if (!bestEl) return null;
      const text = cleanCandidateText(bestEl.innerText || bestEl.textContent);
      if (!text) return null;

      winnerEl = bestEl;
      winnerScore = bestScore;
      showConfirmPrompt(bestEl, text);
      return makeResult(bestEl, video, text, bestScore);
    },
  };

  function makeResult(el, video, text, score) {
    return {
      detectorId: "dom-heuristic",
      score,
      element: el,
      text,
      lang: (el.getAttribute && el.getAttribute("lang")) || "",
      showOriginal: false,
      anchor() {
        if (el.getBoundingClientRect) {
          const r = el.getBoundingClientRect();
          if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top - 6 };
        }
        const vr = video.getBoundingClientRect();
        return { x: vr.left + vr.width / 2, y: vr.bottom - 68 };
      },
    };
  }
})();
