// Tách từ đa ngôn ngữ trong phụ đề + đoán dạng gốc (lemma) cho tiếng Anh (Phase 4 & Phase 10E).
// - Tiếng Anh / ngôn ngữ có dấu cách: giữ nguyên regex giữ dấu nháy/gạch nối (don't, well-known).
// - Tiếng Nhật / tiếng Trung (không có dấu cách giữa từ): dùng Intl.Segmenter có sẵn trong trình duyệt
//   để tách chính xác từng từ (vd: "日本語を勉強しています" -> 日本語 | を | 勉強 | し | て | い | ます).
(() => {
  const ME = window.MiniEjoy;

  // Giữ nguyên: don't, it’s, well-known, 3.14 (phần số tách riêng), tên có dấu.
  const WORD_RE = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
  const CJK_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const KANA_RE = /[\u3040-\u30ff]/;

  const segmenterCache = new Map();

  function getSegmenter(lang) {
    if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
    const key = lang === "ja" ? "ja" : "zh";
    if (!segmenterCache.has(key)) {
      try {
        segmenterCache.set(key, new Intl.Segmenter(key, { granularity: "word" }));
      } catch (e) {
        segmenterCache.set(key, null);
      }
    }
    return segmenterCache.get(key);
  }

  // Các dạng bất quy tắc thường gặp trong tiếng Anh.
  const IRREGULAR = {
    am: "be", is: "be", are: "be", was: "be", were: "be", been: "be", being: "be",
    has: "have", had: "have", having: "have",
    does: "do", did: "do", done: "do", doing: "do",
    went: "go", gone: "go", goes: "go",
    ran: "run", came: "come",
    saw: "see", seen: "see",
    made: "make", took: "take", taken: "take",
    gave: "give", given: "give",
    got: "get", gotten: "get",
    found: "find", thought: "think", bought: "buy", brought: "bring",
    said: "say", told: "tell", knew: "know", known: "know",
    wrote: "write", written: "write", spoke: "speak", spoken: "speak",
    broke: "break", broken: "break", chose: "choose", chosen: "choose",
    ate: "eat", eaten: "eat", drank: "drink", drunk: "drink",
    began: "begin", begun: "begin", became: "become",
    felt: "feel", left: "leave", kept: "keep", held: "hold",
    stood: "stand", understood: "understand", won: "win", lost: "lose",
    met: "meet", paid: "pay", sent: "send", spent: "spend",
    built: "build", heard: "hear", sat: "sit", slept: "sleep",
    children: "child", men: "man", women: "woman", people: "person",
    feet: "foot", teeth: "tooth", mice: "mouse",
    better: "good", best: "good", worse: "bad", worst: "bad",
    more: "much", most: "much", less: "little",
    lied: "lie", died: "die", tied: "tie",
  };

  function cleanWord(word) {
    return String(word || "")
      .replace(/^[^\p{L}\p{N}]+/u, "")
      .replace(/[^\p{L}\p{N}]+$/u, "");
  }

  function isSavedWord(rawWord, savedSet) {
    if (!savedSet || !savedSet.size) return false;
    const clean = cleanWord(rawWord).toLowerCase();
    if (!clean) return false;
    if (savedSet.has(clean)) return true;
    if (CJK_SCRIPT_RE.test(clean)) return false;
    const base = lemma(clean);
    return !!(base && savedSet.has(base));
  }

  function segmentCjkTokens(text, langHint = "auto") {
    const hint = String(langHint || "").toLowerCase();
    const segLang = hint.startsWith("ja") || KANA_RE.test(text) ? "ja" : "zh";
    const seg = getSegmenter(segLang);
    if (seg) {
      const out = [];
      for (const item of seg.segment(text)) {
        out.push({ text: item.segment, isWord: !!item.isWordLike });
      }
      return out;
    }
    // Dự phòng nếu môi trường không có Intl.Segmenter: tách từng từ Latin hoặc từng cụm CJK ngắn
    const fallbackRe = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[\u3040-\u309f]+|[\u30a0-\u30ff]+|[\u4e00-\u9fff]{1,2}|[^\s]/gu;
    const out = [];
    let last = 0;
    let m;
    while ((m = fallbackRe.exec(text))) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), isWord: false });
      const tok = m[0];
      out.push({ text: tok, isWord: /[\p{L}\p{N}]/u.test(tok) });
      last = m.index + tok.length;
    }
    if (last < text.length) out.push({ text: text.slice(last), isWord: false });
    return out;
  }

  function tokenize(text, savedSet, lang = "auto") {
    const value = String(text || "");
    const frag = document.createDocumentFragment();
    if (!value) return frag;

    // Dùng Intl.Segmenter khi câu chứa chữ Nhật / chữ Hán
    if (CJK_SCRIPT_RE.test(value)) {
      const tokens = segmentCjkTokens(value, lang);
      for (const tok of tokens) {
        if (tok.isWord) {
          const span = document.createElement("span");
          span.className = isSavedWord(tok.text, savedSet) ? "word saved" : "word";
          span.dataset.word = tok.text;
          span.textContent = tok.text;
          frag.appendChild(span);
        } else {
          frag.appendChild(document.createTextNode(tok.text));
        }
      }
      return frag;
    }

    WORD_RE.lastIndex = 0;
    let last = 0;
    let m;
    while ((m = WORD_RE.exec(value))) {
      if (m.index > last) frag.appendChild(document.createTextNode(value.slice(last, m.index)));
      const span = document.createElement("span");
      span.className = isSavedWord(m[0], savedSet) ? "word saved" : "word";
      span.dataset.word = m[0];
      span.textContent = m[0];
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < value.length) frag.appendChild(document.createTextNode(value.slice(last)));
    return frag;
  }

  function lemma(word) {
    const raw = cleanWord(word).toLowerCase();
    if (!raw || raw.length < 3 || CJK_SCRIPT_RE.test(raw)) return raw;
    if (IRREGULAR[raw]) return IRREGULAR[raw];

    if (/'s$/.test(raw)) return raw.slice(0, -2);
    if (/ied$/.test(raw) && raw.length > 4) return raw.slice(0, -3) + "y";

    if (/ing$/.test(raw) && raw.length > 4) {
      let base = raw.slice(0, -3);
      if (/([b-df-hj-np-tv-z])\1$/.test(base)) base = base.slice(0, -1);
      else if (/[svcz]$/.test(base)) base += "e";
      return base;
    }

    if (/ed$/.test(raw) && raw.length > 4) {
      let base = raw.slice(0, -2);
      if (/([b-df-hj-np-tv-z])\1$/.test(base)) base = base.slice(0, -1);
      else if (/[svcz]$/.test(base)) base += "e";
      return base;
    }

    return raw;
  }

  function lemmaCandidates(word) {
    const raw = cleanWord(word).toLowerCase();
    if (!raw || CJK_SCRIPT_RE.test(raw)) return [];
    const out = [];
    const push = (v) => {
      if (v && v !== raw && !out.includes(v)) out.push(v);
    };
    push(lemma(raw));
    const l = lemma(raw);
    if (l) push(l + "e");
    return out;
  }

  ME.words = {
    tokenize,
    segmentCjkTokens,
    cleanWord,
    lemma,
    lemmaCandidates,
    isSavedWord,
    WORD_RE,
  };
})();
