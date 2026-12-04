// Tách từ tiếng Anh trong phụ đề + đoán dạng gốc (lemma) bằng quy tắc đơn giản.
// Dùng cho overlay (bọc <span class="word">) và popup tra từ.
(() => {
  const ME = window.MiniEjoy;

  // Giữ nguyên: don't, it’s, well-known, 3.14 (phần số tách riêng), tên có dấu.
  const WORD_RE = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

  // Các dạng bất quy tắc thường gặp. Không cố bao phủ mọi từ.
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

  // Bỏ dấu câu ở hai đầu, giữ apostrophe/gạch nối bên trong.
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
    const base = lemma(clean);
    return !!(base && savedSet.has(base));
  }

  function tokenize(text, savedSet) {
    const value = String(text || "");
    const frag = document.createDocumentFragment();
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

  // Trả về dạng gốc "đủ tin" theo quy tắc; popup vẫn có thể tra API để xác nhận.
  function lemma(word) {
    const raw = cleanWord(word).toLowerCase();
    if (!raw || raw.length < 3) return raw;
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

  // Các biến thể để thử tra từ điển khi từ gốc không có kết quả.
  function lemmaCandidates(word) {
    const raw = cleanWord(word).toLowerCase();
    if (!raw) return [];
    const out = [];
    const push = (v) => {
      if (v && v !== raw && !out.includes(v)) out.push(v);
    };
    push(lemma(raw));
    const l = lemma(raw);
    if (l) push(l + "e");
    return out;
  }

  ME.words = { tokenize, cleanWord, lemma, lemmaCandidates, isSavedWord, WORD_RE };
})();
