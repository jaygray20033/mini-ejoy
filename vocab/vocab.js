// Trang Sổ từ vựng & Bookmark câu (IndexedDB qua service worker):
// Hỗ trợ chuyển tab Từ vựng / Câu đánh dấu, tìm kiếm, lọc theo khoá học, nghe phát âm,
// mở lại đúng bài học/thời điểm và xuất Anki TSV / CSV.
(() => {
  const $ = (id) => document.getElementById(id);
  let allWords = [];
  let allBookmarks = [];
  let activeTab = "words"; // words | bookmarks
  let audioEl = null;

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    });
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function buildJumpUrl(item) {
    const raw = String(item.courseUrl || "").trim();
    if (!raw) return "";
    try {
      const u = new URL(raw);
      if (item.timestamp > 0 && /(^|\.)youtube\.com$/i.test(u.hostname)) {
        u.searchParams.set("t", `${item.timestamp}s`);
      }
      return u.href;
    } catch (e) {
      return raw;
    }
  }

  function speakText(text, audioUrl = "") {
    if (audioEl) {
      try {
        audioEl.pause();
      } catch (e) {}
      audioEl = null;
    }
    if (audioUrl) {
      try {
        audioEl = new Audio(audioUrl);
        audioEl.play().catch(() => tts(text));
        return;
      } catch (e) {}
    }
    tts(text);
  }

  function tts(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text || ""));
    u.lang = "en-US";
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  }

  function activeDataset() {
    return activeTab === "bookmarks" ? allBookmarks : allWords;
  }

  function populateCourseFilter() {
    const sel = $("courseFilter");
    const prev = sel.value;
    const courses = [...new Set(activeDataset().map((x) => x.courseTitle).filter(Boolean))];
    sel.replaceChildren();
    const optAll = document.createElement("option");
    optAll.value = "";
    optAll.textContent = "Tất cả khoá học / nguồn";
    sel.appendChild(optAll);
    for (const c of courses) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      sel.appendChild(opt);
    }
    if (courses.includes(prev)) sel.value = prev;
  }

  function filteredItems() {
    const q = ($("searchInput").value || "").trim().toLowerCase();
    const course = $("courseFilter").value;
    return activeDataset().filter((item) => {
      if (course && item.courseTitle !== course) return false;
      if (!q) return true;
      return [
        item.word,
        item.lemma,
        item.meaning_vi,
        item.definition_en,
        item.sentence_en,
        item.sentence_vi,
        item.lectureTitle,
        item.courseTitle,
      ].some((f) => String(f || "").toLowerCase().includes(q));
    });
  }

  function updateCounts() {
    $("totalWords").textContent = String(allWords.length);
    $("totalBookmarks").textContent = String(allBookmarks.length);
    $("tabWordsCount").textContent = String(allWords.length);
    $("tabBookmarksCount").textContent = String(allBookmarks.length);
    $("tabWords").classList.toggle("active", activeTab === "words");
    $("tabBookmarks").classList.toggle("active", activeTab === "bookmarks");
  }

  function renderMetaRow(item) {
    const meta = document.createElement("div");
    meta.className = "meta";
    const srcLabel = [item.courseTitle, item.lectureTitle].filter(Boolean).join(" · ");
    const timeStr = item.timestamp ? ` (${formatTime(item.timestamp)})` : "";
    const leftMeta = document.createElement("span");
    leftMeta.textContent = (srcLabel || "Bài học") + timeStr;
    meta.appendChild(leftMeta);

    const jumpUrl = buildJumpUrl(item);
    if (jumpUrl) {
      const link = document.createElement("a");
      link.href = jumpUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "▶ Mở lại bài học";
      meta.appendChild(link);
    }
    return meta;
  }

  function renderWords(list, items) {
    for (const item of items) {
      const card = document.createElement("div");
      card.className = "item";

      const head = document.createElement("div");
      head.className = "item-head";

      const w = document.createElement("span");
      w.className = "word";
      w.textContent = item.word;
      head.appendChild(w);

      if (item.ipa) {
        const ipa = document.createElement("span");
        ipa.className = "ipa";
        ipa.textContent = item.ipa;
        head.appendChild(ipa);
      }
      if (item.pos) {
        const pos = document.createElement("span");
        pos.className = "pos";
        pos.textContent = item.pos;
        head.appendChild(pos);
      }

      const actions = document.createElement("div");
      actions.className = "item-actions";

      const speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "sm-btn";
      speakBtn.textContent = "🔊 Nghe";
      speakBtn.addEventListener("click", () => speakText(item.word, item.audio));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sm-btn danger";
      delBtn.textContent = "Xoá";
      delBtn.addEventListener("click", async () => {
        await send({ type: "vocab-remove", id: item.id });
        allWords = allWords.filter((x) => x.id !== item.id);
        populateCourseFilter();
        render();
      });

      actions.append(speakBtn, delBtn);
      head.appendChild(actions);
      card.appendChild(head);

      if (item.meaning_vi) {
        const m = document.createElement("div");
        m.className = "meaning";
        m.textContent = item.meaning_vi;
        card.appendChild(m);
      }
      if (item.definition_en) {
        const d = document.createElement("div");
        d.className = "def";
        d.textContent = item.definition_en;
        card.appendChild(d);
      }
      if (item.sentence_en) {
        const sBox = document.createElement("div");
        sBox.className = "sentence";
        const sEn = document.createElement("div");
        sEn.textContent = item.sentence_en;
        sBox.appendChild(sEn);
        if (item.sentence_vi) {
          const sVi = document.createElement("div");
          sVi.className = "vi";
          sVi.textContent = item.sentence_vi;
          sBox.appendChild(sVi);
        }
        card.appendChild(sBox);
      }

      card.appendChild(renderMetaRow(item));
      list.appendChild(card);
    }
  }

  function renderBookmarks(list, items) {
    for (const item of items) {
      const card = document.createElement("div");
      card.className = "item";

      const sBox = document.createElement("div");
      sBox.className = "sentence bm-main";
      const sEn = document.createElement("div");
      sEn.textContent = item.sentence_en;
      sBox.appendChild(sEn);
      if (item.sentence_vi) {
        const sVi = document.createElement("div");
        sVi.className = "vi";
        sVi.textContent = item.sentence_vi;
        sBox.appendChild(sVi);
      }
      card.appendChild(sBox);

      const meta = renderMetaRow(item);
      const actions = document.createElement("div");
      actions.className = "item-actions";

      const speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "sm-btn";
      speakBtn.textContent = "🔊 Đọc câu";
      speakBtn.addEventListener("click", () => speakText(item.sentence_en));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sm-btn danger";
      delBtn.textContent = "Xoá";
      delBtn.addEventListener("click", async () => {
        await send({ type: "bookmark-remove", id: item.id });
        allBookmarks = allBookmarks.filter((x) => x.id !== item.id);
        populateCourseFilter();
        render();
      });

      actions.append(speakBtn, delBtn);
      meta.appendChild(actions);
      card.appendChild(meta);
      list.appendChild(card);
    }
  }

  function render() {
    updateCounts();
    const list = $("vocabList");
    list.replaceChildren();

    const items = filteredItems();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      if (activeDataset().length) {
        empty.textContent = "Không tìm thấy mục nào khớp bộ lọc.";
      } else if (activeTab === "bookmarks") {
        empty.textContent =
          "Chưa có câu Bookmark nào. Khi xem video, nhấn Alt + B hoặc bấm nút 🔖 dưới phụ đề để lưu câu cần ôn.";
      } else {
        empty.textContent =
          "Chưa có từ vựng nào được lưu. Khi xem video, hãy rê hoặc click vào từ tiếng Anh trên phụ đề rồi bấm ⭐ Lưu từ.";
      }
      list.appendChild(empty);
      return;
    }

    if (activeTab === "bookmarks") renderBookmarks(list, items);
    else renderWords(list, items);
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvCell(val) {
    const s = String(val == null ? "" : val).replace(/"/g, '""');
    return `"${s}"`;
  }

  function exportCsv() {
    if (activeTab === "bookmarks") {
      const header = ["sentence_en", "sentence_vi", "courseTitle", "lectureTitle", "timestamp", "courseUrl"];
      const rows = [header.join(",")];
      for (const it of allBookmarks) rows.push(header.map((k) => csvCell(it[k])).join(","));
      downloadFile("mini-ejoy-bookmarks.csv", "\uFEFF" + rows.join("\r\n"), "text/csv;charset=utf-8");
      return;
    }
    const header = [
      "word",
      "lemma",
      "ipa",
      "pos",
      "meaning_vi",
      "definition_en",
      "sentence_en",
      "sentence_vi",
      "courseTitle",
      "lectureTitle",
      "timestamp",
      "courseUrl",
    ];
    const rows = [header.join(",")];
    for (const it of allWords) rows.push(header.map((k) => csvCell(it[k])).join(","));
    downloadFile("mini-ejoy-vocab.csv", "\uFEFF" + rows.join("\r\n"), "text/csv;charset=utf-8");
  }

  function exportAnkiTsv() {
    const cleanTab = (s) =>
      String(s == null ? "" : s)
        .replace(/[\t\r\n]+/g, " ")
        .trim();
    const lines = [];
    if (activeTab === "bookmarks") {
      for (const it of allBookmarks) {
        const tag = cleanTab(it.courseTitle || "mini-ejoy-sentence").replace(/\s+/g, "_");
        lines.push(`${cleanTab(it.sentence_en)}\t${cleanTab(it.sentence_vi)}\t${tag}`);
      }
      downloadFile(
        "mini-ejoy-bookmarks-anki.tsv",
        lines.join("\n"),
        "text/tab-separated-values;charset=utf-8"
      );
      return;
    }
    for (const it of allWords) {
      const front = it.ipa ? `${cleanTab(it.word)} ${cleanTab(it.ipa)}` : cleanTab(it.word);
      const backParts = [
        cleanTab(it.meaning_vi),
        cleanTab(it.definition_en),
        it.sentence_en ? `VD: ${cleanTab(it.sentence_en)}` : "",
        it.sentence_vi ? `(${cleanTab(it.sentence_vi)})` : "",
      ].filter(Boolean);
      const tag = cleanTab(it.courseTitle || "mini-ejoy").replace(/\s+/g, "_");
      lines.push(`${front}\t${backParts.join("<br>")}\t${tag}`);
    }
    downloadFile("mini-ejoy-anki.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
  }

  function switchTab(tab) {
    activeTab = tab;
    populateCourseFilter();
    render();
  }

  async function init() {
    if (location.hash === "#bookmarks") activeTab = "bookmarks";

    const [wRes, bRes] = await Promise.all([
      send({ type: "vocab-list" }),
      send({ type: "bookmark-list" }),
    ]);
    allWords = wRes && wRes.ok && Array.isArray(wRes.items) ? wRes.items : [];
    allBookmarks = bRes && bRes.ok && Array.isArray(bRes.items) ? bRes.items : [];

    populateCourseFilter();
    render();

    $("tabWords").addEventListener("click", () => switchTab("words"));
    $("tabBookmarks").addEventListener("click", () => switchTab("bookmarks"));
    $("searchInput").addEventListener("input", render);
    $("courseFilter").addEventListener("change", render);
    $("exportCsv").addEventListener("click", exportCsv);
    $("exportAnki").addEventListener("click", exportAnkiTsv);
    $("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());
  }

  init();
})();
