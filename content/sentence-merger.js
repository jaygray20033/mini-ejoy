// Gộp các cue phụ đề bị ngắt giữa chừng thành câu hoàn chỉnh trước khi dịch (Phase 3B - Tầng A).
//
// Gồm 2 chế độ:
// 1) mergeCues(cues): dùng khi có sẵn danh sách cue (Coursera track / VTT).
//    Gom các cue liền kề cho tới khi gặp dấu kết câu (. ? !), khoảng nghỉ > 1.5s,
//    hoặc vượt giới hạn độ dài (~220 ký tự / 4 cue).
// 2) createLiveMerger(): bộ đệm trượt dùng cho trang chỉ đọc DOM trực tiếp (Udemy),
//    ghép cue đang hiện với tối đa 2 cue chưa trọn câu ngay trước đó nếu cách nhau <= 1.5s,
//    đồng thời lưu 3 câu hoàn chỉnh gần nhất làm ngữ cảnh cho Gemini.
(() => {
  const ME = window.MiniEjoy;

  const DEFAULT_MAX_GAP_SEC = 1.5;
  const DEFAULT_MAX_CHARS = 220;
  const DEFAULT_CJK_MAX_CHARS = 110;
  const DEFAULT_MAX_CUES = 4;
  const ABBREV_END_RE = /\b(mr|mrs|ms|dr|prof|vs|etc|st|jr|sr|fig|no|vol|e\.g|i\.e)\.$/i;
  const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

  function endsSentence(text) {
    const t = String(text || "").trim();
    if (!t) return false;
    if (ABBREV_END_RE.test(t)) return false;
    return /[.?!…｡。！？]["')\]»”’」』）》】]*$/.test(t);
  }

  // Cắt bỏ phần đầu của nextText nếu nó lặp lại toàn bộ hoặc phần đuôi của prevText vừa hiển thị (chống lặp Rollup VTT/DOM).
  function stripPrefixOverlap(prevText, nextText) {
    const prev = String(prevText || "").trim();
    const next = String(nextText || "").trim();
    if (!prev) return next;
    if (!next) return "";

    const prevLow = prev.toLowerCase();
    const nextLow = next.toLowerCase();

    if (nextLow === prevLow) return "";
    if (nextLow.startsWith(prevLow + " ")) {
      return next.slice(prev.length).replace(/^[,;:\s—-]+/, "").trim();
    }
    if (prevLow.length >= 10 && prevLow.endsWith(" " + nextLow)) {
      return "";
    }

    if (!CJK_RE.test(prev) && !CJK_RE.test(next)) {
      const pWords = prev.split(/\s+/);
      const nWords = next.split(/\s+/);
      const maxOverlap = Math.min(pWords.length, nWords.length, 12);
      for (let k = maxOverlap; k >= 2; k--) {
        const suffix = pWords.slice(-k).join(" ").toLowerCase();
        const prefix = nWords.slice(0, k).join(" ").toLowerCase();
        if (suffix === prefix) {
          return nWords.slice(k).join(" ").replace(/^[,;:\s—-]+/, "").trim();
        }
      }
    }
    return next;
  }

  function joinCuePair(a, b) {
    const left = String(a || "").trim();
    const right = String(b || "").trim();
    if (!left) return right;
    if (!right) return left;

    const leftLow = left.toLowerCase();
    const rightLow = right.toLowerCase();
    // Khử trùng lặp nếu VTT/track kiểu rollup lặp lại nguyên câu trước ở đầu câu sau
    if (rightLow === leftLow) return left;
    if (rightLow.startsWith(leftLow + " ")) return right;
    if (leftLow.endsWith(" " + rightLow)) return left;

    // Khử trùng lặp gối đầu đuôi-đầu (từ 2 từ trở lên, vd: "welcome to our docker" + "our docker course")
    if (!CJK_RE.test(left) && !CJK_RE.test(right)) {
      const lWords = left.split(/\s+/);
      const rWords = right.split(/\s+/);
      const maxOverlap = Math.min(lWords.length, rWords.length, 10);
      for (let k = maxOverlap; k >= 2; k--) {
        const suffix = lWords.slice(-k).join(" ").toLowerCase();
        const prefix = rWords.slice(0, k).join(" ").toLowerCase();
        if (suffix === prefix) {
          return [...lWords, ...rWords.slice(k)].join(" ").replace(/\s+/g, " ").trim();
        }
      }
    }

    if (CJK_RE.test(left.slice(-1)) && CJK_RE.test(right[0])) {
      return (left + right).replace(/\s+/g, " ").trim();
    }
    return `${left} ${right}`.replace(/\s+/g, " ").trim();
  }

  function joinCueList(items) {
    let acc = "";
    for (const item of items) {
      acc = acc ? joinCuePair(acc, item) : String(item || "").trim();
    }
    return acc;
  }

  function charBudgetFor(text, explicitMax) {
    if (explicitMax) return Number(explicitMax);
    return CJK_RE.test(text) ? DEFAULT_CJK_MAX_CHARS : DEFAULT_MAX_CHARS;
  }

  function mergeCues(cues, opts = {}) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const maxGap = Number(opts.maxGapSec) || DEFAULT_MAX_GAP_SEC;
    const maxChars = Number(opts.maxChars) || DEFAULT_MAX_CHARS;
    const maxCues = Number(opts.maxCues) || DEFAULT_MAX_CUES;

    const rawNormalized = cues
      .map((c, rawIdx) => {
        const norm = ME.util.normalizeCue(c.text);
        return {
          rawIdx,
          start: Number(c.start) || 0,
          end: Number(c.end) || 0,
          rawText: norm,
          text: norm,
          aliases: norm ? [norm] : [],
        };
      })
      .filter((c) => c.text && c.end >= c.start);

    if (!rawNormalized.length) return [];

    // Khử lặp tuần tự cho VTT kiểu Rollup 2 dòng (rất phổ biến trên Coursera/Udemy/YouTube ASR:
    // Cue 1 = "Line 1", Cue 2 = "Line 1 Line 2", Cue 3 = "Line 2 Line 3") TRƯỚC KHI chia nhóm câu,
    // đảm bảo không bao giờ bị lặp lại "Line 2" ở đầu nhóm câu tiếp theo!
    const cleanList = [];
    for (const item of rawNormalized) {
      if (!cleanList.length) {
        cleanList.push(item);
        continue;
      }
      const prev = cleanList[cleanList.length - 1];
      if (item.start - prev.end <= 2.2) {
        const stripped = stripPrefixOverlap(prev.rawText, item.text);
        if (!stripped) {
          prev.end = Math.max(prev.end, item.end);
          if (!prev.aliases.includes(item.rawText)) prev.aliases.push(item.rawText);
          continue;
        }
        item.text = stripped;
      }
      cleanList.push(item);
    }

    if (!cleanList.length) return [];

    // Phát hiện phụ đề tự động ASR thiếu dấu chấm câu (tỷ lệ cue có .?!。！？ < 18%):
    // Không gộp 4 câu dài thành khối 10–12 giây gây hiện trước lời nói ("lúc nhanh lúc trễ"),
    // chỉ ghép các mẩu cực ngắn (< 32 ký tự, sát nhau <= 0.25s) để giữ nhịp 1:1 với miệng người nói!
    let punctuatedCount = 0;
    for (const c of cleanList) {
      if (endsSentence(c.text)) punctuatedCount++;
    }
    const isUnpunctuatedAsr =
      !opts.maxCues &&
      !opts.maxChars &&
      cleanList.length >= 4 &&
      punctuatedCount / cleanList.length < 0.18;

    const effectiveMaxGap = isUnpunctuatedAsr ? 0.25 : maxGap;
    const effectiveMaxCues = isUnpunctuatedAsr ? 2 : maxCues;

    const groups = [];
    let cur = null;

    for (const cue of cleanList) {
      if (!cur) {
        cur = {
          index: groups.length,
          start: cue.start,
          end: cue.end,
          text: cue.text,
          cues: [cue],
        };
        continue;
      }

      const gap = cue.start - cur.end;
      const prevEnded = endsSentence(cur.text) || (isUnpunctuatedAsr && cur.text.length >= 32);
      const nextText = joinCuePair(cur.text, cue.text);
      const limitChars = isUnpunctuatedAsr
        ? Math.min(78, charBudgetFor(nextText, opts.maxChars))
        : charBudgetFor(nextText, opts.maxChars);
      const tooLong = nextText.length > limitChars || cur.cues.length >= effectiveMaxCues;

      if (prevEnded || gap > effectiveMaxGap || gap < -1.0 || tooLong) {
        groups.push(cur);
        cur = {
          index: groups.length,
          start: cue.start,
          end: cue.end,
          text: cue.text,
          cues: [cue],
        };
      } else {
        cur.end = Math.max(cur.end, cue.end);
        cur.text = nextText;
        cur.cues.push(cue);
      }
    }

    if (cur) groups.push(cur);

    // Khử chồng lấp thời gian giữa các nhóm liên tiếp (khi VTT gốc có cue chồng nhau) để findSentenceAt không nhảy lùi
    for (let i = 0; i < groups.length - 1; i++) {
      if (groups[i].end > groups[i + 1].start) {
        groups[i].end = Math.max(groups[i].start + 0.18, groups[i + 1].start - 0.02);
      }
    }

    return groups;
  }

  function groupMatchesCue(g, normCue) {
    if (!g || !normCue) return false;
    return g.cues.some(
      (c) =>
        c.text === normCue ||
        c.rawText === normCue ||
        (Array.isArray(c.aliases) && c.aliases.includes(normCue))
    );
  }

  // Tìm câu đã gộp chứa cue đang phát tại thời điểm videoTime.
  function findSentenceAt(groups, videoTime, currentCueText = "") {
    if (!Array.isArray(groups) || !groups.length) return null;
    const t = Number(videoTime) || 0;
    const normCue = ME.util.normalizeCue(currentCueText);

    // 1) Ưu tiên nhóm khớp thời gian VÀ chứa đúng cue hiện tại
    const timeMatches = groups.filter((g) => t >= g.start - 0.45 && t <= g.end + 0.35);
    if (normCue && timeMatches.length) {
      const exactCue = timeMatches.find((g) => groupMatchesCue(g, normCue));
      if (exactCue) return exactCue;
      if (normCue.length >= 10) {
        const subMatch = timeMatches.find((g) => g.text.includes(normCue));
        if (subMatch) return subMatch;
      }
    }

    // 2) Nếu có normCue cụ thể: tìm nhóm gần thời điểm hiện tại nhất chứa đúng cue đó
    if (normCue) {
      let best = null;
      let bestDist = Infinity;
      for (const g of groups) {
        const matched =
          groupMatchesCue(g, normCue) || (normCue.length >= 10 && g.text.includes(normCue));
        if (!matched) continue;
        const dist = t < g.start ? g.start - t : t > g.end ? t - g.end : 0;
        if (dist < bestDist && dist <= 5) {
          best = g;
          bestDist = dist;
        }
      }
      if (best) return best;
    }

    if (timeMatches.length) return timeMatches[timeMatches.length - 1];
    return null;
  }

  // Bộ đệm trực tiếp cho trang đọc DOM (Udemy, Bilibili, TED...):
  // - Ở chế độ mặc định trực tiếp (mergeEnabled: false): KHÔNG ghép lặp lại cue cũ đã hiện trên màn hình,
  //   đồng thời tự cắt phần gối đầu nếu DOM của trang web cuộn lặp lại câu trước ("A" -> "A + B" => chỉ lấy "B"),
  //   và lưu 3 câu gần nhất làm ngữ cảnh cho AI dịch chuẩn xác câu đang dở.
  // - Ở chế độ gộp tĩnh (mergeEnabled: true): khi vượt ngưỡng 3 cue không dấu chấm thì chốt nguyên cụm sang lịch sử
  //   thay vì trượt cửa sổ từng cue một gây lặp 3 lần liên tiếp.
  function createLiveMerger() {
    let openCues = []; // [{ text, lastSeenTime, ended }]
    let completed = []; // string[] các câu gần nhất làm ngữ cảnh cho Gemini/OpenRouter
    let activeCueText = "";
    let lastCueTime = -1;
    let lastTickVideoTime = -1;

    function pushCompleted(sentence) {
      const s = String(sentence || "").trim();
      if (!s) return;
      if (completed[completed.length - 1] !== s) {
        completed.push(s);
        if (completed.length > 6) completed.shift();
      }
    }

    function reset() {
      openCues = [];
      completed = [];
      activeCueText = "";
      lastCueTime = -1;
      lastTickVideoTime = -1;
    }

    // Gọi mỗi tick để cập nhật thời điểm kết thúc thật của cue đang hiện trên màn hình.
    function touch(videoTime, currentText) {
      const vt = Number(videoTime);
      if (!Number.isFinite(vt)) return;
      if (lastTickVideoTime >= 0 && (vt < lastTickVideoTime - 0.5 || vt - lastTickVideoTime > 10)) {
        // Người dùng vừa tua video -> xoá bộ đệm trượt cũ
        openCues = [];
        activeCueText = "";
        lastCueTime = -1;
      }
      lastTickVideoTime = vt;
      if (currentText) {
        lastCueTime = vt;
        if (openCues.length && openCues[openCues.length - 1].text === currentText) {
          openCues[openCues.length - 1].lastSeenTime = vt;
        }
      }
    }

    function onCue(cueText, videoTime, { mergeEnabled = true } = {}) {
      const norm = ME.util.normalizeCue(cueText);
      if (!norm) {
        return { sentenceText: "", previousSentences: completed.slice(-3) };
      }

      const vt = Number.isFinite(Number(videoTime)) ? Number(videoTime) : 0;

      if (!mergeEnabled) {
        let delta = norm;
        if (activeCueText && activeCueText !== norm) {
          const gap = lastCueTime >= 0 ? vt - lastCueTime : 0;
          if (gap >= -0.3 && gap <= 8.0) {
            delta = stripPrefixOverlap(activeCueText, norm);
          }
          pushCompleted(activeCueText);
        } else if (activeCueText === norm) {
          lastCueTime = vt;
          return { sentenceText: norm, previousSentences: completed.slice(-3) };
        }
        activeCueText = norm;
        lastCueTime = vt;
        return {
          sentenceText: delta,
          skipDuplicate: !delta,
          previousSentences: completed.slice(-3),
        };
      }

      // Nếu cue vừa rồi đã kết thúc câu (.?!), đóng bộ đệm cũ sang completed trước khi nhận cue mới.
      if (openCues.length && activeCueText && activeCueText !== norm) {
        const last = openCues[openCues.length - 1];
        const gap = vt - (Number.isFinite(last.lastSeenTime) ? last.lastSeenTime : vt);

        if (last.ended || gap > DEFAULT_MAX_GAP_SEC || gap < -0.5) {
          pushCompleted(joinCueList(openCues.map((x) => x.text)));
          openCues = [];
        }
      }

      const cleanIncoming = openCues.length
        ? stripPrefixOverlap(openCues[openCues.length - 1].text, norm)
        : norm;
      if (!cleanIncoming) {
        activeCueText = norm;
        return {
          sentenceText: joinCueList(openCues.map((x) => x.text)),
          previousSentences: completed.slice(-3),
        };
      }

      if (!openCues.length || openCues[openCues.length - 1].text !== cleanIncoming) {
        // Nếu quá 3 cue hoặc vượt ngưỡng ký tự mà vẫn chưa có dấu kết câu -> chốt gọn cả cụm sang completed,
        // mở cụm mới tinh (tuyệt đối KHÔNG shift từng cue kiểu [C1,C2,C3] -> [C2,C3,C4] gây lặp lại C2+C3!).
        const maxLiveChars = charBudgetFor(cleanIncoming, 0);
        if (
          openCues.length >= 3 ||
          (openCues.length &&
            joinCueList([...openCues.map((x) => x.text), cleanIncoming]).length > maxLiveChars)
        ) {
          pushCompleted(joinCueList(openCues.map((x) => x.text)));
          openCues = [];
        }
        openCues.push({
          text: cleanIncoming,
          lastSeenTime: vt,
          ended: endsSentence(cleanIncoming),
        });
      }

      activeCueText = norm;
      lastCueTime = vt;
      const sentenceText = joinCueList(openCues.map((x) => x.text));

      return {
        sentenceText,
        previousSentences: completed.slice(-3),
      };
    }

    return {
      reset,
      touch,
      onCue,
      getPreviousSentences: () => completed.slice(-3),
    };
  }

  ME.merger = {
    endsSentence,
    stripPrefixOverlap,
    mergeCues,
    findSentenceAt,
    createLiveMerger,
  };
})();
