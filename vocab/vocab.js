// Trang Sổ từ vựng, Ôn tập Flashcard (Leitner 1->3->7->14 ngày), Bookmark câu & Sao lưu JSON (Phase 7).
(() => {
  const $ = (id) => document.getElementById(id);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const LEITNER_DAYS = [0, 1, 3, 7, 14];

  let allWords = [];
  let allBookmarks = [];
  let stats = { totalWords: 0, totalBookmarks: 0, dueCount: 0, wordsThisWeek: 0, streakDays: 0 };
  let activeTab = "words"; // words | flashcard | bookmarks
  let editingId = "";
  let audioEl = null;
  let statusTimer = 0;

  // Trạng thái phiên ôn tập Flashcard
  let fcQueue = [];
  let fcIndex = 0;
  let fcFlipped = false;

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    });
  }

  function showStatus(msg, kind = "ok") {
    const bar = $("statusBar");
    bar.textContent = msg;
    bar.className = "status-bar " + kind;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      bar.className = "status-bar";
    }, 3500);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function formatDateShort(ts) {
    if (!ts) return "";
    const d = new Date(Number(ts));
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(
      2,
      "0"
    )}`;
  }

  // Mở lại đúng thời điểm trong khoá học:
  // - YouTube: gắn ?t=125s
  // - Udemy / Coursera / mọi trang khác: gắn #mini-ejoy-t=125 để subtitle-engine tự nhảy giây khi video mở!
  function buildJumpUrl(item) {
    const raw = String(item.courseUrl || "").trim();
    if (!raw) return "";
    try {
      const u = new URL(raw);
      const sec = Math.max(0, Math.round(Number(item.timestamp) || 0));
      if (sec > 0) {
        if (/(^|\.)youtube\.com$/i.test(u.hostname)) {
          u.searchParams.set("t", `${sec}s`);
        }
        u.hash = `mini-ejoy-t=${sec}`;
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

  function highlightWordNodes(sentence, word) {
    const frag = document.createDocumentFragment();
    const src = String(sentence || "");
    const w = String(word || "").trim();
    if (!w) {
      frag.appendChild(document.createTextNode(src));
      return frag;
    }
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let re;
    try {
      re = new RegExp(`(${esc}[a-z]*)`, "gi");
    } catch (e) {
      frag.appendChild(document.createTextNode(src));
      return frag;
    }
    let last = 0;
    let m;
    while ((m = re.exec(src))) {
      if (m.index > last) frag.appendChild(document.createTextNode(src.slice(last, m.index)));
      const mark = document.createElement("mark");
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
    }
    if (last < src.length) frag.appendChild(document.createTextNode(src.slice(last)));
    return frag;
  }

  // Tạo câu đục lỗ (Cloze) cho mặt trước Flashcard mà không dùng innerHTML
  function buildClozeNodes(sentence, word) {
    const frag = document.createDocumentFragment();
    const src = String(sentence || "").trim();
    const w = String(word || "").trim();
    if (!src || !w) return null;

    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let re;
    try {
      re = new RegExp(`\\b${esc}[a-z]*\\b`, "gi");
    } catch (e) {
      return null;
    }
    let last = 0;
    let matched = false;
    let m;
    while ((m = re.exec(src))) {
      matched = true;
      if (m.index > last) frag.appendChild(document.createTextNode(src.slice(last, m.index)));
      const blank = document.createElement("span");
      blank.className = "blank";
      blank.textContent = `${w[0]}${"_".repeat(Math.max(3, w.length - 1))}`;
      frag.appendChild(blank);
      last = m.index + m[0].length;
    }
    if (!matched) return null;
    if (last < src.length) frag.appendChild(document.createTextNode(src.slice(last)));
    return frag;
  }

  function boxBadgeText(item, now) {
    const b = Number(item.box) || 0;
    const due = (Number(item.nextReviewAt) || 0) <= now;
    if (b === 0) return { text: "Mới · Cần ôn", due: true };
    const days = LEITNER_INTERVAL_DAYS_SAFE(b);
    if (due) return { text: `Hộp ${b} (${days}d) · Đến hạn`, due: true };
    return { text: `Hộp ${b} (${days}d) · hẹn ${formatDateShort(item.nextReviewAt)}`, due: false };
  }

  function LEITNER_INTERVAL_DAYS_SAFE(box) {
    return LEITNER_DAYS[Math.max(0, Math.min(LEITNER_DAYS.length - 1, box))] || 1;
  }

  async function reloadData() {
    const [wRes, bRes, sRes] = await Promise.all([
      send({ type: "vocab-list" }),
      send({ type: "bookmark-list" }),
      send({ type: "vocab-stats" }),
    ]);
    allWords = wRes && wRes.ok && Array.isArray(wRes.items) ? wRes.items : [];
    allBookmarks = bRes && bRes.ok && Array.isArray(bRes.items) ? bRes.items : [];
    if (sRes && sRes.ok && sRes.stats) stats = sRes.stats;
    populateCourseFilter();
    renderStatsAndTabs();
    if (activeTab === "flashcard") initFlashcardDeck();
    else renderList();
  }

  function renderStatsAndTabs() {
    $("stTotal").textContent = String(stats.totalWords || allWords.length);
    $("stDue").textContent = String(stats.dueCount || 0);
    $("stWeek").textContent = "+" + String(stats.wordsThisWeek || 0);
    $("stStreak").textContent = `${stats.streakDays || 0} 🔥`;

    $("tabWordsCount").textContent = String(allWords.length);
    $("tabDueCount").textContent = String(stats.dueCount || 0);
    $("tabBookmarksCount").textContent = String(allBookmarks.length);

    $("tabWords").classList.toggle("active", activeTab === "words");
    $("tabFlashcard").classList.toggle("active", activeTab === "flashcard");
    $("tabBookmarks").classList.toggle("active", activeTab === "bookmarks");

    $("listToolbar").style.display = activeTab === "flashcard" ? "none" : "flex";
    $("vocabList").style.display = activeTab === "flashcard" ? "none" : "flex";
    $("flashcardSection").style.display = activeTab === "flashcard" ? "block" : "none";
    $("dateFilter").style.display = activeTab === "bookmarks" ? "none" : "";
  }

  function populateCourseFilter() {
    const sel = $("courseFilter");
    const prev = sel.value;
    const pool = activeTab === "bookmarks" ? allBookmarks : allWords;
    const courses = [...new Set(pool.map((x) => x.courseTitle).filter(Boolean))];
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

  function matchesDateFilter(item, mode, now) {
    if (!mode || mode === "all") return true;
    if (mode === "due") return (Number(item.nextReviewAt) || 0) <= now;
    const created = Number(item.createdAt) || 0;
    if (mode === "today") {
      const d1 = new Date(created);
      const d2 = new Date(now);
      return (
        d1.getFullYear() === d2.getFullYear() &&
        d1.getMonth() === d2.getMonth() &&
        d1.getDate() === d2.getDate()
      );
    }
    if (mode === "7d") return created >= now - 7 * DAY_MS;
    if (mode === "30d") return created >= now - 30 * DAY_MS;
    return true;
  }

  function filteredItems() {
    const q = ($("searchInput").value || "").trim().toLowerCase();
    const course = $("courseFilter").value;
    const dateMode = $("dateFilter").value;
    const now = Date.now();
    const source = activeTab === "bookmarks" ? allBookmarks : allWords;

    return source.filter((item) => {
      if (course && item.courseTitle !== course) return false;
      if (activeTab === "words" && !matchesDateFilter(item, dateMode, now)) return false;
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

  function renderMetaRow(item) {
    const meta = document.createElement("div");
    meta.className = "meta";
    const srcLabel = [item.courseTitle, item.lectureTitle].filter(Boolean).join(" · ");
    const timeStr = item.timestamp ? ` · ⏱ ${formatTime(item.timestamp)}` : "";
    const dateStr = item.createdAt ? ` · Lưu ${formatDateShort(item.createdAt)}` : "";
    const leftMeta = document.createElement("span");
    leftMeta.textContent = (srcLabel || "Bài học") + timeStr + dateStr;
    meta.appendChild(leftMeta);

    const jumpUrl = buildJumpUrl(item);
    if (jumpUrl) {
      const link = document.createElement("a");
      link.href = jumpUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = item.timestamp
        ? `▶ Mở lại đúng thời điểm (${formatTime(item.timestamp)})`
        : "▶ Mở lại bài học";
      meta.appendChild(link);
    }
    return meta;
  }

  function renderWordsList(list, items) {
    const now = Date.now();
    for (const item of items) {
      const card = document.createElement("div");
      card.className = "item";

      const head = document.createElement("div");
      head.className = "item-head";
      head.title = "Click để xem nổi bật câu gốc trong bài";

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

      const bInfo = boxBadgeText(item, now);
      const bBadge = document.createElement("span");
      bBadge.className = "box-badge" + (bInfo.due ? " due" : "");
      bBadge.textContent = bInfo.text;
      head.appendChild(bBadge);

      const actions = document.createElement("div");
      actions.className = "item-actions";

      const speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "sm-btn";
      speakBtn.textContent = "🔊 Nghe";
      speakBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        speakText(item.word, item.audio);
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "sm-btn";
      editBtn.textContent = "✏️ Sửa";
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openEditModal(item);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sm-btn danger";
      delBtn.textContent = "Xoá";
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await send({ type: "vocab-remove", id: item.id });
        await reloadData();
      });

      actions.append(speakBtn, editBtn, delBtn);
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

      let sBox = null;
      if (item.sentence_en) {
        sBox = document.createElement("div");
        sBox.className = "sentence";
        const sEn = document.createElement("div");
        sEn.appendChild(highlightWordNodes(item.sentence_en, item.word));
        sBox.appendChild(sEn);
        if (item.sentence_vi) {
          const sVi = document.createElement("div");
          sVi.className = "vi";
          sVi.textContent = item.sentence_vi;
          sBox.appendChild(sVi);
        }
        card.appendChild(sBox);
      }

      head.addEventListener("click", () => {
        card.classList.toggle("expanded");
        if (sBox && item.sentence_en && card.classList.contains("expanded")) {
          speakText(item.sentence_en);
        }
      });

      card.appendChild(renderMetaRow(item));
      list.appendChild(card);
    }
  }

  function renderBookmarksList(list, items) {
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
        await reloadData();
      });

      actions.append(speakBtn, delBtn);
      meta.appendChild(actions);
      card.appendChild(meta);
      list.appendChild(card);
    }
  }

  function renderList() {
    renderStatsAndTabs();
    const list = $("vocabList");
    list.replaceChildren();

    const items = filteredItems();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const hasAny = (activeTab === "bookmarks" ? allBookmarks : allWords).length > 0;
      if (hasAny) {
        empty.textContent = "Không tìm thấy mục nào khớp bộ lọc hiện tại.";
      } else if (activeTab === "bookmarks") {
        empty.textContent =
          "Chưa có câu Bookmark nào. Nhấn Alt + B hoặc bấm 🔖 trên thanh điều khiển dưới phụ đề khi xem bài học.";
      } else {
        empty.textContent =
          "Chưa có từ vựng nào được lưu. Khi xem video, hãy rê hoặc click vào từ tiếng Anh trên phụ đề rồi bấm ⭐ Lưu từ.";
      }
      list.appendChild(empty);
      return;
    }

    if (activeTab === "bookmarks") renderBookmarksList(list, items);
    else renderWordsList(list, items);
  }

  // --- Chỉnh sửa từ vựng ---
  function openEditModal(item) {
    editingId = item.id;
    $("edWord").value = item.word || "";
    $("edIpa").value = item.ipa || "";
    $("edPos").value = item.pos || "";
    $("edMeaning").value = item.meaning_vi || "";
    $("edDef").value = item.definition_en || "";
    $("edSentEn").value = item.sentence_en || "";
    $("edSentVi").value = item.sentence_vi || "";
    $("editModal").classList.add("open");
    $("edMeaning").focus();
  }

  function closeEditModal() {
    editingId = "";
    $("editModal").classList.remove("open");
  }

  async function saveEditModal() {
    if (!editingId) return;
    const word = $("edWord").value.trim();
    if (!word) {
      showStatus("Từ tiếng Anh không được để trống.", "err");
      return;
    }
    const patch = {
      word,
      ipa: $("edIpa").value.trim(),
      pos: $("edPos").value.trim(),
      meaning_vi: $("edMeaning").value.trim(),
      definition_en: $("edDef").value.trim(),
      sentence_en: $("edSentEn").value.trim(),
      sentence_vi: $("edSentVi").value.trim(),
    };
    const res = await send({ type: "vocab-update", id: editingId, patch });
    closeEditModal();
    if (res && res.ok) {
      showStatus(`Đã cập nhật từ "${word}".`, "ok");
      await reloadData();
    } else {
      showStatus("Không lưu được chỉnh sửa.", "err");
    }
  }

  // --- Ôn tập Flashcard (Leitner 1 -> 3 -> 7 -> 14 ngày) ---
  function initFlashcardDeck() {
    renderStatsAndTabs();
    const now = Date.now();
    const course = $("courseFilter").value;
    const mode = $("fcDeckMode").value;

    let pool = allWords.filter((w) => !course || w.courseTitle === course);
    if (mode === "due") {
      const dueOnly = pool.filter((w) => (Number(w.nextReviewAt) || 0) <= now);
      pool = dueOnly;
    }

    // Ưu tiên từ hộp thấp / quá hạn lâu nhất lên trước
    fcQueue = [...pool].sort(
      (a, b) => (Number(a.nextReviewAt) || 0) - (Number(b.nextReviewAt) || 0)
    );
    fcIndex = 0;
    fcFlipped = false;
    renderCurrentFlashcard();
  }

  function renderCurrentFlashcard() {
    const emptyEl = $("fcEmpty");
    const stageEl = $("fcStage");

    if (!allWords.length) {
      stageEl.style.display = "none";
      emptyEl.style.display = "block";
      emptyEl.textContent =
        "Bạn chưa lưu từ vựng nào. Hãy lưu vài từ lúc xem khoá học rồi quay lại ôn Flashcard!";
      $("fcProgress").textContent = "0 / 0 thẻ";
      return;
    }

    if (fcIndex >= fcQueue.length) {
      stageEl.style.display = "none";
      emptyEl.style.display = "block";
      emptyEl.textContent = "";
      const msg = document.createElement("div");
      msg.style.fontSize = "17px";
      msg.style.fontWeight = "700";
      msg.style.color = "#0f8a4b";
      msg.textContent = fcQueue.length
        ? `🎉 Tuyệt vời! Bạn đã hoàn thành trọn ${fcQueue.length} thẻ trong phiên ôn này!`
        : "🎉 Hôm nay không còn từ nào đến hạn ôn tập!";
      emptyEl.appendChild(msg);

      const practiceAllBtn = document.createElement("button");
      practiceAllBtn.type = "button";
      practiceAllBtn.className = "primary";
      practiceAllBtn.style.marginTop = "14px";
      practiceAllBtn.textContent = "🔄 Ôn toàn bộ sổ từ";
      practiceAllBtn.addEventListener("click", () => {
        $("fcDeckMode").value = "all";
        initFlashcardDeck();
      });
      emptyEl.appendChild(practiceAllBtn);
      $("fcProgress").textContent = `${fcQueue.length} / ${fcQueue.length} thẻ`;
      return;
    }

    emptyEl.style.display = "none";
    stageEl.style.display = "block";

    const card = fcQueue[fcIndex];
    const frontMode = $("fcFrontMode").value;
    const curBox = Number(card.box) || 0;
    const goodBox = Math.min(4, curBox + 1);
    const easyBox = Math.min(4, Math.max(2, curBox + 2));

    $("fcProgress").textContent = `Thẻ ${fcIndex + 1} / ${fcQueue.length}`;
    $("fcBoxTag").textContent =
      curBox === 0 ? "Hộp Mới" : `Hộp ${curBox} · ${LEITNER_DAYS[curBox]} ngày`;
    $("fcGoodHint").textContent = `Lên Hộp ${goodBox} (${LEITNER_DAYS[goodBox]} ngày)`;
    $("fcEasyHint").textContent = `Lên Hộp ${easyBox} (${LEITNER_DAYS[easyBox]} ngày)`;

    const clozeEl = $("fcCloze");
    clozeEl.replaceChildren();
    const clozeFrag = buildClozeNodes(card.sentence_en, card.word);

    if (frontMode === "cloze-only" && clozeFrag) {
      $("fcWord").textContent = fcFlipped ? card.word : "❓ Đoán từ còn thiếu";
      $("fcIpa").textContent = fcFlipped ? card.ipa || "" : card.pos ? `(${card.pos})` : "";
    } else {
      $("fcWord").textContent = card.word;
      $("fcIpa").textContent = card.ipa || "";
    }

    if (clozeFrag && !fcFlipped) {
      clozeEl.appendChild(clozeFrag);
      clozeEl.style.display = "block";
    } else if (!fcFlipped && card.definition_en && frontMode === "cloze-only") {
      clozeEl.textContent = card.definition_en;
      clozeEl.style.display = "block";
    } else {
      clozeEl.style.display = "none";
    }

    $("fcHint").style.display = fcFlipped ? "none" : "block";
    $("fcBack").classList.toggle("visible", fcFlipped);
    $("fcGrades").classList.toggle("visible", fcFlipped);

    $("fcMeaning").textContent = card.meaning_vi || "(Chưa có nghĩa tiếng Việt)";
    $("fcDef").textContent = card.definition_en || "";

    const fullSent = $("fcFullSentence");
    fullSent.replaceChildren();
    if (card.sentence_en) {
      const enDiv = document.createElement("div");
      enDiv.appendChild(highlightWordNodes(card.sentence_en, card.word));
      fullSent.appendChild(enDiv);
      if (card.sentence_vi) {
        const viDiv = document.createElement("div");
        viDiv.className = "vi";
        viDiv.textContent = card.sentence_vi;
        fullSent.appendChild(viDiv);
      }
      fullSent.style.display = "block";
    } else {
      fullSent.style.display = "none";
    }
  }

  function flipFlashcard() {
    if (activeTab !== "flashcard" || fcIndex >= fcQueue.length) return;
    if (fcFlipped) return;
    fcFlipped = true;
    renderCurrentFlashcard();
    if ($("fcAutoAudio").checked) {
      const card = fcQueue[fcIndex];
      if (card) speakText(card.word, card.audio);
    }
  }

  async function gradeCurrentFlashcard(grade) {
    if (activeTab !== "flashcard" || !fcFlipped || fcIndex >= fcQueue.length) return;
    const card = fcQueue[fcIndex];
    const res = await send({ type: "vocab-review", id: card.id, grade });
    if (res && res.ok && res.item) {
      const idx = allWords.findIndex((w) => w.id === card.id);
      if (idx >= 0) allWords[idx] = res.item;
      // Nếu bấm "Quên", chèn lại vào cuối phiên hiện tại (tối đa 1 lần nhắc lại) để người học nhớ chắc.
      if (grade === "again" && !card._requeued) {
        fcQueue.push({ ...res.item, _requeued: true });
      }
    }
    const sRes = await send({ type: "vocab-stats" });
    if (sRes && sRes.ok && sRes.stats) stats = sRes.stats;

    fcIndex++;
    fcFlipped = false;
    renderStatsAndTabs();
    renderCurrentFlashcard();
  }

  // --- Xuất CSV, Anki TSV & Sao lưu / Khôi phục JSON toàn bộ ---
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
    return `"${String(val == null ? "" : val).replace(/"/g, '""')}"`;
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
      "box",
      "courseTitle",
      "lectureTitle",
      "timestamp",
      "courseUrl",
    ];
    const rows = [header.join(",")];
    for (const it of allWords) rows.push(header.map((k) => csvCell(it[k])).join(","));
    downloadFile("mini-ejoy-vocab.csv", "\uFEFF" + rows.join("\r\n"), "text/csv;charset=utf-8");
  }

  // Xuất TSV chuẩn Anki 3 cột: Front \t Back \t Tags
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
        it.pos ? `[${cleanTab(it.pos)}] ${cleanTab(it.definition_en)}` : cleanTab(it.definition_en),
        it.sentence_en ? `VD: ${cleanTab(it.sentence_en)}` : "",
        it.sentence_vi ? `(${cleanTab(it.sentence_vi)})` : "",
      ].filter(Boolean);
      const tag = cleanTab(it.courseTitle || "mini-ejoy").replace(/\s+/g, "_");
      lines.push(`${front}\t${backParts.join("<br>")}\t${tag}`);
    }
    downloadFile("mini-ejoy-anki.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
  }

  async function backupExportJson() {
    const res = await send({ type: "backup-export" });
    if (!res || !res.ok || !res.backup) {
      showStatus("Không tạo được bản sao lưu.", "err");
      return;
    }
    const day = new Date().toISOString().slice(0, 10);
    downloadFile(
      `mini-ejoy-backup-${day}.json`,
      JSON.stringify(res.backup, null, 2),
      "application/json;charset=utf-8"
    );
    showStatus("Đã xuất file sao lưu JSON đầy đủ (từ vựng, tiến độ SRS, bookmark, glossary & cài đặt).");
  }

  function backupImportJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const res = await send({ type: "backup-import", backup: parsed, mode: "merge" });
        if (res && res.ok) {
          showStatus(
            `Đã khôi phục thành công: ${res.importedWords} từ vựng, ${res.importedBookmarks} câu bookmark, ${res.importedGlossary} thuật ngữ.`
          );
          await reloadData();
        } else {
          showStatus((res && res.error) || "Không khôi phục được dữ liệu.", "err");
        }
      } catch (e) {
        showStatus("File JSON sao lưu không hợp lệ.", "err");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function switchTab(tab) {
    activeTab = tab;
    populateCourseFilter();
    if (tab === "flashcard") initFlashcardDeck();
    else renderList();
  }

  async function init() {
    try {
      const S = window.MiniEjoySettings;
      const got = await chrome.storage.sync.get(S.STORAGE_KEY);
      const st = S.normalize(got && got[S.STORAGE_KEY]);
      if (window.MiniEjoyI18n) window.MiniEjoyI18n.applyTheme(st.theme);
    } catch (e) {}

    if (location.hash === "#bookmarks") activeTab = "bookmarks";
    else if (location.hash === "#flashcard") activeTab = "flashcard";

    await reloadData();

    $("tabWords").addEventListener("click", () => switchTab("words"));
    $("tabFlashcard").addEventListener("click", () => switchTab("flashcard"));
    $("tabBookmarks").addEventListener("click", () => switchTab("bookmarks"));
    $("stDueCard").addEventListener("click", () => switchTab("flashcard"));

    $("searchInput").addEventListener("input", renderList);
    $("courseFilter").addEventListener("change", () => {
      if (activeTab === "flashcard") initFlashcardDeck();
      else renderList();
    });
    $("dateFilter").addEventListener("change", renderList);

    $("fcDeckMode").addEventListener("change", initFlashcardDeck);
    $("fcFrontMode").addEventListener("change", renderCurrentFlashcard);
    $("fcCard").addEventListener("click", (e) => {
      if (e.target && e.target.id === "fcSpeakBtn") return;
      flipFlashcard();
    });
    $("fcSpeakBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const card = fcQueue[fcIndex];
      if (card) speakText(card.word, card.audio);
    });
    for (const btn of document.querySelectorAll(".g-btn")) {
      btn.addEventListener("click", () => gradeCurrentFlashcard(btn.getAttribute("data-grade")));
    }

    // Phím tắt tiện lợi khi đang ôn Flashcard (Space = lật thẻ; 1/2/3/4 = chấm điểm Leitner)
    document.addEventListener("keydown", (e) => {
      if ($("editModal").classList.contains("open")) {
        if (e.key === "Escape") closeEditModal();
        return;
      }
      if (activeTab !== "flashcard") return;
      const tag = (e.target && e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (e.code === "Space") {
        e.preventDefault();
        flipFlashcard();
      } else if (fcFlipped) {
        if (e.key === "1") gradeCurrentFlashcard("again");
        else if (e.key === "2") gradeCurrentFlashcard("hard");
        else if (e.key === "3" || e.key === "Enter") gradeCurrentFlashcard("good");
        else if (e.key === "4") gradeCurrentFlashcard("easy");
      }
    });

    $("edCancel").addEventListener("click", closeEditModal);
    $("edSave").addEventListener("click", saveEditModal);
    $("editModal").addEventListener("click", (e) => {
      if (e.target === $("editModal")) closeEditModal();
    });

    $("exportCsv").addEventListener("click", exportCsv);
    $("exportAnki").addEventListener("click", exportAnkiTsv);
    $("backupExport").addEventListener("click", backupExportJson);
    $("backupImportBtn").addEventListener("click", () => $("backupImportFile").click());
    $("backupImportFile").addEventListener("change", (e) => {
      backupImportJsonFile(e.target.files && e.target.files[0]);
      e.target.value = "";
    });
    $("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());
  }

  init();
})();
