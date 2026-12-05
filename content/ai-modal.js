// Hộp thoại AI "Plus" (Phase 6 – Shadow DOM):
// - 💡 Giải thích câu hiện tại: bản dịch tự nhiên, cấu trúc ngữ pháp, thành ngữ/cụm động từ, 2–3 ví dụ tương tự.
// - 📝 Tóm tắt bài giảng: tổng quan, các ý chính, thuật ngữ cốt lõi, đúc kết + nút sao chép Markdown.
// - Chỉ gọi Gemini khi người dùng chủ động bấm nút; hiển thị rõ lỗi (chưa nhập key, sai key, hết quota 429, mất mạng)
//   kèm nút mở nhanh trang Cài đặt mà không làm treo video.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;

  let host = null;
  let shadow = null;
  let backdrop = null;
  let modal = null;
  let titleEl = null;
  let badgeEl = null;
  let refreshBtn = null;
  let copyBtn = null;
  let bodyEl = null;

  let shown = false;
  let reqToken = 0;
  let lastAction = null; // { mode: 'explain' | 'summary', sentence?: string }
  let lastMarkdown = "";

  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent || !host) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  function sendMsg(payload, timeoutMs = 30000) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(
        () =>
          done({
            ok: false,
            code: "TIMEOUT",
            error: "Quá thời gian chờ phản hồi từ Gemini. Hãy kiểm tra mạng và thử lại.",
          }),
        timeoutMs
      );
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) {
            return done({
              ok: false,
              error: "Không kết nối được tới tiến trình nền của extension (thử F5 trang).",
            });
          }
          done(res || { ok: false, error: "Không nhận được phản hồi." });
        });
      } catch (e) {
        done({ ok: false, error: "Lỗi gửi yêu cầu AI." });
      }
    });
  }

  function speak(text) {
    try {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(String(text || ""));
      const langCode =
        (ME.engine && ME.engine.getEffectiveSourceLang && ME.engine.getEffectiveSourceLang(text)) ||
        C.sourceLang ||
        "en";
      if (window.MiniEjoyLangs && window.MiniEjoyLangs.pickSpeechVoice) {
        const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
        const picked = window.MiniEjoyLangs.pickSpeechVoice(voices, langCode);
        u.lang = picked.langTag || "en-US";
        if (picked.voice) u.voice = picked.voice;
      } else {
        u.lang = "en-US";
      }
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function openShell(titleText) {
    if (!host) return;
    shown = true;
    mount();
    titleEl.textContent = titleText;
    badgeEl.style.display = "none";
    copyBtn.style.display = "none";
    refreshBtn.style.display = "none";
    lastMarkdown = "";
    backdrop.style.display = "flex";
    if (ME.playerControls && ME.playerControls.onHoverEnter) {
      ME.playerControls.onHoverEnter("ai-modal");
    }
  }

  function close() {
    if (!shown) return;
    shown = false;
    reqToken++;
    if (backdrop) backdrop.style.display = "none";
    if (ME.playerControls && ME.playerControls.onHoverLeave) {
      ME.playerControls.onHoverLeave("ai-modal");
    }
  }

  function renderLoading(message) {
    bodyEl.replaceChildren();
    const box = document.createElement("div");
    box.className = "loading";
    box.textContent = message || "⏳ Đang phân tích bằng Gemini AI…";
    bodyEl.appendChild(box);
  }

  function renderError(errMsg, code) {
    bodyEl.replaceChildren();
    const box = document.createElement("div");
    box.className = "err-box";

    const p = document.createElement("div");
    p.textContent = "⚠️ " + (errMsg || "Không thực hiện được yêu cầu AI.");
    box.appendChild(p);

    const actions = document.createElement("div");
    actions.className = "err-actions";

    if (code === "NO_KEY" || code === "BAD_KEY" || code === "MODEL_NOT_FOUND") {
      const optBtn = document.createElement("button");
      optBtn.type = "button";
      optBtn.className = "btn primary";
      optBtn.textContent = "⚙️ Mở Cài đặt nhập Gemini API key";
      optBtn.addEventListener("click", () => {
        sendMsg({ type: "open-options" }, 4000);
      });
      actions.appendChild(optBtn);
    }

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn";
    retryBtn.textContent = "🔄 Thử lại";
    retryBtn.addEventListener("click", () => rerunCurrent(true));
    actions.appendChild(retryBtn);

    box.appendChild(actions);
    bodyEl.appendChild(box);
  }

  function makeSection(heading, itemsNode) {
    const sec = document.createElement("div");
    sec.className = "sec";
    const h = document.createElement("div");
    h.className = "sec-title";
    h.textContent = heading;
    sec.append(h, itemsNode);
    return sec;
  }

  function renderExplainData(data, cached) {
    bodyEl.replaceChildren();
    badgeEl.textContent = cached ? `${data.model} · từ cache` : data.model;
    badgeEl.style.display = "inline-block";
    refreshBtn.style.display = "inline-block";

    // Câu gốc & bản dịch tự nhiên
    const hero = document.createElement("div");
    hero.className = "hero";
    const en = document.createElement("div");
    en.className = "hero-en";
    en.textContent = data.sentence;
    const vi = document.createElement("div");
    vi.className = "hero-vi";
    vi.textContent = data.translation || "(Chưa có bản dịch)";
    hero.append(en, vi);
    bodyEl.appendChild(hero);

    // Ngữ pháp / cấu trúc
    if (Array.isArray(data.grammar) && data.grammar.length) {
      const list = document.createElement("div");
      for (const g of data.grammar) {
        const row = document.createElement("div");
        row.className = "bullet";
        const b = document.createElement("b");
        b.textContent = g.pattern ? g.pattern + ": " : "";
        row.append(b, document.createTextNode(g.explanation || ""));
        list.appendChild(row);
      }
      bodyEl.appendChild(makeSection("📐 Ngữ pháp & Cấu trúc", list));
    }

    // Thành ngữ / cụm động từ / thuật ngữ
    if (Array.isArray(data.idioms) && data.idioms.length) {
      const list = document.createElement("div");
      for (const idm of data.idioms) {
        const row = document.createElement("div");
        row.className = "bullet";
        const tag = document.createElement("span");
        tag.className = "pill";
        tag.textContent = idm.phrase;
        row.append(tag, document.createTextNode(" " + (idm.meaning || "")));
        list.appendChild(row);
      }
      bodyEl.appendChild(makeSection("🧩 Cụm từ, Thành ngữ & Thuật ngữ", list));
    }

    // Ví dụ tương tự
    if (Array.isArray(data.examples) && data.examples.length) {
      const list = document.createElement("div");
      for (const ex of data.examples) {
        const row = document.createElement("div");
        row.className = "ex-item";
        const top = document.createElement("div");
        top.className = "ex-en";
        top.textContent = ex.en;

        const spk = document.createElement("button");
        spk.type = "button";
        spk.className = "spk-mini";
        spk.textContent = "🔊";
        spk.title = "Nghe câu ví dụ";
        spk.addEventListener("click", () => speak(ex.en));
        top.appendChild(spk);

        row.appendChild(top);
        if (ex.vi) {
          const evi = document.createElement("div");
          evi.className = "ex-vi";
          evi.textContent = ex.vi;
          row.appendChild(evi);
        }
        list.appendChild(row);
      }
      bodyEl.appendChild(makeSection("✨ Ví dụ tương tự", list));
    }
  }

  function buildSummaryMarkdown(data, pageCtx) {
    const lines = [
      `## 📝 Tóm tắt: ${pageCtx.lectureTitle || "Bài giảng"}`,
      pageCtx.courseTitle ? `*Khoá học: ${pageCtx.courseTitle}*` : "",
      "",
      `### Tổng quan`,
      data.overview || "",
      "",
      `### 📌 Các ý chính`,
      ...(data.key_points || []).map((p) => `- ${p}`),
    ];
    if (data.key_terms && data.key_terms.length) {
      lines.push("", `### 🔑 Thuật ngữ quan trọng`);
      for (const t of data.key_terms) {
        lines.push(`- **${t.term}**: ${t.meaning}`);
      }
    }
    if (data.takeaway) {
      lines.push("", `### 🎯 Đúc kết cốt lõi`, `> ${data.takeaway}`);
    }
    return lines.filter((x) => x !== null).join("\n");
  }

  function renderSummaryData(data, cached, pageCtx) {
    bodyEl.replaceChildren();
    const chunkNote = data.chunkCount > 1 ? ` · ${data.chunkCount} phần` : "";
    badgeEl.textContent = `${data.model} · ${data.sentenceCount} câu${chunkNote}${
      cached ? " · từ cache" : ""
    }`;
    badgeEl.style.display = "inline-block";
    refreshBtn.style.display = "inline-block";
    copyBtn.style.display = "inline-block";
    lastMarkdown = buildSummaryMarkdown(data, pageCtx);

    if (data.overview) {
      const hero = document.createElement("div");
      hero.className = "hero";
      const ov = document.createElement("div");
      ov.className = "hero-en";
      ov.textContent = data.overview;
      hero.appendChild(ov);
      bodyEl.appendChild(hero);
    }

    if (Array.isArray(data.key_points) && data.key_points.length) {
      const list = document.createElement("div");
      for (const pt of data.key_points) {
        const row = document.createElement("div");
        row.className = "bullet";
        row.textContent = "• " + pt;
        list.appendChild(row);
      }
      bodyEl.appendChild(makeSection("📌 Các ý chính trong bài", list));
    }

    if (Array.isArray(data.key_terms) && data.key_terms.length) {
      const list = document.createElement("div");
      for (const t of data.key_terms) {
        const row = document.createElement("div");
        row.className = "bullet";
        const tag = document.createElement("span");
        tag.className = "pill";
        tag.textContent = t.term;
        row.append(tag, document.createTextNode(" " + (t.meaning || "")));
        list.appendChild(row);
      }
      bodyEl.appendChild(makeSection("🔑 Thuật ngữ cần nắm", list));
    }

    if (data.takeaway) {
      const tk = document.createElement("div");
      tk.className = "takeaway";
      tk.textContent = "🎯 Ghi nhớ: " + data.takeaway;
      bodyEl.appendChild(tk);
    }
  }

  async function showExplainSentence(customSentence = "", forceRefresh = false) {
    const ctxInfo =
      ME.engine && ME.engine.getSurroundingContext
        ? ME.engine.getSurroundingContext(customSentence)
        : { sentence: customSentence, before: [], after: [] };

    if (!ctxInfo.sentence) {
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("Chưa có câu phụ đề tiếng Anh nào đang hiển thị để giải thích.", 2500);
      }
      return;
    }

    lastAction = { mode: "explain", sentence: ctxInfo.sentence };
    const myToken = ++reqToken;
    openShell("💡 Giải thích câu bằng AI");
    renderLoading("⏳ Đang phân tích cấu trúc ngữ pháp & ngữ cảnh…");

    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    const fromLang =
      (ME.engine &&
        ME.engine.getEffectiveSourceLang &&
        ME.engine.getEffectiveSourceLang(ctxInfo.sentence)) ||
      C.sourceLang ||
      "en";
    const res = await sendMsg({
      type: "ai-explain-sentence",
      sentence: ctxInfo.sentence,
      from: fromLang,
      to: C.targetLang || "vi",
      surroundingBefore: ctxInfo.before,
      surroundingAfter: ctxInfo.after,
      courseTitle: pageCtx.courseTitle || "",
      lectureTitle: pageCtx.lectureTitle || "",
      model: C.geminiModel || "gemini-2.5-flash",
      forceRefresh,
    });

    if (myToken !== reqToken || !shown) return;
    if (!res || !res.ok || !res.data) {
      renderError(res && res.error, res && res.code);
      return;
    }
    renderExplainData(res.data, !!res.cached);
  }

  async function showLectureSummary(forceRefresh = false) {
    const timeline = (ME.engine && ME.engine.getTimeline && ME.engine.getTimeline()) || [];
    const sentences = timeline.map((it) => it.text).filter(Boolean);

    lastAction = { mode: "summary" };
    const myToken = ++reqToken;
    openShell("📝 Tóm tắt bài giảng bằng AI");

    if (sentences.length < 2) {
      renderError(
        "Chưa có đủ dữ liệu phụ đề để tóm tắt (trên Udemy/YouTube không có file VTT trước, hãy xem qua vài câu rồi bấm Tóm tắt).",
        "TOO_SHORT"
      );
      return;
    }

    renderLoading(`⏳ Đang tóm tắt nội dung từ ${sentences.length} câu phụ đề…`);
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    const res = await sendMsg(
      {
        type: "ai-summarize-lecture",
        sentences,
        courseTitle: pageCtx.courseTitle || "",
        lectureTitle: pageCtx.lectureTitle || "",
        model: C.geminiModel || "gemini-2.5-flash",
        forceRefresh,
      },
      60000
    );

    if (myToken !== reqToken || !shown) return;
    if (!res || !res.ok || !res.data) {
      renderError(res && res.error, res && res.code);
      return;
    }
    renderSummaryData(res.data, !!res.cached, pageCtx);
  }

  function rerunCurrent(forceRefresh) {
    if (!lastAction) return;
    if (lastAction.mode === "explain") {
      showExplainSentence(lastAction.sentence || "", forceRefresh);
    } else if (lastAction.mode === "summary") {
      showLectureSummary(forceRefresh);
    }
  }

  function init() {
    if (host) return;
    try {
      for (const old of document.querySelectorAll('[data-mini-ejoy-host="ai-modal"]')) {
        if (old.parentNode) old.parentNode.removeChild(old);
      }
    } catch (e) {}
    host = document.createElement("div");
    host.setAttribute("data-mini-ejoy-host", "ai-modal");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .backdrop{position:fixed;inset:0;display:none;align-items:center;justify-content:center;
          background:rgba(10,12,20,.55);backdrop-filter:blur(3px);pointer-events:auto;padding:16px;}
        .modal{width:min(560px,calc(100vw - 24px));max-height:min(80vh,640px);display:flex;
          flex-direction:column;background:#ffffff;color:#1f2330;border-radius:14px;
          box-shadow:0 20px 60px rgba(0,0,0,.45);border:1px solid #e5e7ef;
          font:14px/1.5 system-ui,"Segoe UI",Arial,sans-serif;overflow:hidden;}
        .head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid #eceef5;
          background:#fafbfe;}
        .title{font-weight:700;font-size:16px;color:#1f2330;}
        .badge{display:none;font-size:11.5px;font-weight:600;color:#5a3df0;background:#efeaff;
          padding:2px 8px;border-radius:999px;}
        .spacer{margin-left:auto;}
        .btn{border:1px solid #dfe2ec;background:#fff;color:#2b3045;border-radius:7px;
          padding:5px 10px;font:600 12px system-ui,sans-serif;cursor:pointer;}
        .btn:hover{background:#f3f4f9;}
        .btn.primary{background:#6a4cff;border-color:#6a4cff;color:#fff;}
        .close{border:0;background:transparent;color:#8c93a8;font-size:22px;line-height:1;
          cursor:pointer;padding:2px 6px;border-radius:6px;}
        .close:hover{background:#eef0f6;color:#1f2330;}
        .body{padding:14px 16px 16px;overflow:auto;display:flex;flex-direction:column;gap:12px;}
        .loading{padding:26px 12px;text-align:center;color:#5a3df0;font-weight:600;}
        .err-box{padding:14px;border-radius:10px;background:#fff5f5;border:1px solid #fecaca;color:#991b1b;}
        .err-actions{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;}
        .hero{padding:11px 13px;border-radius:10px;background:#f5f3ff;border:1px solid #e4ddff;}
        .hero-en{font-weight:600;font-size:15px;color:#252a40;}
        .hero-vi{color:#5a3df0;font-weight:600;margin-top:4px;font-size:14.5px;}
        .sec-title{font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.3px;
          color:#6b7280;margin-bottom:6px;}
        .bullet{margin-top:5px;color:#2d3348;}
        .pill{display:inline-block;font-weight:600;font-size:12.5px;color:#c2410c;
          background:#fff7ed;border:1px solid #fed7aa;padding:1px 7px;border-radius:5px;}
        .ex-item{padding:7px 10px;border-radius:8px;background:#f8f9fc;border:1px solid #eceef5;margin-top:6px;}
        .ex-en{font-weight:600;color:#252a40;display:flex;align-items:center;justify-content:space-between;gap:8px;}
        .ex-vi{color:#5b6178;font-size:13px;margin-top:2px;}
        .spk-mini{border:0;background:#efeaff;color:#5a3df0;border-radius:6px;cursor:pointer;
          padding:2px 6px;font-size:12.5px;}
        .takeaway{padding:10px 12px;border-radius:9px;background:#ecfdf3;border:1px solid #a7f3d0;
          color:#0f6838;font-weight:600;}
      </style>
      <div class="backdrop" role="dialog" aria-modal="true">
        <div class="modal">
          <div class="head">
            <span class="title"></span>
            <span class="badge"></span>
            <span class="spacer"></span>
            <button class="btn copy-btn" type="button">📋 Sao chép</button>
            <button class="btn refresh-btn" type="button" title="Gọi lại Gemini bỏ qua cache">🔄 Làm mới</button>
            <button class="close" type="button" aria-label="Đóng">×</button>
          </div>
          <div class="body"></div>
        </div>
      </div>`;

    backdrop = shadow.querySelector(".backdrop");
    modal = shadow.querySelector(".modal");
    titleEl = shadow.querySelector(".title");
    badgeEl = shadow.querySelector(".badge");
    copyBtn = shadow.querySelector(".copy-btn");
    refreshBtn = shadow.querySelector(".refresh-btn");
    bodyEl = shadow.querySelector(".body");

    shadow.querySelector(".close").addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    refreshBtn.addEventListener("click", () => rerunCurrent(true));
    copyBtn.addEventListener("click", async () => {
      if (!lastMarkdown || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(lastMarkdown);
        copyBtn.textContent = "✓ Đã chép";
        setTimeout(() => {
          copyBtn.textContent = "📋 Sao chép";
        }, 1800);
      } catch (e) {}
    });

    document.addEventListener(
      "keydown",
      (e) => {
        if (shown && (e.key === "Escape" || e.key === "Esc")) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      },
      true
    );
    document.addEventListener("fullscreenchange", () => {
      if (shown) mount();
    });
    document.addEventListener("webkitfullscreenchange", () => {
      if (shown) mount();
    });
  }

  ME.aiModal = {
    init,
    close,
    isOpen: () => shown,
    explainSentence: showExplainSentence,
    summarizeLecture: showLectureSummary,
  };
})();
