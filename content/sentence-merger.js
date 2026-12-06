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

  function joinCuePair(a, b) {
    const left = String(a || "").trim();
    const right = String(b || "").trim();
    if (!left) return right;
    if (!right) return left;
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

    const cleanList = cues
      .map((c, rawIdx) => ({
        rawIdx,
        start: Number(c.start) || 0,
        end: Number(c.end) || 0,
        text: ME.util.normalizeCue(c.text),
      }))
      .filter((c) => c.text && c.end >= c.start);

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
    return groups;
  }

  // Tìm câu đã gộp chứa cue đang phát tại thời điểm videoTime.
  function findSentenceAt(groups, videoTime, currentCueText = "") {
    if (!Array.isArray(groups) || !groups.length) return null;
    const t = Number(videoTime) || 0;
    const normCue = ME.util.normalizeCue(currentCueText);

    // 1) Ưu tiên nhóm khớp thời gian VÀ chứa đúng nội dung cue hiện tại
    const timeMatches = groups.filter((g) => t >= g.start - 0.3 && t <= g.end + 0.35);
    if (normCue && timeMatches.length) {
      const exact = timeMatches.find(
        (g) =>
          g.cues.some((c) => c.text === normCue) ||
          g.text.includes(normCue)
      );
      if (exact) return exact;
    }
    if (timeMatches.length) return timeMatches[0];

    // 2) Dự phòng nếu clock lệch nhẹ: tìm nhóm có cue trùng chữ gần thời điểm t nhất
    if (normCue) {
      let best = null;
      let bestDist = Infinity;
      for (const g of groups) {
        if (!g.cues.some((c) => c.text === normCue) && !g.text.includes(normCue)) continue;
        const dist = t < g.start ? g.start - t : t > g.end ? t - g.end : 0;
        if (dist < bestDist && dist <= 5) {
          best = g;
          bestDist = dist;
        }
      }
      if (best) return best;
    }

    return null;
  }

  // Bộ đệm trượt cho trang không có VTT trước (Udemy) + ghi nhận lịch sử câu cho Gemini.
  function createLiveMerger() {
    let openCues = []; // [{ text, lastSeenTime, ended }]
    let completed = []; // string[] các câu hoàn chỉnh gần nhất
    let activeCueText = "";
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
      }
      lastTickVideoTime = vt;
      if (currentText && openCues.length && openCues[openCues.length - 1].text === currentText) {
        openCues[openCues.length - 1].lastSeenTime = vt;
      }
    }

    function onCue(cueText, videoTime, { mergeEnabled = true } = {}) {
      const norm = ME.util.normalizeCue(cueText);
      if (!norm) {
        activeCueText = "";
        return { sentenceText: "", previousSentences: completed.slice(-3) };
      }

      const vt = Number.isFinite(Number(videoTime)) ? Number(videoTime) : 0;

      if (!mergeEnabled) {
        if (activeCueText && activeCueText !== norm) {
          pushCompleted(activeCueText);
        }
        activeCueText = norm;
        return { sentenceText: norm, previousSentences: completed.slice(-3) };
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

      if (!openCues.length || openCues[openCues.length - 1].text !== norm) {
        // Đảm bảo tổng độ dài không vượt ngưỡng: nếu quá dài thì đẩy bớt cue đầu vào lịch sử.
        const maxLiveChars = charBudgetFor(norm, 0);
        while (
          openCues.length &&
          (joinCueList([...openCues.map((x) => x.text), norm]).length > maxLiveChars ||
            openCues.length >= 3)
        ) {
          const dropped = openCues.shift();
          if (dropped) pushCompleted(dropped.text);
        }
        openCues.push({
          text: norm,
          lastSeenTime: vt,
          ended: endsSentence(norm),
        });
      }

      activeCueText = norm;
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
    mergeCues,
    findSentenceAt,
    createLiveMerger,
  };
})();
