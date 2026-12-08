// Adapter YouTube (v1.0.1 – TimedText 0ms Lookahead + Fast Anti-Garbage DOM Fallback).
// 1) Ưu tiên số 1 (trên YouTube thật): đọc URL captionTracks từ youtube-bridge.js (data-mini-ejoy-yt-tracks),
//    tải trước toàn bộ phụ đề JSON3 để:
//    - Dịch đón đầu (prefetch) theo lô 12 câu trước 45 giây -> hiện phụ đề 0 ms ngay khi người nói mở lời!
//    - Ngắt câu gọn gàng (<= 95 ký tự), cắt bỏ phần chồng lấp thời gian của ASR rollup, không bao giờ dồn chữ rác.
// 2) Dự phòng số 2 (khi chưa tải xong JSON3 hoặc YouTube chặn track URL): đọc DOM trực tiếp
//    với lọc thông báo cài đặt ("Click ⚙️ for settings"), giới hạn tối đa 1 dòng cuộn trước (~115 ký tự),
//    và ngắt phát nhanh (~250 ms nghỉ / ~1.1s nói liên tục) để bám sát giọng nói.
(() => {
  const ME = window.MiniEjoy;

  const SELECTORS = {
    player: "#movie_player, .html5-video-player",
    excludedPlayer:
      "#inline-preview-player, #shorts-player, ytd-video-preview, ytd-reel-video-renderer",
    video: "video.html5-main-video, video",
    captionContainer: "#ytp-caption-window-container, .ytp-caption-window-container",
    captionWindow: ".caption-window",
    rollupClass: "ytp-caption-window-rollup",
    visualLine: ".caption-visual-line",
    segment: ".ytp-caption-segment",
    adClasses: ["ad-showing", "ad-interrupting"],
    autohideClass: "ytp-autohide",
    liveClass: "ytp-live",
    liveTimeDisplay: ".ytp-time-display.ytp-live",
    liveBadge: ".ytp-live-badge",
    miniplayerHost: "ytd-miniplayer",
    miniplayerActive: "ytd-miniplayer[active], .ytp-miniplayer-ui",
  };

  // Các dòng thông báo hệ thống của YouTube hay hiện trong .caption-window khi vừa bật CC -> bỏ qua hoàn toàn!
  const YT_BANNER_NOISE_RE =
    /click\s+.*for\s+settings|nhấn\s+vào\s+.*cài\s+đặt|subtitles\/closed\s+captions|phụ\s+đề\/phụ\s+đề\s+ẩn|auto-translate|dịch\s+tự\s+động|\benglish\s*\(auto-generated\)\s*>>|\btiếng\s+anh\s*\(tự\s+động\s+tạo\)/i;

  const CLEAR_DELAY_MS = 220;
  const UTTERANCE_BREAK_MS = 950;
  const SILENCE_RESET_MS = 1500;
  const MAX_SENTENCE_CHARS = 115;
  const TIMED_LOOKAHEAD_SEC = 0.14; // Hiện sớm 140 ms để khớp ngay âm tiết đầu tiên của người nói
  const DANGLING_END_RE =
    /\b(a|an|the|my|your|his|her|our|their|its|to|of|in|on|at|for|with|by|from|into|and|or|but|that|which|who|is|are|was|were|be|been|have|has|had|do|does|did|will|would|can|could|should)$/i;

  const stab = {
    rawKey: "",
    prevLines: [],
    rolledPrefix: [],
    consumedPrefix: [],
    lastChangeAt: 0,
    utteranceStartAt: 0,
    lastNonEmptyAt: 0,
    lastEmitAt: 0,
    stableText: "",
    sentenceClosed: false,
    lastVideoTime: -1,
  };

  // Trạng thái phụ đề TimedText tải trước (JSON3) cho video hiện tại
  const timedState = {
    key: "", // `${videoId}|${lang}`
    status: "idle", // idle | loading | ready | error
    cues: [], // [{ start, end, text }]
    lang: "",
  };

  let navBound = false;
  let navNotify = null;
  let lastDetectedLang = "";
  let timedActiveForVideo = false;

  function resetStabilizer() {
    stab.rawKey = "";
    stab.prevLines = [];
    stab.rolledPrefix = [];
    stab.consumedPrefix = [];
    stab.lastChangeAt = 0;
    stab.utteranceStartAt = 0;
    stab.lastNonEmptyAt = 0;
    stab.lastEmitAt = 0;
    stab.stableText = "";
    stab.sentenceClosed = false;
    stab.lastVideoTime = -1;
  }

  function resetTimedState() {
    timedState.key = "";
    timedState.status = "idle";
    timedState.cues = [];
    timedState.lang = "";
    timedActiveForVideo = false;
  }

  function hasActiveMiniplayer() {
    const mini = document.querySelector(SELECTORS.miniplayerActive);
    if (!mini) return false;
    return (mini.clientWidth || 0) > 0 && (mini.clientHeight || 0) > 0;
  }

  function isShortsOnly() {
    return /^\/shorts(\/|$)/i.test(location.pathname) && !hasActiveMiniplayer();
  }

  function isWatchOrEmbedPath() {
    return /^\/(watch|embed|live)(\/|$)/i.test(location.pathname);
  }

  function isExcluded(el) {
    if (!el) return true;
    return !!(
      el.matches(SELECTORS.excludedPlayer) || el.closest(SELECTORS.excludedPlayer)
    );
  }

  function findPlayer() {
    if (isShortsOnly()) return null;

    const main = document.querySelector("#movie_player");
    if (main && !isExcluded(main)) {
      const hasSize = (main.clientWidth || 0) > 0 && (main.clientHeight || 0) > 0;
      if (hasSize || isWatchOrEmbedPath() || hasActiveMiniplayer()) return main;
      return null;
    }

    const candidates = [...document.querySelectorAll(SELECTORS.player)].filter(
      (el) => !isExcluded(el)
    );
    if (!candidates.length) return null;

    const visible = candidates
      .map((el) => ({ el, area: (el.clientWidth || 0) * (el.clientHeight || 0) }))
      .filter((x) => x.area > 0)
      .sort((a, b) => b.area - a.area);

    if (visible.length) return visible[0].el;
    return isWatchOrEmbedPath() ? candidates[0] : null;
  }

  function findVideo() {
    if (isShortsOnly()) return null;
    const player = findPlayer();
    if (player) {
      const v = player.querySelector(SELECTORS.video);
      if (v) return v;
    }
    return null;
  }

  function isAdShowing(player) {
    if (!player) return false;
    return SELECTORS.adClasses.some((c) => player.classList.contains(c));
  }

  function isLivestream(player, video) {
    if (player) {
      if (player.classList.contains(SELECTORS.liveClass)) return true;
      if (player.querySelector(SELECTORS.liveTimeDisplay)) return true;
    }
    if (video && video.duration === Infinity) return true;
    return false;
  }

  function isDesiredCaptionLang(lang) {
    const raw = String(lang || "").trim();
    const src =
      (ME.detectors &&
        ME.detectors.savedRule &&
        ME.detectors.savedRule.getSourceLangOverride &&
        ME.detectors.savedRule.getSourceLangOverride()) ||
      (ME.config && ME.config.sourceLang) ||
      "en";
    const tgt = (ME.config && ME.config.targetLang) || "vi";
    if (window.MiniEjoyLangs && window.MiniEjoyLangs.matchesSourceLang) {
      if (!raw) return src === "auto";
      return window.MiniEjoyLangs.matchesSourceLang(raw, src, tgt);
    }
    return /^en(-|_|$)/i.test(raw);
  }

  // --- PHẦN A: NHẬN TRỰC TIẾP GÓI TIMEDTEXT (CÓ SẴN &pot=) TỪ YOUTUBE PLAYER + DỰ PHÒNG ---
  let lastBridgeCacheRaw = "";
  let bridgeListenerBound = false;

  function parseTimedTextXml(xmlText) {
    if (!xmlText || !xmlText.includes("<")) return [];
    const out = [];
    // Hỗ trợ cả <text start="1.2" dur="3.4">...</text> (fmt=srv1) và <p t="1200" d="3400">...</p> (fmt=srv3)
    const textTagRe = /<(?:text|p)\b([^>]*)>([\s\S]*?)<\/(?:text|p)>/gi;
    let m;
    while ((m = textTagRe.exec(xmlText))) {
      const attrs = m[1] || "";
      const body = m[2] || "";
      const startAttr = attrs.match(/\bstart="([\d.]+)"/i);
      const durAttr = attrs.match(/\bdur="([\d.]+)"/i);
      const tMsAttr = attrs.match(/\bt="(\d+)"/i);
      const dMsAttr = attrs.match(/\bd="(\d+)"/i);

      let startSec = 0;
      let durSec = 2.5;
      if (startAttr) {
        startSec = parseFloat(startAttr[1]) || 0;
        durSec = durAttr ? parseFloat(durAttr[1]) || 2.5 : 2.5;
      } else if (tMsAttr) {
        startSec = (parseInt(tMsAttr[1], 10) || 0) / 1000;
        durSec = dMsAttr ? (parseInt(dMsAttr[1], 10) || 2500) / 1000 : 2.5;
      }

      const plain = cleanYoutubeLine(
        ME.util && ME.util.cleanCue ? ME.util.cleanCue(body) : body.replace(/<[^>]+>/g, " ")
      );
      if (!plain || YT_BANNER_NOISE_RE.test(plain)) continue;
      out.push({ start: startSec, end: Math.max(startSec + 0.3, startSec + durSec), text: plain });
    }
    return finalizeSequentialCues(out);
  }

  function finalizeSequentialCues(rawCues) {
    if (!rawCues.length) return [];
    rawCues.sort((a, b) => a.start - b.start);

    const cleaned = [];
    let lastRawText = "";
    for (let i = 0; i < rawCues.length; i++) {
      const cur = { ...rawCues[i] };
      const origText = cur.text;
      if (cleaned.length) {
        const prev = cleaned[cleaned.length - 1];
        if (cur.start - prev.end < 1.8) {
          const stripped =
            ME.merger && ME.merger.stripPrefixOverlap
              ? ME.merger.stripPrefixOverlap(lastRawText || prev.text, cur.text)
              : cur.text.toLowerCase() === prev.text.toLowerCase()
                ? ""
                : cur.text.toLowerCase().startsWith(prev.text.toLowerCase() + " ")
                  ? cur.text.slice(prev.text.length).trim()
                  : cur.text;
          if (!stripped) {
            prev.end = Math.max(prev.end, cur.end);
            lastRawText = origText;
            continue;
          }
          cur.text = stripped;
        }
      }
      lastRawText = origText;
      cleaned.push(cur);
    }
    for (let i = 0; i < cleaned.length - 1; i++) {
      if (cleaned[i].end > cleaned[i + 1].start) {
        cleaned[i].end = Math.max(cleaned[i].start + 0.18, cleaned[i + 1].start - 0.02);
      }
    }
    return cleaned;
  }

  function parseJson3Events(events) {
    if (!Array.isArray(events) || !events.length) return [];
    const rawCues = [];

    for (const ev of events) {
      if (!ev || !Array.isArray(ev.segs) || !ev.segs.length) continue;
      const evStartMs = Number(ev.tStartMs) || 0;
      const evDurMs = Number(ev.dDurationMs) || 2500;

      // Tách event ASR theo đúng nhịp ngắt hơi của người nói (khoảng nghỉ giữa 2 từ >= 380ms)
      // hoặc dấu câu / ngưỡng ~75 ký tự để phụ đề nhảy đều 1:1 theo miệng người nói, không dồn cục!
      let chunkWords = [];
      let chunkStartMs = evStartMs;
      let lastWordMs = evStartMs;
      let chunkChars = 0;

      const flushChunk = (endMs) => {
        const text = cleanYoutubeLine(chunkWords.join(""));
        chunkWords = [];
        chunkChars = 0;
        if (!text || YT_BANNER_NOISE_RE.test(text)) return;
        const startSec = Math.max(0, chunkStartMs / 1000);
        const endSec = Math.max(startSec + 0.32, endMs / 1000);
        rawCues.push({ start: startSec, end: endSec, text });
      };

      for (const seg of ev.segs) {
        const utf8 = String((seg && seg.utf8) || "");
        if (!utf8 || utf8 === "\n") continue;
        const segMs = evStartMs + (Number(seg.tOffsetMs) || 0);
        const wordPauseMs = chunkWords.length ? segMs - lastWordMs : 0;

        // Nếu đã có >= 28 ký tự mà người nói nghỉ hơi >= 420ms -> ngắt câu mới ngay tại nhịp nghỉ!
        if (chunkChars >= 28 && wordPauseMs >= 420) {
          flushChunk(segMs - 20);
          chunkStartMs = segMs;
        }

        if (!chunkWords.length) chunkStartMs = segMs;
        chunkWords.push(utf8);
        chunkChars += utf8.length;
        lastWordMs = segMs;

        const trimmed = utf8.trim();
        const endsClause = /[.?!,;:。！？]$/.test(trimmed);
        if ((chunkChars >= 48 && endsClause) || chunkChars >= 78) {
          flushChunk(segMs + 380);
          chunkStartMs = segMs + 30;
        }
      }

      if (chunkWords.length) {
        flushChunk(evStartMs + evDurMs);
      }
    }

    return finalizeSequentialCues(rawCues);
  }

  function ingestCapturedTimedText(payload) {
    if (!payload || typeof payload !== "object" || !payload.body) return false;
    const curVid =
      typeof URLSearchParams !== "undefined"
        ? new URLSearchParams(location.search || "").get("v") || ""
        : "";
    if (curVid && payload.videoId && payload.videoId !== curVid) return false;
    if (payload.lang && !isDesiredCaptionLang(payload.lang)) return false;

    const body = String(payload.body).trim();
    let parsed = [];
    if (body.startsWith("{")) {
      try {
        const json = JSON.parse(body);
        if (json && Array.isArray(json.events)) {
          parsed = parseJson3Events(json.events);
        }
      } catch (e) {}
    } else if (body.startsWith("<")) {
      parsed = parseTimedTextXml(body);
    }

    if (!parsed.length) return false;
    timedState.key = `captured:${payload.videoId || curVid}|${payload.lang || "en"}|${parsed.length}`;
    timedState.cues = parsed;
    timedState.lang = payload.lang || "en";
    timedState.status = "ready";
    ME.log("Đã bắt trực tiếp gói phụ đề gốc từ player YouTube:", parsed.length, "câu");
    return true;
  }

  function bindBridgeEvents() {
    if (bridgeListenerBound || !window.addEventListener) return;
    bridgeListenerBound = true;
    window.addEventListener("mini-ejoy-yt-timedtext", (e) => {
      if (e && e.detail) ingestCapturedTimedText(e.detail);
    });
  }

  function checkCachedBridgePayload() {
    if (!document.documentElement || !document.documentElement.getAttribute) return false;
    const raw = document.documentElement.getAttribute("data-mini-ejoy-yt-sub-cache");
    if (!raw || raw === lastBridgeCacheRaw) return timedState.status === "ready";
    lastBridgeCacheRaw = raw;
    try {
      return ingestCapturedTimedText(JSON.parse(raw));
    } catch (e) {
      return false;
    }
  }

  function maybeEnsureTimedTrack(player) {
    bindBridgeEvents();
    if (checkCachedBridgePayload() && timedState.status === "ready") return;
    if (timedState.status === "ready" && timedState.key.startsWith("captured:")) return;

    if (!player || !player.getAttribute || typeof fetch !== "function") return;
    const rawAttr = player.getAttribute("data-mini-ejoy-yt-tracks");
    if (!rawAttr) return;

    let info;
    try {
      info = JSON.parse(rawAttr);
    } catch (e) {
      return;
    }
    if (!info || !Array.isArray(info.tracks) || !info.tracks.length) return;

    const matching = info.tracks.filter((t) => isDesiredCaptionLang(t.languageCode));
    if (!matching.length) return;

    // Ưu tiên phụ đề chuẩn do người biên tập (kind !== 'asr') trước phụ đề tự động ASR
    const chosen = matching.find((t) => t.kind !== "asr") || matching[0];
    const stateKey = `${info.videoId || location.search}|${chosen.languageCode}|${chosen.kind}`;
    if (timedState.key === stateKey) return;

    timedState.key = stateKey;
    timedState.status = "loading";
    timedState.cues = [];
    timedState.lang = chosen.languageCode || "en";

    const sep = chosen.baseUrl.includes("?") ? "&" : "?";
    const json3Url = chosen.baseUrl.replace(/([?&])fmt=[^&]+/g, "") + sep + "fmt=json3";

    fetch(json3Url, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (timedState.key !== stateKey) return;
        const parsed = data && Array.isArray(data.events) ? parseJson3Events(data.events) : [];
        if (parsed.length) {
          timedState.cues = parsed;
          timedState.status = "ready";
          ME.log("YouTube TimedText sẵn sàng:", parsed.length, "cue (", chosen.languageCode, ")");
        } else {
          timedState.status = "error";
        }
      })
      .catch(() => {
        if (timedState.key === stateKey) timedState.status = "error";
      });
  }

  function findTimedCueAt(video) {
    if (timedState.status !== "ready" || !timedState.cues.length || !video) return "";
    const lookahead = ME.config && ME.config.dubbingEnabled ? 0.35 : TIMED_LOOKAHEAD_SEC;
    const vt = (Number(video.currentTime) || 0) + lookahead;
    // Tìm nhị phân nhanh trên mảng đã sắp tăng dần theo start
    let lo = 0;
    let hi = timedState.cues.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = timedState.cues[mid];
      if (vt < c.start) {
        hi = mid - 1;
      } else if (vt > c.end) {
        lo = mid + 1;
      } else {
        return c.text;
      }
    }
    return "";
  }

  // --- PHẦN B: ĐỌC DOM DỰ PHÒNG (LỌC RÁC BANNER + CHỐNG DỒN CHỮ DÀI + TĂNG TỐC) ---
  function readLineSegments(root) {
    const segs = [...root.querySelectorAll(SELECTORS.segment)];
    if (!segs.length) return (root.textContent || "").trim();
    return segs
      .map((s) => (s.textContent || "").trim())
      .filter(Boolean)
      .join(" ");
  }

  function cleanYoutubeLine(text) {
    return String(text || "")
      .replace(/^(?:>>+|-+)\s*/g, "")
      .replace(/\[\s*__+\s*\]/g, "…")
      .replace(/\[\s*(?:music|applause|laughter|âm nhạc|vỗ tay)\s*\]/gi, " ")
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isBannerNoiseWindow(win, text) {
    if (!win) return true;
    if (YT_BANNER_NOISE_RE.test(text)) return true;
    if (win.classList && win.classList.contains("ytp-caption-window-top") && text.length < 60) {
      if (/settings|cài đặt|auto-generated|tự động/i.test(text)) return true;
    }
    return false;
  }

  function readDomSnapshot() {
    if (isShortsOnly()) return { ignored: true };
    const player = findPlayer();
    const video = findVideo();
    if (!player && !video) return { ignored: true };
    if (isAdShowing(player) || isLivestream(player, video)) {
      return { ignored: true };
    }

    maybeEnsureTimedTrack(player);

    const scope = player || document;
    const container = scope.querySelector(SELECTORS.captionContainer);
    if (!container) {
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: false, hasDesiredWindow: false };
    }

    const windows = [...container.querySelectorAll(SELECTORS.captionWindow)].filter(
      (w) => w.style.display !== "none"
    );
    if (!windows.length) {
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: false, hasDesiredWindow: false };
    }

    const desiredWindows = windows.filter((w) => isDesiredCaptionLang(w.getAttribute("lang")));
    if (!desiredWindows.length) {
      const hasAnyText = windows.some((w) => (w.textContent || "").trim().length > 0);
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: hasAnyText, hasDesiredWindow: false };
    }

    // Chỉ lấy khung phụ đề mới nhất không phải thông báo cài đặt hệ thống (tránh nối dồn nhiều khung cũ + mới!)
    let activeWin = null;
    for (let i = desiredWindows.length - 1; i >= 0; i--) {
      const w = desiredWindows[i];
      const rawTxt = cleanYoutubeLine(w.textContent || "");
      if (!isBannerNoiseWindow(w, rawTxt)) {
        activeWin = w;
        break;
      }
    }
    if (!activeWin) {
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: false, hasDesiredWindow: true };
    }

    lastDetectedLang = String(activeWin.getAttribute("lang") || "").trim();
    const isRollup = activeWin.classList.contains(SELECTORS.rollupClass);

    const lines = [];
    const lineEls = [...activeWin.querySelectorAll(SELECTORS.visualLine)];
    if (lineEls.length) {
      // Chỉ lấy tối đa 2 dòng hiển thị mới nhất để không bao giờ tràn chữ dài
      for (const lineEl of lineEls.slice(-2)) {
        const t = cleanYoutubeLine(readLineSegments(lineEl));
        if (t && !YT_BANNER_NOISE_RE.test(t)) lines.push(t);
      }
    } else {
      const fallback = cleanYoutubeLine(readLineSegments(activeWin));
      if (fallback && !YT_BANNER_NOISE_RE.test(fallback)) lines.push(fallback);
    }

    return {
      ignored: false,
      lines,
      isRollup,
      win: activeWin,
      hasNonEn: false,
      hasDesiredWindow: true,
    };
  }

  function startsWithLine(full, prefix) {
    if (!full || !prefix) return false;
    const a = full.toLowerCase();
    const b = prefix.toLowerCase();
    return a === b || a.startsWith(b + " ");
  }

  function stripConsumedLines(lines, consumed) {
    if (!consumed.length || !lines.length) return lines;
    const out = [...lines];
    while (out.length) {
      const head = out[0];
      const headLower = head.toLowerCase();
      const exact = consumed.some((c) => c.toLowerCase() === headLower);
      if (exact) {
        out.shift();
        continue;
      }
      const prefixMatch = consumed.find(
        (c) => c.length >= 2 && headLower.startsWith(c.toLowerCase() + " ")
      );
      if (prefixMatch) {
        const rest = head.slice(prefixMatch.length).trim();
        if (rest) out[0] = rest;
        else out.shift();
      }
      break;
    }
    return out;
  }

  function buildSentence(rolledPrefix, usableLines, isRollup) {
    let prefix = rolledPrefix.slice(-1); // Giữ tối đa 1 dòng vừa cuộn để câu luôn gọn, không thành 1 tràng dài
    if (isRollup && prefix.length) {
      if (/[.?!。！？]["')\]]?$/.test(prefix[0])) {
        prefix = [];
      }
    }
    while (prefix.length && [...prefix, ...usableLines].join(" ").length > MAX_SENTENCE_CHARS) {
      prefix.shift();
    }
    const joined = [...prefix, ...usableLines].join(" ").replace(/\s+/g, " ").trim();
    if (joined.length <= MAX_SENTENCE_CHARS + 35) return joined;
    // Nếu 2 dòng không dấu câu vẫn quá dài -> ưu tiên dòng mới nhất đang nói
    return usableLines[usableLines.length - 1] || joined.slice(-MAX_SENTENCE_CHARS);
  }

  function stabilize(snapshot, video) {
    const now = performance.now();
    const debounceMs = Math.max(150, Number(ME.config.youtubeDebounceMs) || 250);
    const maxWaitMs = Math.max(700, Number(ME.config.youtubeMaxWaitMs) || 1100);

    if (video) {
      const vt = Number(video.currentTime) || 0;
      if (stab.lastVideoTime >= 0 && Math.abs(vt - stab.lastVideoTime) > 1.8) {
        resetStabilizer();
      }
      stab.lastVideoTime = vt;
    }

    if (!snapshot || snapshot.ignored || snapshot.hasNonEn) {
      resetStabilizer();
      return "";
    }

    const { lines, isRollup } = snapshot;

    if (!lines.length) {
      if (stab.rawKey !== "") {
        stab.rawKey = "";
        stab.lastChangeAt = now;
      }
      if (stab.stableText && now - stab.lastChangeAt >= CLEAR_DELAY_MS) {
        resetStabilizer();
      }
      return stab.stableText;
    }

    const rawKey = lines.join("\n");
    if (rawKey !== stab.rawKey) {
      const prev = stab.prevLines;
      const silenceGap = stab.lastNonEmptyAt ? now - stab.lastNonEmptyAt : 0;

      if (silenceGap >= SILENCE_RESET_MS) {
        stab.rolledPrefix = [];
        stab.consumedPrefix = [];
        stab.sentenceClosed = false;
        stab.utteranceStartAt = now;
      } else if (stab.sentenceClosed && prev.length) {
        stab.consumedPrefix = [...prev];
        stab.rolledPrefix = [];
        stab.sentenceClosed = false;
        stab.utteranceStartAt = now;
      } else if (prev.length >= 2 && startsWithLine(lines[0], prev[1])) {
        const unconsumedDropped = stripConsumedLines([prev[0]], stab.consumedPrefix);
        if (unconsumedDropped.length) {
          stab.rolledPrefix = [unconsumedDropped[0]];
        }
      } else if (
        prev.length &&
        !startsWithLine(lines[0], prev[0]) &&
        !startsWithLine(prev[0], lines[0])
      ) {
        stab.rolledPrefix = [];
        stab.consumedPrefix = [];
        stab.utteranceStartAt = now;
      }

      if (!stab.utteranceStartAt) stab.utteranceStartAt = now;
      stab.rawKey = rawKey;
      stab.prevLines = lines;
      stab.lastChangeAt = now;
    }

    stab.lastNonEmptyAt = now;

    const usableLines = stripConsumedLines(lines, stab.consumedPrefix);
    if (!usableLines.length) {
      return stab.stableText;
    }

    let activeLines = usableLines;
    if (
      isRollup &&
      usableLines.length >= 2 &&
      /[.?!。！？]["')\]]?$/.test(usableLines[0]) &&
      stab.stableText &&
      stab.stableText.toLowerCase().endsWith(usableLines[0].toLowerCase())
    ) {
      stab.consumedPrefix = [...stab.consumedPrefix, usableLines[0]];
      stab.rolledPrefix = [];
      activeLines = usableLines.slice(1);
    }

    const idleMs = now - stab.lastChangeAt;

    // 1) Đã ổn định >= debounceMs: dịch ngay câu đang có và ĐÓNG NGAY các dòng vừa phát
    //    để khi dòng tiếp theo cuộn lên sau 250–800ms tuyệt đối KHÔNG ghép lặp lại dòng cũ!
    if (idleMs >= debounceMs) {
      const candidate = buildSentence(stab.rolledPrefix, activeLines, isRollup);
      if (candidate && candidate !== stab.stableText) {
        stab.stableText = candidate;
        stab.lastEmitAt = now;
        stab.utteranceStartAt = now;
        if (isRollup) {
          stab.sentenceClosed = true;
          stab.rolledPrefix = [];
        }
      } else if (isRollup && idleMs >= UTTERANCE_BREAK_MS) {
        stab.sentenceClosed = true;
        stab.rolledPrefix = [];
      }
      return stab.stableText;
    }

    // 2) Người nói liên tục không nghỉ quá maxWaitMs (~1.1s): phát ngay dòng vừa hoàn tất!
    const waitBase = stab.lastEmitAt || stab.utteranceStartAt || now;
    if (isRollup && now - waitBase >= maxWaitMs) {
      const completedLines = [...stab.rolledPrefix, ...activeLines.slice(0, -1)];
      const completedText = buildSentence([], completedLines, true);
      const wordCount = completedText ? completedText.split(/\s+/).length : 0;
      const forceFlush = now - waitBase >= maxWaitMs + 500;

      if (
        completedText &&
        wordCount >= 3 &&
        (forceFlush || !DANGLING_END_RE.test(completedText))
      ) {
        stab.stableText = completedText;
        stab.lastEmitAt = now;
        stab.utteranceStartAt = now;
        stab.rolledPrefix = [];
        stab.consumedPrefix = lines.slice(0, -1);
      }
    }

    return stab.stableText;
  }

  ME.sites.youtube = {
    id: "youtube",
    showEnglish: false,
    keepViWhileLoading: true,
    handlesOwnMerge: true,
    captionHint:
      "Hãy bật phụ đề (CC) trong player YouTube để Mini Ejoy hiển thị bản dịch.",
    match: (host) => /(^|\.)youtube\.com$/i.test(host),

    findVideo,
    parseJson3Events,

    bindNavigation(onNavigate) {
      navNotify = onNavigate;
      if (navBound) return;
      navBound = true;

      document.addEventListener("yt-navigate-start", () => {
        resetStabilizer();
        resetTimedState();
      });
      document.addEventListener("yt-navigate-finish", () => {
        resetStabilizer();
        resetTimedState();
        if (typeof navNotify === "function") navNotify("yt-navigate-finish");
      });
    },

    onReset(reason) {
      resetStabilizer();
      if (reason === "url-change" || reason === "src-change" || reason === "yt-navigate-finish") {
        resetTimedState();
      }
    },

    onSeek() {
      resetStabilizer();
    },

    canHideNative() {
      const snap = readDomSnapshot();
      if (!snap || snap.ignored || snap.hasNonEn) return false;
      return true;
    },

    shouldSkipHint() {
      const snap = readDomSnapshot();
      return !!(snap && (snap.ignored || snap.hasNonEn));
    },

    getText(state) {
      if (state && !state.enabled) {
        resetStabilizer();
        return "";
      }
      const video = findVideo();
      const snap = readDomSnapshot();
      if (!snap || snap.ignored || snap.hasNonEn) {
        resetStabilizer();
        return "";
      }

      const player = findPlayer();
      const ccBtn = player && player.querySelector(".ytp-subtitles-button");
      const ccBtnOn = !!(ccBtn && ccBtn.getAttribute("aria-pressed") === "true");
      const ccBtnExplicitOff = !!(ccBtn && ccBtn.getAttribute("aria-pressed") === "false");
      if (ccBtnExplicitOff && !ME.config.dubbingEnabled && !ME.config.hideNativeCaptions) {
        timedActiveForVideo = false;
      } else if (snap.hasDesiredWindow || ccBtnOn) {
        timedActiveForVideo = true;
      }

      // Nếu đã tải sẵn TimedText JSON3 và người dùng đang bật CC (hoặc bật ẩn phụ đề gốc / Dubbing),
      // khoá cố định dùng TimedText xuyên suốt cả video để không bao giờ rơi lùi về DOM ở các nhịp nghỉ 200ms!
      if (
        timedState.status === "ready" &&
        timedState.cues.length &&
        (timedActiveForVideo ||
          snap.hasDesiredWindow ||
          ccBtnOn ||
          (ME.config && (ME.config.hideNativeCaptions || ME.config.dubbingEnabled)))
      ) {
        if (stab.stableText || stab.rawKey) resetStabilizer();
        lastDetectedLang = timedState.lang || lastDetectedLang;
        return findTimedCueAt(video);
      }

      return stabilize(snap, video);
    },

    getCues() {
      return timedState.status === "ready" ? timedState.cues : [];
    },

    getTranscriptKey() {
      return timedState.status === "ready" ? timedState.key : "";
    },

    anchor() {
      const player = findPlayer();
      const video = findVideo();
      const frame = player || video;
      if (!frame) return null;

      const fr = frame.getBoundingClientRect();
      if (!fr.width || !fr.height) return null;
      if (fr.bottom <= 48 || fr.top >= window.innerHeight - 48) return null;

      const compact = fr.width < 520 || !!frame.closest(SELECTORS.miniplayerHost);
      const maxWidth = Math.max(180, Math.round(fr.width * (compact ? 0.94 : 0.9)));
      const x = fr.left + fr.width / 2;

      const nativeHidden = document.documentElement.classList.contains(
        "mini-ejoy-hide-native"
      );
      const snap = readDomSnapshot();
      const win = snap && !snap.ignored ? snap.win : null;

      // Chỉ neo phía trên .caption-window khi .caption-window nằm ở NỬA DƯỚI của video
      // (nếu YouTube hoặc người dùng đẩy CC gốc lên nửa trên video thì giữ Mini Ejoy ở vùng dưới video, không bay vọt lên nóc!)
      if (!nativeHidden && win) {
        const wr = win.getBoundingClientRect();
        const minValidOffset = Math.max(60, fr.height * 0.42);
        if (
          wr.width > 0 &&
          wr.height > 0 &&
          wr.top - fr.top >= minValidOffset &&
          wr.bottom <= fr.bottom + 12
        ) {
          return { x, y: wr.top - (compact ? 4 : 8), maxWidth, compact };
        }
      }

      let bottomOffset;
      if (compact) {
        bottomOffset = 28;
      } else if (player && !player.classList.contains(SELECTORS.autohideClass)) {
        bottomOffset = ME.config.youtubeControlsOffset || 96;
      } else {
        bottomOffset = ME.config.youtubeBottomOffset || 64;
      }

      return { x, y: fr.bottom - bottomOffset, maxWidth, compact };
    },

    getDetectedLang() {
      return lastDetectedLang || timedState.lang || "";
    },
  };
})();
