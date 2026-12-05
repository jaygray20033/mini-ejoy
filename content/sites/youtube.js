// Adapter YouTube.
// YouTube KHÔNG dùng video.textTracks/<track> mà tự vẽ phụ đề bằng DOM:
//   #ytp-caption-window-container -> .caption-window[lang="en"] -> .captions-text
//   -> .caption-visual-line -> .ytp-caption-segment
// Phụ đề tự động (ASR) cuộn từng cụm từ liên tục và thiếu dấu câu -> cần chờ chữ ổn định
// (debounce ~350 ms) và ghép dòng vừa cuộn thành câu hoàn chỉnh trước khi dịch.
// Mọi selector của YouTube tập trung tại SELECTORS bên dưới để dễ bảo trì khi YouTube đổi giao diện.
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

  const CLEAR_DELAY_MS = 240;
  const UTTERANCE_BREAK_MS = 1100;
  const SILENCE_RESET_MS = 1800;
  const MAX_SENTENCE_CHARS = 180;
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

  let navBound = false;
  let navNotify = null;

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

  function hasActiveMiniplayer() {
    const mini = document.querySelector(SELECTORS.miniplayerActive);
    if (!mini) return false;
    return (mini.clientWidth || 0) > 0 && (mini.clientHeight || 0) > 0;
  }

  // Shorts để sau; chỉ tiếp tục nếu đang mở mini-player của video thường.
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
    if (player) return player.querySelector(SELECTORS.video) || null;
    if (isWatchOrEmbedPath() && document.querySelector(SELECTORS.captionContainer)) {
      return ME.util.findVideo();
    }
    return null;
  }

  function isAdShowing(player) {
    if (!player) return false;
    return SELECTORS.adClasses.some((cls) => player.classList.contains(cls));
  }

  // Livestream: tạm bỏ qua (cần phụ đề đang hiện liên tục, dễ chạm giới hạn dịch).
  function isLivestream(player, video) {
    if (player) {
      if (player.classList.contains(SELECTORS.liveClass)) return true;
      if (player.querySelector(SELECTORS.liveTimeDisplay)) return true;
      const badge = player.querySelector(SELECTORS.liveBadge);
      if (badge && !badge.hasAttribute("disabled")) {
        const st = window.getComputedStyle(badge);
        if (
          st &&
          st.display !== "none" &&
          st.visibility !== "hidden" &&
          (badge.offsetWidth || 0) > 0
        ) {
          return true;
        }
      }
    }
    if (video && video.duration === Infinity) return true;
    return false;
  }

  let lastDetectedLang = "";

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
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  function readDomSnapshot() {
    if (isShortsOnly()) return { ignored: true };
    const player = findPlayer();
    const video = findVideo();
    if (!player && !video) return { ignored: true };
    if (isAdShowing(player) || isLivestream(player, video)) {
      return { ignored: true };
    }

    const scope = player || document;
    const container = scope.querySelector(SELECTORS.captionContainer);
    if (!container) {
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: false };
    }

    const windows = [...container.querySelectorAll(SELECTORS.captionWindow)].filter(
      (w) => w.style.display !== "none"
    );
    if (!windows.length) {
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: false };
    }

    const enWindows = windows.filter((w) => isDesiredCaptionLang(w.getAttribute("lang")));
    if (!enWindows.length) {
      const hasAnyText = windows.some((w) => (w.textContent || "").trim().length > 0);
      return { ignored: false, lines: [], isRollup: false, win: null, hasNonEn: hasAnyText };
    }
    lastDetectedLang = String(enWindows[0].getAttribute("lang") || "").trim();

    const lines = [];
    let isRollup = false;
    for (const win of enWindows) {
      if (win.classList.contains(SELECTORS.rollupClass)) isRollup = true;
      const lineEls = [...win.querySelectorAll(SELECTORS.visualLine)];
      if (lineEls.length) {
        for (const lineEl of lineEls) {
          const t = cleanYoutubeLine(readLineSegments(lineEl));
          if (t) lines.push(t);
        }
      } else {
        const fallback = cleanYoutubeLine(readLineSegments(win));
        if (fallback) lines.push(fallback);
      }
    }

    return {
      ignored: false,
      lines,
      isRollup,
      win: enWindows[enWindows.length - 1],
      hasNonEn: false,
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
        (c) => c.length >= 4 && headLower.startsWith(c.toLowerCase() + " ")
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
    let prefix = [...rolledPrefix];
    if (isRollup && prefix.length) {
      for (let i = prefix.length - 1; i >= 0; i--) {
        if (/[.?!]["')\]]?$/.test(prefix[i])) {
          prefix = prefix.slice(i + 1);
          break;
        }
      }
    }
    while (prefix.length && [...prefix, ...usableLines].join(" ").length > MAX_SENTENCE_CHARS) {
      prefix.shift();
    }
    return [...prefix, ...usableLines].join(" ").replace(/\s+/g, " ").trim();
  }

  function stabilize(snapshot, video) {
    const now = performance.now();
    const debounceMs = Math.max(150, Number(ME.config.youtubeDebounceMs) || 350);
    const maxWaitMs = Math.max(800, Number(ME.config.youtubeMaxWaitMs) || 2200);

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

    // Không còn phụ đề trên màn hình: giữ ngắn ~240 ms tránh nháy giữa 2 cue sát nhau rồi mới xoá.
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
        // Câu trước đã nghỉ đủ lâu -> đánh dấu các dòng cũ đang còn trên khung để không dịch lặp.
        stab.consumedPrefix = [...prev];
        stab.rolledPrefix = [];
        stab.sentenceClosed = false;
        stab.utteranceStartAt = now;
      } else if (prev.length >= 2 && startsWithLine(lines[0], prev[1])) {
        // Phụ đề tự động vừa cuộn dòng đầu (prev[0]) lên khỏi khung -> giữ phần chưa dịch để ghép trọn câu.
        const unconsumedDropped = stripConsumedLines([prev[0]], stab.consumedPrefix);
        if (unconsumedDropped.length) {
          stab.rolledPrefix.push(unconsumedDropped[0]);
          while (stab.rolledPrefix.join(" ").length > MAX_SENTENCE_CHARS) {
            stab.rolledPrefix.shift();
          }
        }
      } else if (
        prev.length &&
        !startsWithLine(lines[0], prev[0]) &&
        !startsWithLine(prev[0], lines[0])
      ) {
        // Đổi hẳn sang cue mới (phụ đề thường hoặc nhảy đoạn) -> xoá bộ đệm cuộn.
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

    // Nếu dòng đầu của phần đang xét kết thúc bằng dấu chấm câu (.?!) và đã được dịch ở câu trước,
    // tách sang câu mới ngay ở dòng kế tiếp để không ghép 2 câu rời nhau.
    let activeLines = usableLines;
    if (
      isRollup &&
      usableLines.length >= 2 &&
      /[.?!]["')\]]?$/.test(usableLines[0]) &&
      stab.stableText &&
      stab.stableText.toLowerCase().endsWith(usableLines[0].toLowerCase())
    ) {
      stab.consumedPrefix = [...stab.consumedPrefix, usableLines[0]];
      stab.rolledPrefix = [];
      activeLines = usableLines.slice(1);
    }

    const idleMs = now - stab.lastChangeAt;

    // 1) Đã ổn định >= debounceMs (300–400 ms): dịch trọn câu đang có.
    if (idleMs >= debounceMs) {
      const candidate = buildSentence(stab.rolledPrefix, activeLines, isRollup);
      if (candidate && candidate !== stab.stableText) {
        stab.stableText = candidate;
        stab.lastEmitAt = now;
        stab.utteranceStartAt = now;
      }
      if (isRollup && idleMs >= UTTERANCE_BREAK_MS) {
        stab.sentenceClosed = true;
        stab.rolledPrefix = [];
      }
      return stab.stableText;
    }

    // 2) Người nói liên tục không nghỉ quá maxWaitMs trong chế độ cuộn:
    //    chỉ phát các dòng ĐÃ HOÀN TẤT (bỏ dòng cuối đang gõ dở) để không dịch chữ cụt.
    const waitBase = stab.lastEmitAt || stab.utteranceStartAt || now;
    if (isRollup && now - waitBase >= maxWaitMs) {
      const completedLines = [...stab.rolledPrefix, ...activeLines.slice(0, -1)];
      const completedText = buildSentence([], completedLines, true);
      const wordCount = completedText ? completedText.split(/\s+/).length : 0;
      const forceFlush = now - waitBase >= maxWaitMs + 900;

      if (
        completedText &&
        wordCount >= 4 &&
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
    showEnglish: false, // YouTube đã có phụ đề Anh gốc; bật "Ẩn phụ đề gốc" thì overlay tự vẽ cả EN + VI
    keepViWhileLoading: true, // Giữ câu dịch cũ trong lúc chờ câu mới để phụ đề tự động không chớp "…"
    handlesOwnMerge: true, // YouTube đã tự ghép các dòng cuộn thành câu hoàn chỉnh
    captionHint:
      "Hãy bật phụ đề tiếng Anh (CC) trong player YouTube để Mini Ejoy hiển thị bản dịch.",
    match: (host) => /(^|\.)youtube\.com$/i.test(host),

    findVideo,

    bindNavigation(onNavigate) {
      navNotify = onNavigate;
      if (navBound) return;
      navBound = true;

      document.addEventListener("yt-navigate-start", () => {
        resetStabilizer();
      });
      document.addEventListener("yt-navigate-finish", () => {
        resetStabilizer();
        if (typeof navNotify === "function") navNotify("yt-navigate-finish");
      });
    },

    onReset() {
      resetStabilizer();
    },

    onSeek() {
      resetStabilizer();
    },

    // Không ẩn phụ đề gốc khi đang quảng cáo, livestream, Shorts, hoặc người dùng chọn CC ngôn ngữ khác tiếng Anh.
    canHideNative() {
      const snap = readDomSnapshot();
      if (!snap || snap.ignored || snap.hasNonEn) return false;
      return true;
    },

    // Không hiện toast nhắc bật CC khi đang chiếu quảng cáo, livestream, Shorts, hoặc đang bật CC ngôn ngữ khác.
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
      return stabilize(snap, video);
    },

    getCues() {
      return [];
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

      if (!nativeHidden && win) {
        const wr = win.getBoundingClientRect();
        if (wr.width > 0 && wr.height > 0 && wr.top - fr.top >= 60) {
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
      return lastDetectedLang;
    },
  };
})();
