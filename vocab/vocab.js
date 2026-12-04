// Trang Sổ từ vựng: đọc danh sách từ lưu trong IndexedDB (qua service worker),
// hỗ trợ tìm kiếm, lọc theo khoá học, nghe phát âm, nhảy lại bài học và xuất Anki TSV / CSV.
(() => {
  const $ = (id) => document.getElementById(id);
  let allItems = [];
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

  function speakWord(item) {
    if (audioEl) {
      try {
        audioEl.pause();
      } catch (e) {}
      audioEl = null;
    }
    if (item.audio) {
      try {
        audioEl = new Audio(item.audio);
        audioEl.play().catch(() => tts(item.word));
        return;
      } catch (e) {}
    }
    tts(item.word);
  }

  function tts(text) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text || ""));
    u.lang = "en-US";
    u.rate = 0.9;
    window.speechSynthesis.speak(u);
  }

  function populateCourseFilter() {
    const sel = $("courseFilter");
    const prev = sel.value;
    const courses = [...new Set(allItems.map((x) => x.courseTitle).filter(Boolean))];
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
    return allItems.filter((item) => {
      if (course && item.courseTitle !== course) return false;
      if (!q) return true;
      return [
        item.word,
        item.lemma,
        item.meaning_vi,
        item.definition_en,
        item.sentence_en,
        item.lectureTitle,
        item.courseTitle,
      ].some((f) => String(f || "").toLowerCase().includes(q));
    });
  }

  function render() {
    $("totalCount").textContent = String(allItems.length);
    const list = $("vocabList");
    list.replaceChildren();

    const items = filteredItems();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = allItems.length
        ? "Không tìm thấy từ nào khớp bộ lọc."
        : "Chưa có từ vựng nào được lưu. Khi xem video, hãy rê hoặc click vào từ tiếng Anh trên phụ đề rồi bấm ⭐ Lưu từ.";
      list.appendChild(empty);
      return;
    }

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
      speakBtn.addEventListener("click", () => speakWord(item));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sm-btn danger";
      delBtn.textContent = "Xoá";
      delBtn.addEventListener("click", async () => {
        await send({ type: "vocab-remove", id: item.id });
        allItems = allItems.filter((x) => x.id !== item.id);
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

      card.appendChild(meta);
      list.appendChild(card);
    }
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
    for (const it of allItems) {
      rows.push(header.map((k) => csvCell(it[k])).join(","));
    }
    downloadFile("mini-ejoy-vocab.csv", "\uFEFF" + rows.join("\r\n"), "text/csv;charset=utf-8");
  }

  function exportAnkiTsv() {
    const cleanTab = (s) =>
      String(s == null ? "" : s)
        .replace(/[\t\r\n]+/g, " ")
        .trim();
    const lines = [];
    for (const it of allItems) {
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

  async function init() {
    const res = await send({ type: "vocab-list" });
    allItems = (res && res.ok && Array.isArray(res.items) ? res.items : []);
    populateCourseFilter();
    render();

    $("searchInput").addEventListener("input", render);
    $("courseFilter").addEventListener("change", render);
    $("exportCsv").addEventListener("click", exportCsv);
    $("exportAnki").addEventListener("click", exportAnkiTsv);
    $("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());
  }

  init();
})();
