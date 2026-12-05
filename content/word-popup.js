// Popup tra từ kiểu Ejoy (Phase 4 + nút Glossary từ Phase 3B):
// - Hover từ ~220 ms, click từ, hoặc bôi đen cụm từ trong dòng EN.
// - Card nằm trong Shadow DOM riêng (host pointer-events:none, card auto).
// - Từ điển qua service worker (Free Dictionary API); nghĩa/cụm/câu qua ME.translator.
// - Nút ⭐ Lưu từ vào IndexedDB (qua service worker) + đánh dấu màu từ đã lưu ngay trên phụ đề.
// - Nút 🚫 "Đừng dịch từ này" thêm nhanh vào Glossary và dịch lại câu phụ đề đang phát tức thì.
// - Phối hợp Auto-pause/Auto-resume với ME.playerControls; kẹp trong viewport, hỗ trợ fullscreen.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;

  const HOVER_DELAY_MS = 220;
  const HIDE_DELAY_MS = 350;
  const LOOKUP_TIMEOUT_MS = 9000;
  const VIEWPORT_MARGIN = 8;
  const GAP = 8;
  const GLOSSARY_KEY = "miniEjoyGlossaryV1";

  const POS_VI = {
    noun: "danh từ",
    verb: "động từ",
    adjective: "tính từ",
    adverb: "trạng từ",
    pronoun: "đại từ",
    preposition: "giới từ",
    conjunction: "liên từ",
    interjection: "thán từ",
    exclamation: "thán từ",
    determiner: "từ hạn định",
    numeral: "số từ",
    auxiliary: "trợ động từ",
    "proper noun": "danh từ riêng",
  };

  let host = null;
  let shadow = null;
  let card = null;
  let wordEl = null;
  let ipaEl = null;
  let speakBtn = null;
  let saveBtn = null;
  let keepBtn = null;
  let aiCtxBtn = null;
  let aiExplainBtn = null;
  let aiBoxEl = null;
  let lemmaEl = null;
  let viEl = null;
  let contextEl = null;
  let defsEl = null;
  let statusEl = null;

  let adapter = null;
  let shown = false;
  let hoverTimer = 0;
  let hideTimer = 0;
  let token = 0;
  let current = null;
  let anchorEl = null;
  let anchorRect = null;
  let lastHoverWord = null;
  let boundRoot = null;
  let bindTries = 0;
  let suppressClickUntil = 0;
  let audioEl = null;

  const savedSet = new Set();
  const keptSet = new Set();

  function sendMsg(payload, timeoutMs = 8000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) return finish(null);
          finish(res || null);
        });
      } catch (e) {
        finish(null);
      }
    });
  }

  async function syncSavedWords() {
    const res = await sendMsg({ type: "vocab-keys" });
    if (!res || !res.ok || !Array.isArray(res.keys)) return;
    savedSet.clear();
    res.keys.forEach((k) => savedSet.add(String(k || "").toLowerCase()));
    if (ME.overlay && ME.overlay.setSavedWords) {
      ME.overlay.setSavedWords([...savedSet]);
    }
    if (shown) renderActionButtons();
  }

  function applyGlossaryEntries(entries) {
    keptSet.clear();
    if (!Array.isArray(entries)) return;
    for (const e of entries) {
      if (e && e.mode === "keep" && e.source) {
        keptSet.add(String(e.source).trim().toLowerCase());
      }
    }
    if (shown) renderActionButtons();
  }

  async function syncGlossary() {
    const res = await sendMsg({ type: "glossary-get" });
    if (res && res.ok && Array.isArray(res.entries)) {
      applyGlossaryEntries(res.entries);
    }
  }

  function mount() {
    const parent = document.fullscreenElement || document.body;
    if (!parent || !host) return;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  function copyRect(r) {
    if (!r) return null;
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    };
  }

  function formatIpa(phonetic, data) {
    const p = String(phonetic || "").trim();
    if (!p) return "";
    // Với tiếng Nhật/Trung/Hàn (Kana, Romaji, Pinyin, Hán-Việt), giữ nguyên không bọc dấu /.../ của IPA.
    if (data && data.lang && data.lang !== "en") return p;
    if (/[\u3040-\u30ff\u4e00-\u9fff]|·|Hán-Việt/i.test(p)) return p;
    return /^\/.*\/$/.test(p) ? p : `/${p.replace(/^\/|\/$/g, "")}/`;
  }

  function posLabel(pos) {
    const raw = String(pos || "").trim();
    const vi = POS_VI[raw.toLowerCase()];
    return vi ? `${raw} · ${vi}` : raw;
  }

  function isSingleWord(text) {
    return /^[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*$/u.test(String(text || "").trim());
  }

  function closestWord(e) {
    const path = e.composedPath ? e.composedPath() : [];
    for (const el of path) {
      if (el && el.classList && el.classList.contains("word")) return el;
    }
    return null;
  }

  function baseForm(word, data) {
    const raw = String(word || "").toLowerCase();
    const fromData = data && data.word ? String(data.word).toLowerCase() : "";
    if (fromData && fromData !== raw) return fromData;
    const l = ME.words.lemma(raw);
    return l && l !== raw ? l : "";
  }

  function highlight(text, needleText) {
    const frag = document.createDocumentFragment();
    const source = String(text || "");
    const needle = String(needleText || "").trim();
    if (!needle) {
      frag.appendChild(document.createTextNode(source));
      return frag;
    }
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(needle);
    let re;
    if (hasCjk) {
      re = new RegExp(escaped, "giu");
    } else {
      try {
        re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
      } catch (e) {
        try {
          re = new RegExp(escaped, "gi");
        } catch (e2) {
          frag.appendChild(document.createTextNode(source));
          return frag;
        }
      }
    }
    let last = 0;
    let m;
    while ((m = re.exec(source))) {
      if (m.index > last) frag.appendChild(document.createTextNode(source.slice(last, m.index)));
      const mark = document.createElement("mark");
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
      if (!m[0].length) re.lastIndex++;
    }
    if (last < source.length) frag.appendChild(document.createTextNode(source.slice(last)));
    return frag;
  }

  function currentSourceLang(sampleText = "") {
    if (ME.engine && ME.engine.getEffectiveSourceLang) {
      return ME.engine.getEffectiveSourceLang(sampleText);
    }
    return C.sourceLang || "en";
  }

  async function lookup(word) {
    const lang = currentSourceLang(word);
    const res = await sendMsg({ type: "lookup", word, lang }, LOOKUP_TIMEOUT_MS);
    return res && res.ok ? res.data || null : null;
  }

  async function lookupWithFallback(word) {
    const seen = new Set();
    const candidates = [word, ...ME.words.lemmaCandidates(word)];
    for (const cand of candidates) {
      const key = String(cand || "").toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const data = await lookup(key);
      if (data) return data;
    }
    return null;
  }

  function stopAudio() {
    if (!audioEl) return;
    try {
      audioEl.pause();
    } catch (e) {
      /* bỏ qua */
    }
    audioEl = null;
  }

  function speak(text) {
    try {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
      window.speechSynthesis.cancel();
      const langCode =
        (current && current.data && current.data.lang) || currentSourceLang(text) || "en";
      const u = new window.SpeechSynthesisUtterance(String(text || ""));
      if (window.MiniEjoyLangs && window.MiniEjoyLangs.pickSpeechVoice) {
        const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
        const picked = window.MiniEjoyLangs.pickSpeechVoice(voices, langCode);
        u.lang = picked.langTag || "en-US";
        if (picked.voice) u.voice = picked.voice;
        if (picked.missingVoice) {
          showBriefStatus(
            `⚠️ Máy chưa cài giọng đọc cho ngôn ngữ "${u.lang}" — hãy thêm gói giọng nói trong hệ điều hành.`
          );
        }
      } else {
        u.lang = "en-US";
      }
      u.rate = 0.9;
      window.speechSynthesis.speak(u);
    } catch (e) {
      /* bỏ qua */
    }
  }

  function playCurrent() {
    if (!current) return;
    const text = current.text;
    const audioUrl = current.audio;
    stopAudio();
    if (audioUrl) {
      try {
        audioEl = new Audio(audioUrl);
        audioEl.addEventListener("error", () => speak(text), { once: true });
        const p = audioEl.play();
        if (p && typeof p.catch === "function") p.catch(() => speak(text));
        return;
      } catch (e) {
        /* rơi xuống TTS */
      }
    }
    speak(text);
  }

  function isCurrentSaved() {
    if (!current || !current.text) return false;
    const k = current.text.trim().toLowerCase();
    return savedSet.has(k);
  }

  function isCurrentKept() {
    if (!current || !current.text) return false;
    return keptSet.has(current.text.trim().toLowerCase());
  }

  function firstDefinitionInfo(data) {
    if (!data || !Array.isArray(data.meanings)) return { pos: "", def: "", eg: "" };
    for (const m of data.meanings) {
      if (!m || !Array.isArray(m.defs)) continue;
      for (const d of m.defs) {
        if (d && d.definition) {
          return { pos: m.pos || "", def: d.definition, eg: d.example || "" };
        }
      }
    }
    return { pos: "", def: "", eg: "" };
  }

  async function toggleSaveCurrent() {
    if (!current || !current.text) return;
    const key = current.text.trim().toLowerCase();
    const already = savedSet.has(key);

    if (already) {
      const res = await sendMsg({ type: "vocab-remove", word: current.text });
      if (res && res.ok) {
        savedSet.clear();
        (res.keys || []).forEach((k) => savedSet.add(String(k).toLowerCase()));
        if (ME.overlay && ME.overlay.setSavedWords) ME.overlay.setSavedWords([...savedSet]);
        if (aiBoxEl && !current.aiLoaded) {
      aiBoxEl.replaceChildren();
      aiBoxEl.style.display = "none";
    }
    renderActionButtons();
        showBriefStatus("Đã xoá khỏi sổ từ vựng.");
      }
      return;
    }

    const defInfo = firstDefinitionInfo(current.data);
    const meaning = (current.kind === "word" ? current.vi : current.phraseVi) || "";
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    const video = ME.engine && ME.engine.state ? ME.engine.state.video : null;
    const base =
      current.kind === "word"
        ? baseForm(current.text, current.data) || ME.words.lemma(current.text)
        : "";
    const sentenceVi =
      current.ctxVi || (ME.engine && ME.engine.state && ME.engine.state.viText) || "";

    const item = {
      word: current.text,
      lemma: base,
      ipa:
        current.kind === "word"
          ? formatIpa(current.data && current.data.phonetic, current.data)
          : "",
      pos: defInfo.pos,
      audio: current.audio || "",
      meaning_vi: meaning,
      definition_en: defInfo.def,
      example_en: defInfo.eg,
      sentence_en: current.sentence || "",
      sentence_vi: sentenceVi === "…" ? "" : sentenceVi,
      courseUrl: location.href,
      courseTitle: pageCtx.courseTitle || "",
      lectureTitle: pageCtx.lectureTitle || "",
      timestamp: video ? Math.round(Number(video.currentTime) || 0) : 0,
      createdAt: Date.now(),
    };

    const res = await sendMsg({ type: "vocab-save", item });
    if (res && res.ok) {
      savedSet.add(key);
      if (base) savedSet.add(base.toLowerCase());
      if (ME.overlay && ME.overlay.setSavedWords) ME.overlay.setSavedWords([...savedSet]);
      if (aiBoxEl && !current.aiLoaded) {
      aiBoxEl.replaceChildren();
      aiBoxEl.style.display = "none";
    }
    renderActionButtons();
      showBriefStatus("⭐ Đã lưu vào sổ từ vựng!");
    } else {
      showBriefStatus("Không lưu được từ vựng.");
    }
  }

  async function toggleKeepCurrent() {
    if (!current || !current.text) return;
    const term = current.text.trim();
    const key = term.toLowerCase();
    const already = keptSet.has(key);

    if (already) {
      const res = await sendMsg({ type: "glossary-remove", source: term, scope: "" });
      if (res && res.ok) {
        applyGlossaryEntries(res.entries);
        if (ME.translator && ME.translator.invalidateCache) ME.translator.invalidateCache();
        if (ME.engine && ME.engine.retranslateCurrent) ME.engine.retranslateCurrent();
        showBriefStatus(`Đã cho phép dịch lại "${term}".`);
      }
      return;
    }

    const res = await sendMsg({
      type: "glossary-upsert",
      entry: { source: term, target: "", mode: "keep", scope: "" },
    });
    if (res && res.ok) {
      applyGlossaryEntries(res.entries);
      if (ME.translator && ME.translator.invalidateCache) ME.translator.invalidateCache();
      if (ME.engine && ME.engine.retranslateCurrent) ME.engine.retranslateCurrent();
      showBriefStatus(`✓ Sẽ giữ nguyên "${term}" không dịch.`);
    } else {
      showBriefStatus("Không cập nhật được Glossary.");
    }
  }

  async function requestWordInContext() {
    if (!current || !current.text || !aiBoxEl) return;
    const myToken = token;
    const ctxInfo =
      ME.engine && ME.engine.getSurroundingContext
        ? ME.engine.getSurroundingContext(current.sentence)
        : { sentence: current.sentence || current.text, before: [], after: [] };
    const sentence = ctxInfo.sentence || current.sentence || current.text;
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};

    aiBoxEl.replaceChildren();
    aiBoxEl.style.display = "block";
    aiBoxEl.className = "ai-box";
    aiBoxEl.textContent = "⏳ Đang hỏi Gemini nghĩa trong câu…";
    if (aiCtxBtn) aiCtxBtn.disabled = true;
    position();

    const res = await sendMsg(
      {
        type: "ai-word-context",
        word: current.text,
        sentence,
        from: currentSourceLang(sentence),
        to: C.targetLang || "vi",
        surroundingBefore: ctxInfo.before,
        surroundingAfter: ctxInfo.after,
        courseTitle: pageCtx.courseTitle || "",
        lectureTitle: pageCtx.lectureTitle || "",
        model: C.geminiModel || "gemini-2.5-flash",
      },
      28000
    );

    if (aiCtxBtn) aiCtxBtn.disabled = false;
    if (myToken !== token || !shown || !current) return;

    aiBoxEl.replaceChildren();
    if (!res || !res.ok || !res.data) {
      aiBoxEl.className = "ai-box err";
      const errText = document.createElement("div");
      errText.textContent = "⚠️ " + ((res && res.error) || "Không gọi được Gemini AI.");
      aiBoxEl.appendChild(errText);
      if (res && (res.code === "NO_KEY" || res.code === "BAD_KEY" || res.code === "MODEL_NOT_FOUND")) {
        const optBtn = document.createElement("button");
        optBtn.type = "button";
        optBtn.className = "act-btn open-opt-btn";
        optBtn.style.marginTop = "6px";
        optBtn.textContent = "⚙️ Mở Cài đặt nhập key";
        aiBoxEl.appendChild(optBtn);
      }
      position();
      return;
    }

    const d = res.data;
    const head = document.createElement("div");
    head.className = "ai-head";
    head.textContent =
      "🧠 Nghĩa trong câu" +
      (d.pos_in_context ? ` (${d.pos_in_context})` : "") +
      (res.cached ? " · cache" : "");

    const main = document.createElement("div");
    main.className = "ai-meaning";
    main.textContent = d.meaning_in_context || "";

    aiBoxEl.append(head, main);

    if (d.nuance) {
      const nu = document.createElement("div");
      nu.className = "ai-nuance";
      nu.textContent = d.nuance;
      aiBoxEl.appendChild(nu);
    }
    if (Array.isArray(d.examples) && d.examples[0] && d.examples[0].en) {
      const ex = document.createElement("div");
      ex.className = "ai-ex";
      ex.textContent =
        "VD: " + d.examples[0].en + (d.examples[0].vi ? " — " + d.examples[0].vi : "");
      aiBoxEl.appendChild(ex);
    }
    position();
  }

  function showBriefStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.display = msg ? "block" : "none";
  }

  function renderActionButtons() {
    if (!saveBtn || !keepBtn || !current) return;
    const saved = isCurrentSaved();
    saveBtn.textContent = saved ? "★ Đã lưu" : "⭐ Lưu từ";
    saveBtn.classList.toggle("active", saved);

    const kept = isCurrentKept();
    const label = current.kind === "phrase" ? "🚫 Đừng dịch cụm này" : "🚫 Đừng dịch từ này";
    keepBtn.textContent = kept ? "✓ Đang giữ nguyên" : label;
    keepBtn.classList.toggle("active-keep", kept);
  }

  function position() {
    if (!shown || !card) return;
    const r = anchorEl && anchorEl.isConnected ? anchorEl.getBoundingClientRect() : anchorRect;
    if (!r) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth || 340;
    const ch = card.offsetHeight || 220;

    let left = r.left + r.width / 2 - cw / 2;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - cw - VIEWPORT_MARGIN));

    let top = r.top - ch - GAP;
    if (top < VIEWPORT_MARGIN) top = r.bottom + GAP;
    if (top + ch > vh - VIEWPORT_MARGIN) top = vh - ch - VIEWPORT_MARGIN;
    if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN;

    card.style.left = Math.round(left) + "px";
    card.style.top = Math.round(top) + "px";
  }

  function renderContext(c) {
    contextEl.replaceChildren();
    contextEl.style.display = "none";
    if (c.kind !== "word") return;

    const sentence = String(c.sentence || "").trim();
    if (!sentence || sentence.toLowerCase() === c.text.toLowerCase()) return;

    const en = document.createElement("div");
    en.className = "ctx-en";
    en.appendChild(highlight(sentence, c.text));

    const vi = document.createElement("div");
    vi.className = "ctx-vi";
    vi.textContent = c.ctxVi || (c.pendingCtx ? "Đang dịch câu…" : "Không dịch được câu.");

    contextEl.append(en, vi);
    contextEl.style.display = "block";
  }

  function renderDefinitions(c) {
    defsEl.replaceChildren();
    defsEl.style.display = "none";
    if (c.kind !== "word" || !c.data || !Array.isArray(c.data.meanings)) return;

    let any = false;
    for (const m of c.data.meanings.slice(0, 4)) {
      if (!m || !Array.isArray(m.defs) || !m.defs.length) continue;

      const box = document.createElement("div");
      box.className = "meaning";

      const pos = document.createElement("div");
      pos.className = "pos";
      pos.textContent = posLabel(m.pos);
      box.appendChild(pos);

      for (const d of m.defs.slice(0, 3)) {
        if (!d || !d.definition) continue;
        const def = document.createElement("div");
        def.className = "def";
        def.textContent = d.definition;
        box.appendChild(def);
        any = true;
        if (d.example) {
          const eg = document.createElement("div");
          eg.className = "eg";
          eg.textContent = "“" + d.example + "”";
          box.appendChild(eg);
        }
      }
      defsEl.appendChild(box);
    }
    if (any) defsEl.style.display = "block";
  }

  function renderStatus(c) {
    const meaning = c.kind === "word" ? c.vi : c.phraseVi;
    let text = "";
    if (c.pendingLookup || c.pendingVi) text = "Đang tra…";
    else if (!meaning) text = c.data ? "Không dịch được nghĩa tiếng Việt." : "Không tìm thấy nghĩa.";
    statusEl.textContent = text;
    statusEl.style.display = text ? "block" : "none";
  }

  function render() {
    if (!shown || !current) return;
    const c = current;
    const isWord = c.kind === "word";

    wordEl.textContent = c.text;

    const ipa = isWord ? formatIpa(c.data && c.data.phonetic) : "";
    ipaEl.textContent = ipa;
    ipaEl.style.display = ipa ? "" : "none";

    lemmaEl.textContent = "";
    lemmaEl.style.display = "none";
    if (isWord) {
      const base = baseForm(c.text, c.data);
      if (base) {
        lemmaEl.textContent = "Dạng gốc: " + base;
        lemmaEl.style.display = "block";
      }
    }

    const meaning = isWord ? c.vi : c.phraseVi;
    viEl.textContent = meaning || "";
    viEl.style.display = meaning ? "block" : "none";

    if (aiBoxEl && !current.aiLoaded) {
      aiBoxEl.replaceChildren();
      aiBoxEl.style.display = "none";
    }
    renderActionButtons();
    renderContext(c);
    renderDefinitions(c);
    renderStatus(c);

    position();
    card.style.visibility = "visible";
  }

  function open() {
    if (!host) return;
    shown = true;
    mount();
    card.style.display = "block";
    card.style.visibility = "hidden";
    if (ME.playerControls && ME.playerControls.onHoverEnter) {
      ME.playerControls.onHoverEnter("popup");
    }
  }

  function hide() {
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    hoverTimer = 0;
    hideTimer = 0;
    const wasShown = shown;
    shown = false;
    token++;
    current = null;
    anchorEl = null;
    anchorRect = null;
    lastHoverWord = null;
    stopAudio();
    if (card) {
      card.style.display = "none";
      card.style.visibility = "hidden";
    }
    if (wasShown && ME.playerControls && ME.playerControls.onHoverLeave) {
      ME.playerControls.onHoverLeave("popup");
    }
  }

  async function resolveWord(word, myToken) {
    const sentence = current && current.sentence ? current.sentence : "";
    const needCtx =
      !!sentence && sentence.trim().toLowerCase() !== String(word).trim().toLowerCase();

    const viPromise = ME.translator.request(word);
    const ctxPromise = needCtx ? ME.translator.request(sentence) : Promise.resolve("");

    const data = await lookupWithFallback(word);
    if (myToken !== token || !current) return;
    current.data = data;
    current.audio = data && data.audio ? data.audio : "";
    current.pendingLookup = false;
    render();

    const vi = await viPromise;
    if (myToken !== token || !current) return;
    current.vi = vi || "";
    current.pendingVi = false;
    render();

    if (needCtx) {
      const ctx = await ctxPromise;
      if (myToken !== token || !current) return;
      current.ctxVi = ctx || "";
      current.pendingCtx = false;
      render();
    }
  }

  function currentFullSentence() {
    if (ME.overlay && ME.overlay.getSentenceText) {
      return ME.overlay.getSentenceText();
    }
    return (ME.overlay && ME.overlay.getEnglishText && ME.overlay.getEnglishText()) || "";
  }

  function showWord(raw, rect, sentence, source, el) {
    const word = ME.words.cleanWord(raw);
    if (!word) return;
    const myToken = ++token;
    current = {
      kind: "word",
      text: word,
      sentence: sentence || "",
      source: source || "hover",
      data: null,
      vi: "",
      ctxVi: "",
      pendingLookup: true,
      pendingVi: true,
      pendingCtx: !!(sentence && sentence.trim().toLowerCase() !== word.toLowerCase()),
      audio: "",
    };
    anchorEl = el || null;
    anchorRect = copyRect(rect);
    open();
    render();
    resolveWord(word, myToken);
  }

  function showPhrase(text, rect, sentence, source) {
    const phrase = String(text || "").replace(/\s+/g, " ").trim();
    if (!phrase) return;
    if (isSingleWord(phrase)) return showWord(phrase, rect, sentence, source, null);

    const myToken = ++token;
    current = {
      kind: "phrase",
      text: phrase,
      sentence: sentence || "",
      source: source || "selection",
      data: null,
      vi: "",
      phraseVi: "",
      ctxVi: "",
      pendingLookup: false,
      pendingVi: true,
      pendingCtx: false,
      audio: "",
    };
    anchorEl = null;
    anchorRect = copyRect(rect);
    open();
    render();

    ME.translator.request(phrase).then((vi) => {
      if (myToken !== token || !current) return;
      current.phraseVi = vi || "";
      current.pendingVi = false;
      render();
    });
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (shown && current && current.source === "hover") hide();
    }, HIDE_DELAY_MS);
  }

  function onOverlayOver(e) {
    if (!C.wordLookup) return;
    const word = closestWord(e);
    if (!word || word === lastHoverWord) return;
    lastHoverWord = word;
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    hoverTimer = setTimeout(() => {
      if (!word.isConnected || !C.wordLookup) return;
      showWord(
        word.dataset.word || word.textContent,
        word.getBoundingClientRect(),
        currentFullSentence(),
        "hover",
        word
      );
    }, HOVER_DELAY_MS);
  }

  function onOverlayOut(e) {
    const word = closestWord(e);
    if (!word) return;
    if (word === lastHoverWord) lastHoverWord = null;
    clearTimeout(hoverTimer);
    if (shown && current && current.source === "hover") scheduleHide();
  }

  function readOverlaySelection() {
    const overlayRoot = ME.overlay && ME.overlay.getShadowRoot && ME.overlay.getShadowRoot();
    if (overlayRoot && typeof overlayRoot.getSelection === "function") {
      const s = overlayRoot.getSelection();
      if (s && !s.isCollapsed && s.rangeCount) return s;
    }
    const ws = window.getSelection ? window.getSelection() : null;
    if (ws && !ws.isCollapsed && ws.rangeCount) return ws;
    return null;
  }

  function onOverlayClick(e) {
    if (!C.wordLookup) return;
    if (Date.now() < suppressClickUntil) return;
    const sel = readOverlaySelection();
    if (sel && sel.toString().trim()) return;
    const word = closestWord(e);
    if (!word) return;
    e.preventDefault();
    e.stopPropagation();
    showWord(
      word.dataset.word || word.textContent,
      word.getBoundingClientRect(),
      currentFullSentence(),
      "click",
      word
    );
  }

  function onDocumentMouseUp(e) {
    if (!C.wordLookup) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (path.includes(host)) return;

    const sel = readOverlaySelection();
    if (!sel) return;

    const enEl = ME.overlay.getEnglishElement && ME.overlay.getEnglishElement();
    if (!enEl) return;
    const range = sel.getRangeAt(0);
    if (!enEl.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== enEl) {
      return;
    }

    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (!text || !/\p{L}/u.test(text)) return;

    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;

    suppressClickUntil = Date.now() + 400;
    const sentence = currentFullSentence();
    setTimeout(() => {
      if (!C.wordLookup) return;
      if (isSingleWord(text)) showWord(text, rect, sentence, "selection", null);
      else showPhrase(text, rect, sentence, "selection");
    }, 0);
  }

  function onDocumentPointerDown(e) {
    if (!shown) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (path.includes(host)) return;
    const onWord = path.some((el) => el && el.classList && el.classList.contains("word"));
    if (onWord) return;
    hide();
  }

  function onDocumentKeyDown(e) {
    if (!shown) return;
    if (e.key !== "Escape" && e.key !== "Esc") return;
    e.preventDefault();
    e.stopPropagation();
    hide();
  }

  function onShadowClick(e) {
    const path = e.composedPath ? e.composedPath() : [];
    const btn = path.find(
      (el) =>
        el &&
        el.classList &&
        (el.classList.contains("speak") ||
          el.classList.contains("close") ||
          el.classList.contains("save-btn") ||
          el.classList.contains("keep-btn") ||
          el.classList.contains("ai-ctx-btn") ||
          el.classList.contains("ai-exp-btn") ||
          el.classList.contains("open-opt-btn"))
    );
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    if (btn.classList.contains("close")) hide();
    else if (btn.classList.contains("speak")) playCurrent();
    else if (btn.classList.contains("save-btn")) toggleSaveCurrent();
    else if (btn.classList.contains("keep-btn")) toggleKeepCurrent();
    else if (btn.classList.contains("ai-ctx-btn")) {
      if (current) current.aiLoaded = true;
      requestWordInContext();
    } else if (btn.classList.contains("ai-exp-btn")) {
      const sent = (current && current.sentence) || "";
      hide();
      if (ME.aiModal && ME.aiModal.explainSentence) ME.aiModal.explainSentence(sent);
    } else if (btn.classList.contains("open-opt-btn")) {
      sendMsg({ type: "open-options" }, 4000);
    }
  }

  function onViewportChange() {
    if (!shown) return;
    mount();
    setTimeout(() => {
      if (!shown) return;
      mount();
      position();
    }, 0);
  }

  function bindOverlay() {
    const root = ME.overlay && ME.overlay.getShadowRoot && ME.overlay.getShadowRoot();
    if (!root) {
      if (bindTries++ < 20) setTimeout(bindOverlay, 300);
      return;
    }
    if (root === boundRoot) return;
    boundRoot = root;
    root.addEventListener("mouseover", onOverlayOver);
    root.addEventListener("mouseout", onOverlayOut);
    root.addEventListener("click", onOverlayClick, true);
  }

  function init(a) {
    adapter = a;
    if (host) return;
    try {
      for (const old of document.querySelectorAll('[data-mini-ejoy-host="word-popup"]')) {
        if (old.parentNode) old.parentNode.removeChild(old);
      }
    } catch (e) {}
    host = document.createElement("div");
    host.setAttribute("data-mini-ejoy-host", "word-popup");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";

    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .card{position:fixed;left:0;top:0;display:none;pointer-events:auto;
          width:min(360px,calc(100vw - 16px));max-height:min(66vh,480px);overflow:auto;
          padding:14px 16px 12px;border-radius:12px;background:#fff;color:#1f2330;
          border:1px solid #e7e8ee;box-shadow:0 12px 40px rgba(0,0,0,.35);
          font:14px/1.45 system-ui,"Segoe UI",Arial,sans-serif;text-align:left;
          text-shadow:none;letter-spacing:normal;}
        .head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding-right:22px;}
        .word{font-size:21px;font-weight:700;letter-spacing:-.2px;color:#2a2f45;word-break:break-word;}
        .ipa{color:#6b7280;font-size:13.5px;}
        .speak{margin-left:auto;flex-shrink:0;border:0;border-radius:8px;background:#efeaff;
          color:#5a3df0;cursor:pointer;font-size:15px;line-height:1;padding:6px 8px;}
        .speak:hover{background:#e4dcff;}
        .close{position:absolute;right:8px;top:6px;border:0;background:transparent;color:#9aa0b4;
          cursor:pointer;font-size:20px;line-height:1;padding:2px 6px;border-radius:6px;}
        .close:hover{background:#f1f2f7;color:#3a3f55;}
        .lemma{color:#6b7280;font-size:12.5px;margin-top:2px;}
        .vi{font-size:17px;font-weight:600;color:#6a4cff;margin:7px 0 0;word-break:break-word;}
        .toolbar{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px;}
        .act-btn{border:1px solid #e2e4ec;border-radius:7px;background:#f8f9fc;color:#2e344d;
          cursor:pointer;font:600 12px/1.2 system-ui,"Segoe UI",Arial,sans-serif;padding:6px 9px;
          transition:background .12s,border-color .12s,color .12s;}
        .act-btn:hover{background:#eef0f7;}
        .act-btn.active{background:#ecfdf3;border-color:#86efac;color:#15803d;}
        .act-btn.active-keep{background:#fff7ed;border-color:#fdba74;color:#c2410c;}
        .act-btn.ai-btn{background:#f5f3ff;border-color:#ddd6fe;color:#5b21b6;}
        .act-btn.ai-btn:hover{background:#ede9fe;}
        .ai-box{display:none;margin-top:9px;padding:9px 11px;border-radius:9px;
          background:#f5f3ff;border:1px solid #ddd6fe;font-size:13px;color:#2e2550;}
        .ai-box.err{background:#fff5f5;border-color:#fecaca;color:#991b1b;}
        .ai-head{font-size:11.5px;font-weight:700;color:#6d28d9;text-transform:uppercase;letter-spacing:.3px;}
        .ai-meaning{font-size:15px;font-weight:700;color:#4c1d95;margin-top:2px;}
        .ai-nuance{margin-top:4px;color:#4b5563;font-size:12.5px;}
        .ai-ex{margin-top:5px;font-style:italic;color:#5b6178;font-size:12.5px;}
        .context{margin:9px 0 0;padding:8px 10px;border-radius:8px;background:#f4f5f8;
          font-size:13px;color:#3a3f55;word-break:break-word;}
        .context mark{background:#ffe9a8;color:inherit;padding:0 2px;border-radius:3px;}
        .ctx-vi{color:#5b6178;margin-top:4px;}
        .defs{margin-top:10px;}
        .meaning{margin-top:8px;}
        .meaning:first-child{margin-top:0;}
        .pos{display:inline-block;font-size:11.5px;font-weight:600;text-transform:uppercase;
          letter-spacing:.4px;color:#6a4cff;background:#efeaff;border-radius:5px;
          padding:1px 6px;margin-bottom:3px;}
        .def{margin:3px 0 0;padding-left:16px;position:relative;}
        .def::before{content:"•";position:absolute;left:4px;color:#9aa0b4;}
        .eg{color:#6b7280;font-style:italic;margin:1px 0 0 16px;}
        .status{color:#6b7280;font-size:12.5px;margin-top:8px;}
      </style>
      <div class="card" role="dialog" aria-label="Tra từ">
        <button class="close" type="button" title="Đóng (Esc)" aria-label="Đóng">×</button>
        <div class="head">
          <span class="word"></span>
          <span class="ipa"></span>
          <button class="speak" type="button" title="Phát âm" aria-label="Phát âm">🔊</button>
        </div>
        <div class="lemma"></div>
        <div class="vi"></div>
        <div class="toolbar">
          <button class="act-btn save-btn" type="button">⭐ Lưu từ</button>
          <button class="act-btn keep-btn" type="button" title="Thêm vào Glossary giữ nguyên không dịch">🚫 Đừng dịch từ này</button>
          <button class="act-btn ai-btn ai-ctx-btn" type="button" title="Hỏi Gemini nghĩa chính xác của từ này trong câu">🧠 Nghĩa trong câu</button>
          <button class="act-btn ai-btn ai-exp-btn" type="button" title="Giải thích ngữ pháp & thành ngữ cả câu bằng AI">💡 Giải thích câu</button>
        </div>
        <div class="ai-box"></div>
        <div class="context"></div>
        <div class="defs"></div>
        <div class="status"></div>
      </div>`;

    card = shadow.querySelector(".card");
    wordEl = shadow.querySelector(".word");
    ipaEl = shadow.querySelector(".ipa");
    speakBtn = shadow.querySelector(".speak");
    saveBtn = shadow.querySelector(".save-btn");
    keepBtn = shadow.querySelector(".keep-btn");
    aiCtxBtn = shadow.querySelector(".ai-ctx-btn");
    aiExplainBtn = shadow.querySelector(".ai-exp-btn");
    aiBoxEl = shadow.querySelector(".ai-box");
    lemmaEl = shadow.querySelector(".lemma");
    viEl = shadow.querySelector(".vi");
    contextEl = shadow.querySelector(".context");
    defsEl = shadow.querySelector(".defs");
    statusEl = shadow.querySelector(".status");

    shadow.addEventListener("click", onShadowClick);
    card.addEventListener("mouseenter", () => {
      clearTimeout(hideTimer);
      if (ME.playerControls && ME.playerControls.onHoverEnter) {
        ME.playerControls.onHoverEnter("popup");
      }
    });
    card.addEventListener("mouseleave", () => {
      if (shown && current && current.source === "hover") scheduleHide();
    });

    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    document.addEventListener("mouseup", onDocumentMouseUp, true);
    document.addEventListener("keydown", onDocumentKeyDown, true);
    document.addEventListener("fullscreenchange", onViewportChange);
    document.addEventListener("webkitfullscreenchange", onViewportChange);
    window.addEventListener("resize", onViewportChange, { passive: true });
    window.addEventListener("scroll", onViewportChange, true);

    try {
      if (chrome && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && changes[GLOSSARY_KEY]) {
            applyGlossaryEntries(changes[GLOSSARY_KEY].newValue || []);
          }
        });
      }
    } catch (e) {
      /* bỏ qua */
    }

    bindOverlay();
    syncSavedWords();
    syncGlossary();
    ME.log("word popup ready:", adapter && adapter.id);
  }

  ME.wordPopup = {
    init,
    hide,
    reposition: position,
    isOpen: () => shown,
    refreshSaved: syncSavedWords,
  };
})();
