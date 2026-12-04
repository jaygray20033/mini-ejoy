// Bảng Transcript song ngữ bên cạnh (Phase 5):
// - Nằm trong Shadow DOM riêng ở cạnh phải màn hình (hỗ trợ cả Fullscreen).
// - Với trang có VTT/track (Coursera): hiện toàn bộ danh sách câu Anh–Việt của bài giảng.
// - Với trang DOM trực tiếp (Udemy/YouTube): hiện lịch sử các câu đã phát theo thời gian thực.
// - Click vào bất kỳ câu nào -> tua video nhảy ngay tới thời điểm đó.
// - Tự động tô sáng & cuộn mượt theo câu đang phát; có ô tìm kiếm và nút Bookmark từng câu.
(() => {
  const ME = window.MiniEjoy;

  let host = null;
  let shadow = null;
  let panel = null;
  let countEl = null;
  let noteEl = null;
  let searchInput = null;
  let translateBtn = null;
  let listEl = null;

  let openState = false;
  let lastStructureKey = "";
  let activeIndex = -1;
  let userInteractingUntil = 0;
  let rowElements = []; // [{ item, rowEl, viEl, bmBtn }]
  let syncTimer = 0;

  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent || !host) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    }
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function getItems() {
    if (!ME.engine || !ME.engine.getTimeline) return [];
    return ME.engine.getTimeline() || [];
  }

  function findActiveIdx(items) {
    const v = ME.engine && ME.engine.state && ME.engine.state.video;
    if (!v || !items.length) return -1;
    const vt = Number(v.currentTime) || 0;
    for (let i = items.length - 1; i >= 0; i--) {
      if (vt >= items[i].start - 0.25 && vt <= items[i].end + 0.5) {
        return i;
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].start <= vt) return i;
    }
    return -1;
  }

  function buildListIfNeeded(force = false) {
    if (!openState || !listEl) return;
    const items = getItems();
    const query = ((searchInput && searchInput.value) || "").trim().toLowerCase();
    const isFull = ME.engine && ME.engine.hasFullTranscript && ME.engine.hasFullTranscript();
    const firstText = items[0] ? items[0].text : "";
    const lastText = items[items.length - 1] ? items[items.length - 1].text : "";
    const structKey = `${isFull ? "full" : "live"}|${items.length}|${firstText}|${lastText}|${query}`;

    if (!force && structKey === lastStructureKey) {
      updateLiveStates(items);
      return;
    }
    lastStructureKey = structKey;

    if (countEl) {
      countEl.textContent = isFull ? `${items.length} câu` : `Đã ghi ${items.length} câu`;
    }
    if (noteEl) {
      noteEl.style.display = isFull ? "none" : "block";
      noteEl.textContent =
        "Trang này phát phụ đề trực tiếp (không có file VTT trước) — các câu đã qua được ghi lại bên dưới để bạn bấm tua lại.";
    }

    listEl.replaceChildren();
    rowElements = [];

    const filtered = items.filter((it) => {
      if (!query) return true;
      const vi = it.viText || (ME.translator && ME.translator.peek(it.text)) || "";
      return (
        it.text.toLowerCase().includes(query) ||
        String(vi).toLowerCase().includes(query)
      );
    });

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = items.length
        ? "Không tìm thấy câu nào khớp từ khoá."
        : "Chưa có dữ liệu phụ đề. Hãy bật CC tiếng Anh và phát video.";
      listEl.appendChild(empty);
      activeIndex = -1;
      return;
    }

    for (const item of filtered) {
      const row = document.createElement("div");
      row.className = "t-row";
      row.dataset.idx = String(item.index);

      const top = document.createElement("div");
      top.className = "t-top";

      const time = document.createElement("span");
      time.className = "t-time";
      time.textContent = formatTime(item.start);

      const actions = document.createElement("span");
      actions.className = "t-actions";

      const aiBtn = document.createElement("button");
      aiBtn.type = "button";
      aiBtn.className = "t-ai";
      aiBtn.title = "💡 Giải thích câu này bằng AI";
      aiBtn.textContent = "💡";

      const bm = document.createElement("button");
      bm.type = "button";
      bm.className = "t-bm";
      bm.title = "Lưu Bookmark câu này";
      const isBm = ME.engine && ME.engine.isBookmarked && ME.engine.isBookmarked(item.text);
      bm.textContent = isBm ? "★" : "🔖";
      bm.classList.toggle("saved", !!isBm);

      actions.append(aiBtn, bm);
      top.append(time, actions);

      const en = document.createElement("div");
      en.className = "t-en";
      en.textContent = item.text;

      const vi = document.createElement("div");
      vi.className = "t-vi";
      const cachedVi = item.viText || (ME.translator && ME.translator.peek(item.text)) || "";
      vi.textContent = cachedVi;
      vi.style.display = cachedVi ? "block" : "none";

      row.append(top, en, vi);
      listEl.appendChild(row);
      rowElements.push({ item, rowEl: row, viEl: vi, bmBtn: bm });
    }

    activeIndex = -1;
    updateLiveStates(items);
  }

  function updateLiveStates(items) {
    if (!openState || !rowElements.length) return;
    const curIdx = findActiveIdx(items);
    const activeChanged = curIdx !== activeIndex;
    activeIndex = curIdx;

    let activeRowEl = null;
    for (const entry of rowElements) {
      const isCur = entry.item.index === curIdx;
      entry.rowEl.classList.toggle("active", isCur);
      if (isCur) activeRowEl = entry.rowEl;

      const vi =
        entry.item.viText || (ME.translator && ME.translator.peek(entry.item.text)) || "";
      if (vi && entry.viEl.textContent !== vi) {
        entry.viEl.textContent = vi;
        entry.viEl.style.display = "block";
      }

      const isBm =
        ME.engine && ME.engine.isBookmarked && ME.engine.isBookmarked(entry.item.text);
      const wantLabel = isBm ? "★" : "🔖";
      if (entry.bmBtn.textContent !== wantLabel) {
        entry.bmBtn.textContent = wantLabel;
        entry.bmBtn.classList.toggle("saved", !!isBm);
      }
    }

    if (
      activeChanged &&
      activeRowEl &&
      Date.now() > userInteractingUntil &&
      !(searchInput && searchInput.value.trim()) &&
      typeof activeRowEl.scrollIntoView === "function"
    ) {
      try {
        activeRowEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } catch (e) {
        /* bỏ qua trong môi trường test */
      }
    }
  }

  async function translateVisibleUntranslated() {
    if (!openState || !rowElements.length || !ME.translator) return;
    const listRect = listEl.getBoundingClientRect ? listEl.getBoundingClientRect() : null;
    const candidates = [];

    for (const entry of rowElements) {
      if (entry.viEl.textContent) continue;
      if (listRect && listRect.height > 0 && entry.rowEl.getBoundingClientRect) {
        const r = entry.rowEl.getBoundingClientRect();
        if (r.bottom < listRect.top - 120 || r.top > listRect.bottom + 240) continue;
      }
      candidates.push(entry.item.text);
      if (candidates.length >= 12) break;
    }

    if (!candidates.length) {
      // Nếu vùng đang nhìn đã dịch hết, lấy tiếp 12 câu chưa dịch đầu tiên trong danh sách
      for (const entry of rowElements) {
        if (!entry.viEl.textContent) {
          candidates.push(entry.item.text);
          if (candidates.length >= 12) break;
        }
      }
    }

    if (!candidates.length) return;
    if (translateBtn) {
      translateBtn.disabled = true;
      translateBtn.textContent = "Đang dịch…";
    }
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    await ME.translator.prefetchBatch(candidates, pageCtx);
    if (translateBtn) {
      translateBtn.disabled = false;
      translateBtn.textContent = "🌐 Dịch 12 câu";
    }
    updateLiveStates(getItems());
  }

  function open() {
    if (!host) return;
    openState = true;
    mount();
    panel.style.display = "flex";
    lastStructureKey = "";
    buildListIfNeeded(true);
    clearInterval(syncTimer);
    syncTimer = setInterval(() => {
      if (openState) buildListIfNeeded(false);
    }, 350);
  }

  function close() {
    openState = false;
    clearInterval(syncTimer);
    syncTimer = 0;
    if (panel) panel.style.display = "none";
    if (ME.engine && ME.overlay) ME.overlay.render(ME.engine.state);
  }

  function toggle() {
    if (openState) close();
    else open();
    return openState;
  }

  function onPanelClick(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    const closeBtn = path.find((el) => el && el.classList && el.classList.contains("t-close"));
    if (closeBtn) {
      e.preventDefault();
      close();
      return;
    }

    const trBtn = path.find((el) => el && el.classList && el.classList.contains("t-tr-btn"));
    if (trBtn) {
      e.preventDefault();
      translateVisibleUntranslated();
      return;
    }

    const sumBtn = path.find((el) => el && el.classList && el.classList.contains("t-sum-btn"));
    if (sumBtn) {
      e.preventDefault();
      if (ME.aiModal && ME.aiModal.summarizeLecture) ME.aiModal.summarizeLecture();
      return;
    }

    const aiBtn = path.find((el) => el && el.classList && el.classList.contains("t-ai"));
    if (aiBtn) {
      e.preventDefault();
      e.stopPropagation();
      const row = path.find((el) => el && el.classList && el.classList.contains("t-row"));
      const entry = rowElements.find((x) => x.rowEl === row);
      if (entry && ME.aiModal && ME.aiModal.explainSentence) {
        ME.aiModal.explainSentence(entry.item.text);
      }
      return;
    }

    const bmBtn = path.find((el) => el && el.classList && el.classList.contains("t-bm"));
    if (bmBtn) {
      e.preventDefault();
      e.stopPropagation();
      const row = path.find((el) => el && el.classList && el.classList.contains("t-row"));
      const entry = rowElements.find((x) => x.rowEl === row);
      if (entry && ME.engine && ME.engine.toggleBookmark) {
        const vi =
          entry.item.viText || (ME.translator && ME.translator.peek(entry.item.text)) || "";
        ME.engine
          .toggleBookmark({
            sentence_en: entry.item.text,
            sentence_vi: vi,
            timestamp: Math.round(entry.item.start),
          })
          .then(() => updateLiveStates(getItems()));
      }
      return;
    }

    const row = path.find((el) => el && el.classList && el.classList.contains("t-row"));
    if (row) {
      const entry = rowElements.find((x) => x.rowEl === row);
      if (entry && ME.engine && ME.engine.seekTo) {
        ME.engine.seekTo(entry.item.start + 0.02, true);
        updateLiveStates(getItems());
      }
    }
  }

  function init() {
    if (host) return;
    try {
      for (const old of document.querySelectorAll('[data-mini-ejoy-host="transcript"]')) {
        if (old.parentNode) old.parentNode.removeChild(old);
      }
    } catch (e) {}
    host = document.createElement("div");
    host.setAttribute("data-mini-ejoy-host", "transcript");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .panel{position:fixed;right:14px;top:56px;bottom:56px;display:none;
          flex-direction:column;width:min(370px,calc(100vw - 28px));
          background:rgba(20,23,36,.95);color:#f3f4f8;border:1px solid rgba(255,255,255,.14);
          border-radius:14px;box-shadow:0 16px 48px rgba(0,0,0,.5);pointer-events:auto;
          font:13.5px/1.42 system-ui,"Segoe UI",Arial,sans-serif;backdrop-filter:blur(10px);
          overflow:hidden;}
        .head{display:flex;align-items:center;gap:8px;padding:11px 13px;
          border-bottom:1px solid rgba(255,255,255,.1);}
        .title{font-weight:700;font-size:14.5px;}
        .badge{font-size:11.5px;color:#c4b5fd;background:rgba(106,76,255,.24);
          padding:2px 7px;border-radius:999px;}
        .t-tr-btn,.t-sum-btn{border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);
          color:#fff;border-radius:7px;padding:4px 8px;font:600 11.5px system-ui,sans-serif;cursor:pointer;}
        .t-tr-btn{margin-left:auto;}
        .t-tr-btn:hover,.t-sum-btn:hover{background:rgba(106,76,255,.5);}
        .t-close{border:0;background:transparent;color:#9ca3af;font-size:20px;line-height:1;
          cursor:pointer;padding:2px 6px;border-radius:6px;}
        .t-close:hover{background:rgba(255,255,255,.1);color:#fff;}
        .search-wrap{padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.08);}
        .search{width:100%;box-sizing:border-box;padding:7px 10px;border-radius:8px;
          border:1px solid rgba(255,255,255,.15);background:rgba(0,0,0,.28);color:#fff;
          font:13px system-ui,sans-serif;outline:none;}
        .search:focus{border-color:#8b5cf6;}
        .note{display:none;padding:7px 12px;font-size:12px;color:#fcd34d;
          background:rgba(245,158,11,.12);border-bottom:1px solid rgba(255,255,255,.08);}
        .list{flex:1;overflow:auto;padding:6px 8px;}
        .t-row{padding:8px 10px;border-radius:9px;cursor:pointer;margin-bottom:4px;
          border:1px solid transparent;transition:background .12s,border-color .12s;}
        .t-row:hover{background:rgba(255,255,255,.07);}
        .t-row.active{background:rgba(106,76,255,.24);border-color:rgba(139,92,246,.6);}
        .t-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:3px;}
        .t-time{font-size:11.5px;font-variant-numeric:tabular-nums;color:#a5b4fc;
          background:rgba(99,102,241,.18);padding:1px 6px;border-radius:4px;}
        .t-actions{display:inline-flex;align-items:center;gap:2px;}
        .t-bm,.t-ai{border:0;background:transparent;color:#9ca3af;cursor:pointer;font-size:13px;
          padding:1px 5px;border-radius:4px;}
        .t-bm:hover,.t-ai:hover{background:rgba(255,255,255,.12);color:#fff;}
        .t-bm.saved{color:#fbbf24;}
        .t-en{color:#f9fafb;font-weight:500;}
        .t-vi{color:#fde68a;font-size:13px;margin-top:3px;}
        .empty{padding:28px 14px;text-align:center;color:#9ca3af;font-size:13px;}
      </style>
      <aside class="panel" role="complementary" aria-label="Transcript song ngữ">
        <div class="head">
          <span class="title">📜 Transcript</span>
          <span class="badge count">0 câu</span>
          <button class="t-tr-btn" type="button" title="Dịch trước 12 câu đang xem">🌐 Dịch 12</button>
          <button class="t-sum-btn" type="button" title="Tóm tắt toàn bài giảng bằng Gemini AI">📝 Tóm tắt</button>
          <button class="t-close" type="button" title="Đóng (Alt + H)" aria-label="Đóng">×</button>
        </div>
        <div class="search-wrap">
          <input class="search" type="search" placeholder="Tìm từ / câu trong bài giảng…">
        </div>
        <div class="note"></div>
        <div class="list"></div>
      </aside>`;

    panel = shadow.querySelector(".panel");
    countEl = shadow.querySelector(".count");
    noteEl = shadow.querySelector(".note");
    searchInput = shadow.querySelector(".search");
    translateBtn = shadow.querySelector(".t-tr-btn");
    listEl = shadow.querySelector(".list");

    shadow.addEventListener("click", onPanelClick);
    if (searchInput) {
      searchInput.addEventListener("input", () => buildListIfNeeded(true));
      searchInput.addEventListener("keydown", (e) => e.stopPropagation());
    }
    if (listEl) {
      listEl.addEventListener("wheel", () => {
        userInteractingUntil = Date.now() + 4500;
      });
      listEl.addEventListener("mouseenter", () => {
        userInteractingUntil = Date.now() + 3000;
      });
    }

    document.addEventListener("fullscreenchange", () => {
      if (openState) mount();
    });
    document.addEventListener("webkitfullscreenchange", () => {
      if (openState) mount();
    });

    if (ME.engine && ME.engine.subscribe) {
      ME.engine.subscribe(() => {
        if (openState) buildListIfNeeded(false);
      });
    }
  }

  ME.transcriptPanel = {
    init,
    open,
    close,
    toggle,
    isOpen: () => openState,
  };
})();
