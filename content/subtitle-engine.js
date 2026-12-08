// Động cơ chính: theo dõi câu phụ đề hiện tại -> gộp câu hoàn chỉnh -> dịch -> báo overlay vẽ,
// đồng thời quản lý các điều khiển học tập (Phase 5):
// - Nhảy câu trước / câu sau (theo danh sách cue VTT hoặc lịch sử câu trực tiếp)
// - Lặp lại câu hiện tại (Loop N lần hoặc vô hạn)
// - Auto-pause cuối câu (chế độ Shadowing: dừng sau mỗi câu để nhắc lại)
// - Đổi tốc độ phát (0.75x .. 2x)
// - Bookmark câu hiện tại vào IndexedDB
// - Cung cấp dữ liệu cho bảng Transcript song ngữ bên cạnh
(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.engine) return;
  const C = ME.config;

  const SPEED_STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2];

  const state = {
    enabled: true,
    currentText: "",
    readingText: "",
    detectedLang: "",
    sentenceText: "",
    viText: "",
    video: null,
    playbackRate: 1,
    loop: {
      active: false,
      infinite: false,
      total: 0,
      remaining: 0,
      start: 0,
      end: 0,
      dynamicEnd: false,
      text: "",
    },
    shadowPaused: false,
    bookmarkedCurrent: false,
    networkDegraded: false,
  };

  const life = {
    captionEverSeen: false,
    playStartedAt: 0,
    hintShown: false,
    transcript: null,
    transcriptKey: "",
    mergedTranscript: null,
    transcriptUrlTried: "",
    seenCues: [], // [{ index, start, end, text, viText }] cho trang không có VTT (Udemy/YouTube)
  };

  const liveMerger = ME.merger ? ME.merger.createLiveMerger() : null;
  const stateListeners = new Set();
  const bookmarkedIds = new Set();

  let adapter = null;
  let lastUrl = location.href;
  let lastVideoKey = "";
  let requestToken = 0;
  let videoHandlers = null;
  let lastPrefetchAt = -Infinity;
  let lastTranscriptTryAt = -Infinity;
  let running = false;
  let settingsBound = false;
  let glossaryBound = false;
  let translatedSentence = "";
  let internalSeek = false;
  let shadowPausedKey = "";
  let lastActiveSentenceForShadow = "";
  let pendingJumpSec = parseHashJumpSec();
  let lastRawCue = null;
  let lastNormalizedCue = "";
  let emptyCueSince = 0;
  let lastPosTickAt = -Infinity;
  let networkDegraded = false;
  let lastOfflineToastAt = -Infinity;
  let onlineListenerBound = false;
  let activeDetectorId = "";
  let lastDetectorTrace = [];
  let lastLatencyMs = null;

  function getEffectiveSourceLang(sampleText = "") {
    const ruleLang =
      ME.detectors &&
      ME.detectors.savedRule &&
      ME.detectors.savedRule.getSourceLangOverride
        ? ME.detectors.savedRule.getSourceLangOverride()
        : "";
    const configured = ruleLang || C.sourceLang || "en";
    if (configured !== "auto") {
      return window.MiniEjoyLangs && window.MiniEjoyLangs.toTranslateLangCode
        ? window.MiniEjoyLangs.toTranslateLangCode(configured, false)
        : configured;
    }
    if (state.detectedLang && state.detectedLang !== "auto") {
      return window.MiniEjoyLangs && window.MiniEjoyLangs.toTranslateLangCode
        ? window.MiniEjoyLangs.toTranslateLangCode(state.detectedLang, false)
        : state.detectedLang;
    }
    const text = sampleText || state.currentText || "";
    if (text && window.MiniEjoyLangs && window.MiniEjoyLangs.detectLanguageSync) {
      const guessed = window.MiniEjoyLangs.detectLanguageSync(text, "auto");
      if (guessed && guessed !== "auto") {
        return window.MiniEjoyLangs.toTranslateLangCode(guessed, false);
      }
    }
    return "auto";
  }

  // Bộ điều phối Universal Detector (Phase 10A): thử lần lượt 6 bộ dò theo thứ tự ưu tiên,
  // dừng ngay ở bộ dò đầu tiên đọc được chữ và ghi log rõ đang dùng cách nào.
  function createUniversalAdapter() {
    let lastHit = null;
    let presetEverMatched = false;
    const D = ME.detectors || {};

    const matchedPreset = D.presets && D.presets.matchPreset ? D.presets.matchPreset() : null;
    const presetLegacy =
      matchedPreset && matchedPreset.legacySiteKey && ME.sites
        ? ME.sites[matchedPreset.legacySiteKey]
        : null;

    function getChain() {
      // Trên YouTube & Udemy: khoá cứng dùng Preset chuyên biệt ngay từ giây 0 (tránh textTracks tự gán track.mode='hidden'
      // làm xung đột DOM phụ đề gốc của Udemy hoặc nhảy qua lại giữa 2 detector).
      // Trên Coursera & các preset khác: khoá vào Preset ngay khi đã đọc được câu đầu tiên (vẫn giữ vttTrack dự phòng nếu CORS chặn track).
      const strictPresetOnly =
        !!(matchedPreset && (matchedPreset.id === "youtube" || matchedPreset.id === "udemy"));
      const lockToPreset = strictPresetOnly || !!(matchedPreset && presetEverMatched);
      const base = [
        D.savedRule,
        D.presets,
        lockToPreset ? null : D.textTracks,
        lockToPreset ? null : D.vttTrack,
        matchedPreset ? null : D.domHeuristic,
        D.subtitleFile,
      ].filter(Boolean);
      if (D.subtitleFile && D.subtitleFile.hasLoadedFile && D.subtitleFile.hasLoadedFile()) {
        return [D.subtitleFile, ...base.filter((d) => d !== D.subtitleFile)];
      }
      return base;
    }

    const uAdapter = {
      id: "universal",
      showOriginal: !!(presetLegacy && presetLegacy.showEnglish),
      showEnglish: !!(presetLegacy && presetLegacy.showEnglish),
      handlesOwnMerge: !!(presetLegacy && presetLegacy.handlesOwnMerge),
      keepViWhileLoading: !!(presetLegacy && presetLegacy.keepViWhileLoading),
      captionHint:
        (matchedPreset && matchedPreset.captionHint) ||
        "Chưa thấy phụ đề — hãy bật CC trên video, bấm 🎯 Chọn phụ đề bằng chuột, hoặc nạp file .srt/.vtt.",

      findVideo() {
        if (presetLegacy && presetLegacy.findVideo) return presetLegacy.findVideo();
        return ME.util.findVideo();
      },

      prepare() {
        if (presetLegacy && presetLegacy.prepare) presetLegacy.prepare();
      },

      canHideNative() {
        if (presetLegacy && presetLegacy.canHideNative) return presetLegacy.canHideNative();
        return true;
      },

      shouldSkipHint() {
        if (presetLegacy && presetLegacy.shouldSkipHint) return presetLegacy.shouldSkipHint();
        return false;
      },

      onSeek() {
        if (presetLegacy && presetLegacy.onSeek) presetLegacy.onSeek();
      },

      onReset(reason) {
        lastHit = null;
        presetEverMatched = false;
        if (presetLegacy && presetLegacy.onReset) presetLegacy.onReset(reason);
        if (D.vttTrack && D.vttTrack.reset && reason === "url-change") D.vttTrack.reset();
        if (D.domHeuristic && D.domHeuristic.reset && reason === "url-change") {
          D.domHeuristic.reset();
        }
      },

      onToggle(enabled) {
        if (presetLegacy && presetLegacy.onToggle) presetLegacy.onToggle(enabled);
      },

      bindNavigation(cb) {
        if (presetLegacy && presetLegacy.bindNavigation) presetLegacy.bindNavigation(cb);
      },

      getText(st) {
        if (st && !st.enabled) return "";
        const trace = [];
        const ctx = {
          state: st,
          enabled: !!(st && st.enabled),
          video: state.video || uAdapter.findVideo(),
          now: performance.now(),
          hideNative: nativeShouldHide(),
          sourceLang: getEffectiveSourceLang(),
          targetLang: C.targetLang || "vi",
          onBrokenRule(rule) {
            ME.overlay.toast(
              `⚠️ Không thấy phụ đề theo quy tắc đã lưu (${rule.selector}) — hãy bấm 🎯 Chọn phụ đề để chọn lại.`,
              6000
            );
          },
        };

        let found = null;
        for (const det of getChain()) {
          let res = null;
          try {
            res = det.probe(ctx);
          } catch (e) {
            ME.warn("detector lỗi:", det.id, e);
          }
          if (res && res.text) {
            trace.push({ id: res.detectorId || det.id, matched: true });
            found = res;
            break;
          } else {
            trace.push({ id: det.id, matched: false });
          }
        }

        lastDetectorTrace = trace;

        if (!found) {
          lastHit = null;
          return "";
        }

        lastHit = found;
        if (detRefIsPreset(found)) presetEverMatched = true;
        uAdapter.showOriginal = !!found.showOriginal;
        uAdapter.showEnglish = !!found.showOriginal;

        if (found.detectorId !== activeDetectorId) {
          activeDetectorId = found.detectorId;
          const frameInfo = window.top === window ? "top" : "iframe";
          ME.log(`detector đang dùng: ${activeDetectorId} (${frameInfo} @ ${location.hostname})`);
        }

        if (found.lang) {
          state.detectedLang = found.lang;
        } else if (window.MiniEjoyLangs && window.MiniEjoyLangs.detectLanguageSync) {
          state.detectedLang = window.MiniEjoyLangs.detectLanguageSync(found.text, "");
        }

        return found.text;
      },

      getCues() {
        if (lastHit && typeof lastHit.getCues === "function") {
          const c = lastHit.getCues();
          if (c && c.length) return c;
        }
        if (presetLegacy && presetLegacy.getCues) return presetLegacy.getCues();
        return [];
      },

      getTranscriptKey() {
        if (lastHit && typeof lastHit.getTranscriptKey === "function") {
          return lastHit.getTranscriptKey();
        }
        if (presetLegacy && presetLegacy.getTranscriptKey) return presetLegacy.getTranscriptKey();
        return "";
      },

      getVttUrl() {
        if (lastHit && typeof lastHit.getVttUrl === "function") return lastHit.getVttUrl();
        if (presetLegacy && presetLegacy.getVttUrl) return presetLegacy.getVttUrl();
        return "";
      },

      anchor() {
        if (lastHit && typeof lastHit.anchor === "function") {
          const a = lastHit.anchor();
          if (a) return a;
        }
        if (presetLegacy && presetLegacy.anchor) return presetLegacy.anchor();
        const v = state.video || uAdapter.findVideo();
        if (!v) return null;
        const r = v.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.bottom - 68 };
      },
    };

    function detRefIsPreset(found) {
      return !!(found && String(found.detectorId || "").startsWith("preset:"));
    }

    return uAdapter;
  }

  function parseHashJumpSec() {
    const m = String(location.hash || "").match(/mini-ejoy-t=(\d+)/i);
    return m ? Math.max(0, Number(m[1]) || 0) : 0;
  }

  function maybeApplyPendingJump(video) {
    if (!pendingJumpSec || !video) return;
    if ((Number(video.readyState) || 0) < 1 && !video.duration) return;
    const sec = pendingJumpSec;
    pendingJumpSec = 0;
    seekTo(sec, true);
    const mm = Math.floor(sec / 60);
    const ss = String(sec % 60).padStart(2, "0");
    ME.overlay.toast(`▶ Đã nhảy tới ${mm}:${ss} từ Sổ từ vựng`, 2800);
    try {
      const cleanHash = String(location.hash || "")
        .replace(/[&#]?mini-ejoy-t=\d+/gi, "")
        .replace(/^#&/, "#");
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search + (cleanHash === "#" ? "" : cleanHash)
      );
    } catch (e) {}
  }

  function notifyListeners() {
    for (const fn of stateListeners) {
      try {
        fn(state);
      } catch (e) {
        /* bỏ qua */
      }
    }
  }

  function makeBookmarkId(sentenceEn, url = location.href) {
    const clean = String(sentenceEn || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (!clean) return "";
    try {
      const u = new URL(url);
      u.searchParams.delete("t");
      u.hash = "";
      return `${u.hostname}${u.pathname}${u.search}`.toLowerCase() + "|" + clean;
    } catch (e) {
      return String(url).toLowerCase() + "|" + clean;
    }
  }

  function refreshBookmarkFlag() {
    const activeSent = state.sentenceText || state.currentText;
    const id = activeSent ? makeBookmarkId(activeSent) : "";
    state.bookmarkedCurrent = !!(id && bookmarkedIds.has(id));
  }

  async function loadBookmarkIds() {
    try {
      const res = await chrome.runtime.sendMessage({ type: "vocab-keys" });
      if (res && res.ok && Array.isArray(res.bookmarkIds)) {
        bookmarkedIds.clear();
        res.bookmarkIds.forEach((id) => bookmarkedIds.add(String(id)));
        refreshBookmarkFlag();
        ME.overlay.render(state);
        notifyListeners();
      }
    } catch (e) {
      /* bỏ qua */
    }
  }

  function nativeShouldHide() {
    if (!state.enabled) return false;
    const showOrigOn = C.showOriginal != null ? !!C.showOriginal : !!C.showEnglish;
    // Khi đang mất mạng / API lỗi mà người dùng tắt dòng gốc, giữ lại phụ đề gốc để không mất hết chữ.
    if (networkDegraded && !showOrigOn) return false;
    if (adapter && adapter.canHideNative && !adapter.canHideNative()) return false;
    return !!(C.hideNativeCaptions || !showOrigOn || C.wordLookup);
  }

  function applyNativeVisibility() {
    const root = document.documentElement;
    if (!root) return;
    const hide = nativeShouldHide();
    if (root.classList.contains("mini-ejoy-hide-native") !== hide) {
      root.classList.toggle("mini-ejoy-hide-native", hide);
    }
  }

  function clearLoop() {
    state.loop = {
      active: false,
      infinite: false,
      total: 0,
      remaining: 0,
      start: 0,
      end: 0,
      dynamicEnd: false,
      text: "",
    };
  }

  function reset(reason) {
    requestToken++;
    ME.translator.cancelPending();
    if (adapter && adapter.onReset) adapter.onReset(reason);
    if (liveMerger) liveMerger.reset();
    // Khi đổi bài / gỡ video: đóng popup còn mở và xoá trạng thái hover-pause cũ để chống rò rỉ.
    if (reason && reason !== "loadedmetadata") {
      if (ME.wordPopup && ME.wordPopup.hide) ME.wordPopup.hide();
      if (ME.aiModal && ME.aiModal.close) ME.aiModal.close();
      if (ME.playerControls && ME.playerControls.resetHoverState) {
        ME.playerControls.resetHoverState();
      }
    }
    clearLoop();
    lastRawCue = null;
    lastNormalizedCue = "";
    emptyCueSince = 0;
    state.currentText = "";
    state.readingText = "";
    state.detectedLang = "";
    state.sentenceText = "";
    state.viText = "";
    state.shadowPaused = false;
    state.bookmarkedCurrent = false;
    translatedSentence = "";
    shadowPausedKey = "";
    lastActiveSentenceForShadow = "";
    life.captionEverSeen = false;
    life.playStartedAt = 0;
    life.hintShown = false;
    life.transcript = null;
    life.transcriptKey = "";
    life.mergedTranscript = null;
    life.transcriptUrlTried = "";
    life.seenCues = [];
    lastPrefetchAt = -Infinity;
    lastTranscriptTryAt = -Infinity;
    applyNativeVisibility();
    maybeApplyPendingJump(state.video);
    ME.overlay.render(state);
    notifyListeners();
    ME.log("reset:", reason);
  }

  function unbindVideo() {
    if (!videoHandlers) return;
    const { video, onMeta, onEmptied, onSeeking, onRate, onPlay } = videoHandlers;
    video.removeEventListener("loadedmetadata", onMeta);
    video.removeEventListener("emptied", onEmptied);
    video.removeEventListener("seeking", onSeeking);
    video.removeEventListener("ratechange", onRate);
    video.removeEventListener("play", onPlay);
    videoHandlers = null;
  }

  function bindVideo(video) {
    if (state.video === video) return;
    unbindVideo();
    state.video = video || null;
    if (!video) return;

    state.playbackRate = Number(video.playbackRate) || 1;

    const onMeta = () => reset("loadedmetadata");
    const onEmptied = () => reset("emptied");
    const onSeeking = () => {
      if (internalSeek) {
        internalSeek = false;
        return;
      }
      if (adapter && adapter.onSeek) adapter.onSeek();
      if (liveMerger) liveMerger.reset();
      emptyCueSince = 0;
      state.shadowPaused = false;
    };
    const onRate = () => {
      state.playbackRate = Number(video.playbackRate) || 1;
      ME.overlay.render(state);
      notifyListeners();
    };
    const onPlay = () => {
      if (state.shadowPaused) {
        state.shadowPaused = false;
        ME.overlay.render(state);
        notifyListeners();
      }
    };

    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("emptied", onEmptied);
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("ratechange", onRate);
    video.addEventListener("play", onPlay);
    videoHandlers = { video, onMeta, onEmptied, onSeeking, onRate, onPlay };
    ME.log("gắn video:", video.currentSrc || video.src || "(chưa có src)");
  }

  // Danh sách câu theo thời gian: ưu tiên câu đã gộp từ VTT, sau đó VTT thô, cuối cùng là seenCues trực tiếp.
  function getTimeline() {
    if (C.mergeSubtitles !== false && life.mergedTranscript && life.mergedTranscript.length) {
      return life.mergedTranscript;
    }
    if (life.transcript && life.transcript.length) {
      return life.transcript.map((c, idx) => ({
        index: idx,
        start: Number(c.start) || 0,
        end: Number(c.end) || 0,
        text: ME.util.normalizeCue(c.text),
      }));
    }
    return life.seenCues;
  }

  function hasFullTranscript() {
    return !!(
      (life.mergedTranscript && life.mergedTranscript.length) ||
      (life.transcript && life.transcript.length)
    );
  }

  function recordSeenSentence(sentenceText, viText) {
    if (!sentenceText || hasFullTranscript() || !state.video) return;
    const vt = Number(state.video.currentTime) || 0;
    const list = life.seenCues;
    const last = list[list.length - 1];

    if (last && last.text === sentenceText) {
      last.end = Math.max(last.end, vt + 0.2);
      if (viText && viText !== "…") last.viText = viText;
      return;
    }
    // Nếu câu mới là phần mở rộng trực tiếp của câu vừa ghi (bộ đệm trượt Udemy), cập nhật tại chỗ
    if (last && sentenceText.startsWith(last.text) && vt - last.end <= 2.5) {
      last.text = sentenceText;
      last.end = Math.max(last.end, vt + 0.2);
      if (viText && viText !== "…") last.viText = viText;
      return;
    }
    // Kiểm tra đã từng ghi câu này quanh thời điểm hiện tại chưa (khi tua lại)
    const existing = list.find(
      (item) => item.text === sentenceText && Math.abs(item.start - vt) <= 6
    );
    if (existing) {
      existing.end = Math.max(existing.end, vt + 0.2);
      if (viText && viText !== "…") existing.viText = viText;
      return;
    }

    list.push({
      index: list.length,
      start: Math.max(0, vt - 0.2),
      end: vt + 1.5,
      text: sentenceText,
      viText: viText && viText !== "…" ? viText : "",
    });
    if (list.length > 500) list.shift();
    list.sort((a, b) => a.start - b.start);
    list.forEach((it, i) => (it.index = i));
  }

  function seekTo(seconds, autoPlay = true) {
    const video = state.video;
    if (!video) return;
    const target = Math.max(0, Number(seconds) || 0);
    internalSeek = true;
    state.shadowPaused = false;
    try {
      video.currentTime = target;
      if (autoPlay && video.paused && !video.ended) {
        const p = video.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch (e) {
      internalSeek = false;
    }
  }

  // --- Điều khiển học tập (Phase 5) ---
  function prevCue() {
    const video = state.video;
    if (!video) return false;
    clearLoop();
    shadowPausedKey = "";

    const vt = Number(video.currentTime) || 0;
    const timeline = getTimeline();

    if (timeline && timeline.length) {
      let curIdx = -1;
      for (let i = timeline.length - 1; i >= 0; i--) {
        if (timeline[i].start <= vt + 0.25) {
          curIdx = i;
          break;
        }
      }
      if (curIdx >= 0) {
        const cur = timeline[curIdx];
        // Nếu đã phát quá 2.2 giây trong câu dài -> nhảy về đầu câu hiện tại; ngược lại nhảy về câu trước.
        const targetItem =
          vt - cur.start > 2.2 || curIdx === 0 ? cur : timeline[curIdx - 1];
        seekTo(targetItem.start);
        ME.overlay.render(state);
        notifyListeners();
        return true;
      }
    }

    seekTo(Math.max(0, vt - 5));
    ME.overlay.render(state);
    notifyListeners();
    return true;
  }

  function nextCue() {
    const video = state.video;
    if (!video) return false;
    clearLoop();
    shadowPausedKey = "";

    const vt = Number(video.currentTime) || 0;
    const timeline = getTimeline();

    if (timeline && timeline.length) {
      const nextItem = timeline.find((item) => item.start > vt + 0.25);
      if (nextItem) {
        seekTo(nextItem.start + 0.02);
        ME.overlay.render(state);
        notifyListeners();
        return true;
      }
    }

    const maxDur = Number.isFinite(video.duration) ? video.duration : vt + 5;
    seekTo(Math.min(maxDur, vt + 5));
    ME.overlay.render(state);
    notifyListeners();
    return true;
  }

  function cycleLoop() {
    const video = state.video;
    if (!video) return state.loop;

    // Đang tắt -> bật lặp N lần; đang lặp N lần -> chuyển sang lặp vô hạn (∞); đang ∞ -> tắt.
    if (state.loop.active && !state.loop.infinite) {
      state.loop.infinite = true;
      ME.overlay.toast("🔁 Lặp câu hiện tại: Vô hạn (nhấn lại để tắt)", 2500);
      ME.overlay.render(state);
      notifyListeners();
      return state.loop;
    }

    if (state.loop.active && state.loop.infinite) {
      clearLoop();
      ME.overlay.toast("Đã tắt lặp câu", 2000);
      ME.overlay.render(state);
      notifyListeners();
      return state.loop;
    }

    const vt = Number(video.currentTime) || 0;
    const timeline = getTimeline();
    const n = Math.max(1, Number(C.loopCount) || 3);

    let item = null;
    if (timeline && timeline.length) {
      item =
        ME.merger && hasFullTranscript()
          ? ME.merger.findSentenceAt(timeline, vt, state.currentText)
          : [...timeline].reverse().find((x) => x.start <= vt + 0.3);
    }

    if (item) {
      const dynamic = !hasFullTranscript();
      state.loop = {
        active: true,
        infinite: false,
        total: n,
        remaining: n,
        start: Math.max(0, item.start),
        end: dynamic ? Math.max(vt + 4, item.end + 1.5) : Math.max(item.start + 0.8, item.end),
        dynamicEnd: dynamic,
        text: item.text || state.sentenceText || state.currentText,
      };
    } else {
      state.loop = {
        active: true,
        infinite: false,
        total: n,
        remaining: n,
        start: Math.max(0, vt - 1.5),
        end: vt + 3.0,
        dynamicEnd: !!state.sentenceText,
        text: state.sentenceText || state.currentText || "",
      };
    }

    if (video.paused && !video.ended) {
      seekTo(state.loop.start, true);
    }
    ME.overlay.toast(`🔁 Lặp câu hiện tại: ${n} lần`, 2500);
    ME.overlay.render(state);
    notifyListeners();
    return state.loop;
  }

  function cycleSpeed() {
    const video = state.video;
    if (!video) return 1;
    const cur = Number(video.playbackRate) || 1;
    const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - cur) < 0.04);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    try {
      video.playbackRate = next;
      state.playbackRate = next;
    } catch (e) {
      /* bỏ qua */
    }
    ME.overlay.toast(`⏩ Tốc độ phát: ${next}x`, 2000);
    ME.overlay.render(state);
    notifyListeners();
    return next;
  }

  async function toggleBookmark(customItem = null) {
    const sentenceEn =
      (customItem && customItem.sentence_en) || state.sentenceText || state.currentText;
    if (!sentenceEn) {
      ME.overlay.toast("Chưa có câu phụ đề nào đang hiện để đánh dấu.", 2500);
      return null;
    }

    const id = makeBookmarkId(sentenceEn);
    if (bookmarkedIds.has(id)) {
      try {
        const res = await chrome.runtime.sendMessage({
          type: "bookmark-remove",
          id,
        });
        if (res && res.ok) {
          bookmarkedIds.delete(id);
          refreshBookmarkFlag();
          ME.overlay.toast("Đã bỏ đánh dấu câu.", 2200);
          ME.overlay.render(state);
          notifyListeners();
        }
      } catch (e) {
        /* bỏ qua */
      }
      return { saved: false, id };
    }

    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    const vt =
      customItem && customItem.timestamp != null
        ? customItem.timestamp
        : state.video
        ? Math.round(Number(state.video.currentTime) || 0)
        : 0;
    const vi =
      (customItem && customItem.sentence_vi) ||
      ME.translator.peek(sentenceEn) ||
      (state.viText !== "…" ? state.viText : "");

    const payload = {
      id,
      sentence_en: sentenceEn,
      sentence_vi: vi,
      courseUrl: location.href,
      courseTitle: pageCtx.courseTitle || "",
      lectureTitle: pageCtx.lectureTitle || "",
      timestamp: vt,
      createdAt: Date.now(),
    };

    try {
      const res = await chrome.runtime.sendMessage({
        type: "bookmark-save",
        item: payload,
      });
      if (res && res.ok) {
        bookmarkedIds.add(id);
        refreshBookmarkFlag();
        ME.overlay.toast("🔖 Đã lưu câu vào Bookmark!", 2400);
        ME.overlay.render(state);
        notifyListeners();
        return { saved: true, id, item: res.item };
      }
    } catch (e) {
      /* bỏ qua */
    }
    return null;
  }

  function handleLoopAndShadowing() {
    const video = state.video;
    if (!video || video.ended) return;
    const vt = Number(video.currentTime) || 0;

    // 1) Xử lý lặp câu (Loop)
    if (state.loop.active) {
      // Nếu là trang DOM trực tiếp (dynamicEnd) và câu trên màn hình vừa nhảy sang câu khác -> chốt điểm kết câu & tua lại ngay
      if (
        state.loop.dynamicEnd &&
        state.loop.text &&
        state.sentenceText &&
        state.sentenceText !== state.loop.text &&
        !state.sentenceText.startsWith(state.loop.text)
      ) {
        state.loop.end = Math.max(state.loop.start + 0.8, vt - 0.08);
        state.loop.dynamicEnd = false;
      }

      if (!video.paused && vt >= state.loop.end - 0.06) {
        if (state.loop.infinite) {
          seekTo(state.loop.start, true);
          return;
        }
        if (state.loop.remaining > 1) {
          state.loop.remaining--;
          seekTo(state.loop.start, true);
          ME.overlay.render(state);
          notifyListeners();
          return;
        }
        clearLoop();
        ME.overlay.render(state);
        notifyListeners();
      }
      return; // Đang lặp câu thì không kích hoạt dừng Shadowing chồng lên
    }

    // 2) Xử lý Auto-pause cuối câu (Chế độ Shadowing)
    if (!C.shadowingMode || video.paused) return;

    if (hasFullTranscript()) {
      const timeline = getTimeline();
      const cur =
        ME.merger && C.mergeSubtitles !== false
          ? ME.merger.findSentenceAt(timeline, vt, state.currentText)
          : timeline.find((x) => vt >= x.start && vt <= x.end + 0.12);

      if (cur) {
        const key = `${cur.index}:${cur.start.toFixed(2)}`;
        if (vt >= cur.end - 0.1 && shadowPausedKey !== key) {
          shadowPausedKey = key;
          state.shadowPaused = true;
          try {
            video.pause();
          } catch (e) {}
          ME.overlay.render(state);
          notifyListeners();
        }
      }
      return;
    }

    // Chế độ Shadowing cho trang DOM trực tiếp (Udemy/YouTube):
    // Khi câu vừa hiện kết thúc (chuyển về rỗng hoặc sang hẳn câu mới không phải nối tiếp) -> tạm dừng ngay.
    const curSent = state.sentenceText || "";
    if (
      lastActiveSentenceForShadow &&
      curSent !== lastActiveSentenceForShadow &&
      (!curSent || !curSent.startsWith(lastActiveSentenceForShadow))
    ) {
      if (shadowPausedKey !== lastActiveSentenceForShadow) {
        shadowPausedKey = lastActiveSentenceForShadow;
        lastActiveSentenceForShadow = curSent;
        state.shadowPaused = true;
        try {
          video.pause();
        } catch (e) {}
        ME.overlay.render(state);
        notifyListeners();
        return;
      }
    }
    if (curSent) {
      lastActiveSentenceForShadow = curSent;
    }
  }

  function resolveSentenceAndContext(cueText) {
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    if (!cueText) {
      return { sentenceText: "", context: { ...pageCtx, previousSentences: [] } };
    }

    const mergeOn = C.mergeSubtitles !== false;
    const vt = state.video ? Number(state.video.currentTime) || 0 : 0;

    if (mergeOn && life.mergedTranscript && life.mergedTranscript.length && ME.merger) {
      const group = ME.merger.findSentenceAt(life.mergedTranscript, vt, cueText);
      if (group) {
        const prev = life.mergedTranscript
          .slice(Math.max(0, group.index - 3), group.index)
          .map((g) => g.text);
        return {
          sentenceText: group.text,
          context: { ...pageCtx, previousSentences: prev },
        };
      }
    }

    if (liveMerger) {
      // Với trang chỉ đọc DOM trực tiếp (Udemy, Bilibili, TED... không có VTT nạp trước):
      // TUYỆT ĐỐI không ghép nối lùi các cue cũ đã hiện trên màn hình vào cue mới (gây lặp 2–3 lần cả Sub lẫn Dub),
      // mà chỉ cắt phần gối đầu (nếu DOM trang web cuộn lặp lại vế trước) và gửi 3 câu trước làm ngữ cảnh cho AI!
      const live = liveMerger.onCue(cueText, vt, { mergeEnabled: false });
      return {
        sentenceText: live.sentenceText || "",
        skipDuplicate: !!live.skipDuplicate,
        context: { ...pageCtx, previousSentences: live.previousSentences },
      };
    }

    return { sentenceText: cueText, skipDuplicate: false, context: { ...pageCtx, previousSentences: [] } };
  }

  function maybeUpdateReading(cueText, myToken) {
    if (
      !cueText ||
      C.showReading === false ||
      !window.MiniEjoyLangs ||
      !window.MiniEjoyLangs.hasCjkScript(cueText)
    ) {
      if (state.readingText) {
        state.readingText = "";
        ME.overlay.render(state);
      }
      return;
    }
    const lang = getEffectiveSourceLang(cueText);
    try {
      chrome.runtime.sendMessage(
        { type: "annotate-reading", text: cueText, lang },
        (res) => {
          if (chrome.runtime.lastError) return;
          if (myToken !== requestToken && state.currentText !== cueText) return;
          const r = res && res.ok && typeof res.reading === "string" ? res.reading : "";
          if (state.readingText !== r) {
            state.readingText = r;
            ME.overlay.render(state);
          }
        }
      );
    } catch (e) {}
  }

  async function onCueChanged(cueText, forceRetranslate = false) {
    state.currentText = cueText;
    if (cueText && adapter && adapter.id !== "universal") {
      if (adapter.getDetectedLang && adapter.getDetectedLang()) {
        state.detectedLang = adapter.getDetectedLang();
      } else if (window.MiniEjoyLangs && window.MiniEjoyLangs.detectLanguageSync) {
        state.detectedLang = window.MiniEjoyLangs.detectLanguageSync(cueText, "");
      }
    }
    if (cueText) ME.log("cue:", cueText);
    maybeUpdateReading(cueText, requestToken);

    if (!cueText || (!C.showVietnamese && !C.dubbingEnabled)) {
      // Nếu chỉ là khoảng hở ngắn (100–350ms) giữa 2 cue con bên trong CÙNG MỘT câu gộp VTT/TimedText đang phát
      // (kể cả khi câu gộp đang chờ dịch state.viText === '…' hoặc đã dịch xong), giữ nguyên trạng thái câu gộp
      // để không bị huỷ/nháy tắt rồi dịch & đọc lặp lại từ đầu khi sang cue con kế tiếp!
      if (
        !cueText &&
        (C.showVietnamese || C.dubbingEnabled) &&
        C.mergeSubtitles !== false &&
        state.sentenceText &&
        state.viText &&
        life.mergedTranscript &&
        life.mergedTranscript.length &&
        state.video &&
        !state.video.paused &&
        !state.video.ended
      ) {
        const vtNow = Number(state.video.currentTime) || 0;
        const activeGroup = life.mergedTranscript.find(
          (g) =>
            g.text === state.sentenceText &&
            vtNow >= g.start - 0.25 &&
            vtNow <= g.end - 0.05
        );
        if (activeGroup) {
          ME.overlay.render(state);
          notifyListeners();
          return;
        }
      }

      requestToken++;
      state.sentenceText = cueText || "";
      state.viText = "";
      translatedSentence = "";
      refreshBookmarkFlag();
      ME.overlay.render(state);
      notifyListeners();
      return;
    }

    const { sentenceText, skipDuplicate, context } = resolveSentenceAndContext(cueText);
    if (skipDuplicate || !sentenceText) {
      ME.overlay.render(state);
      notifyListeners();
      return;
    }
    state.sentenceText = sentenceText;
    refreshBookmarkFlag();
    recordSeenSentence(sentenceText, "");

    if (!forceRetranslate && sentenceText === translatedSentence && state.viText && state.viText !== "…") {
      ME.overlay.render(state);
      notifyListeners();
      return;
    }

    const cached = ME.translator.peek(sentenceText);
    if (cached) {
      translatedSentence = sentenceText;
      state.viText = cached;
      recordSeenSentence(sentenceText, cached);
      ME.overlay.render(state);
      notifyListeners();
      return;
    }

    const token = ++requestToken;
    const keepOldVi =
      state.viText &&
      state.viText !== "…" &&
      ((adapter && adapter.keepViWhileLoading) ||
        (translatedSentence && sentenceText.startsWith(translatedSentence)));

    if (!keepOldVi) {
      state.viText = "…";
    }
    ME.overlay.render(state);
    notifyListeners();

    const t0 = performance.now();
    const translated = await ME.translator.request(sentenceText, context);
    if (token !== requestToken || state.sentenceText !== sentenceText) return;
    lastLatencyMs = Math.max(0, Math.round(performance.now() - t0));

    if (!translated) {
      // Mất mạng / mọi API dịch tạm lỗi -> giữ nguyên phụ đề tiếng Anh gốc, hiện thông báo nhỏ (giãn cách 60s).
      networkDegraded = true;
      state.networkDegraded = true;
      state.viText = "";
      applyNativeVisibility();
      ME.overlay.render(state);
      notifyListeners();
      const nowMs = Date.now();
      if (nowMs - lastOfflineToastAt >= 60000) {
        lastOfflineToastAt = nowMs;
        ME.overlay.toast(
          "⚠️ Mất mạng hoặc dịch vụ dịch tạm lỗi — đang giữ phụ đề tiếng Anh gốc.",
          4000
        );
      }
      return;
    }

    if (networkDegraded) {
      networkDegraded = false;
      state.networkDegraded = false;
      applyNativeVisibility();
    }
    translatedSentence = sentenceText;
    state.viText = translated;
    recordSeenSentence(sentenceText, state.viText);
    ME.overlay.render(state);
    notifyListeners();
  }

  function rebuildMergedTranscript() {
    if (!life.transcript || !life.transcript.length || !ME.merger) {
      life.mergedTranscript = null;
      return;
    }
    const ownMerge = !!(adapter && adapter.handlesOwnMerge);
    life.mergedTranscript = ownMerge
      ? life.transcript
          .map((c, index) => {
            const norm = ME.util.normalizeCue(c.text);
            return {
              index,
              start: Number(c.start) || 0,
              end: Number(c.end) || 0,
              text: norm,
              cues: [{ ...c, rawText: norm, text: norm, aliases: norm ? [norm] : [] }],
            };
          })
          .filter((g) => g.text && g.end >= g.start)
      : ME.merger.mergeCues(life.transcript);
    ME.log(
      "gộp transcript:",
      life.transcript.length,
      "cue ->",
      life.mergedTranscript.length,
      "câu"
    );
    if (
      state.enabled &&
      state.currentText &&
      (C.showVietnamese || C.dubbingEnabled) &&
      C.mergeSubtitles !== false
    ) {
      onCueChanged(state.currentText, false);
    }
    // Dịch đón đầu ngay lập tức lô 12 câu đầu tiên vừa tải xong transcript (không đợi nhịp 2.5s)
    lastPrefetchAt = -Infinity;
    prefetchUpcoming(performance.now());
    notifyListeners();
  }

  async function maybeLoadTranscript(now) {
    if (!state.video || life.transcript || now - lastTranscriptTryAt < 3000) return;
    lastTranscriptTryAt = now;

    const cues = adapter.getCues ? adapter.getCues() : [];
    if (cues && cues.length) {
      life.transcript = cues;
      ME.log("transcript từ track:", cues.length, "cue");
      rebuildMergedTranscript();
      return;
    }

    if (!adapter.getVttUrl) return;
    const url = adapter.getVttUrl();
    if (!url || url === life.transcriptUrlTried) return;
    life.transcriptUrlTried = url;

    try {
      const res = await chrome.runtime.sendMessage({ type: "fetch-vtt", url });
      if (res && res.ok && typeof res.text === "string") {
        const parsed = ME.parseVTT(res.text);
        if (parsed.length) {
          life.transcript = parsed;
          ME.log("transcript từ VTT:", parsed.length, "cue");
          rebuildMergedTranscript();
        }
      }
    } catch (e) {
      ME.warn("fetch VTT lỗi:", e);
    }
  }

  function prefetchUpcoming(now) {
    if (!state.enabled || (!C.showVietnamese && !C.dubbingEnabled) || !state.video) return;
    if (now - lastPrefetchAt < 1200) return;

    const t = state.video.currentTime || 0;
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    const batchTarget = Math.min(10, Math.max(6, Number(C.prefetchCount) || 10));

    if (C.mergeSubtitles !== false && life.mergedTranscript && life.mergedTranscript.length) {
      lastPrefetchAt = now;
      const windowSec = Math.max(C.prefetchWindowSec || 30, 65);
      const windowGroups = life.mergedTranscript.filter(
        (g) => g.end >= t && g.start <= t + windowSec && g.text && g.text !== state.sentenceText
      );
      if (!windowGroups.length) return;

      // Đếm số câu liên tiếp ngay phía trước ĐÃ CÓ sẵn trong cache.
      // Chỉ gửi lô prefetch mới khi vùng đệm phía trước còn < 4 câu đã dịch (tránh nhỏ giọt 1 câu/request mỗi 2 giây làm cháy RPM!).
      let cachedAheadRun = 0;
      for (const g of windowGroups) {
        if (ME.translator.peek && ME.translator.peek(g.text)) {
          cachedAheadRun++;
        } else {
          break;
        }
      }
      if (cachedAheadRun >= 4) return;

      const uncachedGroups = windowGroups
        .filter((g) => !(ME.translator.peek && ME.translator.peek(g.text)))
        .slice(0, batchTarget);
      if (!uncachedGroups.length) return;

      const firstIdx = uncachedGroups[0].index;
      const prev = life.mergedTranscript
        .slice(Math.max(0, firstIdx - 3), firstIdx)
        .map((g) => g.text);
      const texts = uncachedGroups.map((g) => g.text);

      ME.log("prefetch theo lô", texts.length, "câu gộp (đệm trước:", cachedAheadRun, ")");
      ME.translator
        .prefetchBatch(texts, { ...pageCtx, previousSentences: prev })
        .then(() => notifyListeners());
      return;
    }

    if (!life.transcript || !life.transcript.length) return;
    lastPrefetchAt = now;
    const rawWindowSec = Math.max(C.prefetchWindowSec || 30, 60);
    const windowCues = life.transcript
      .filter((c) => c.end >= t && c.start <= t + rawWindowSec)
      .map((c) => ME.util.normalizeCue(c.text))
      .filter((x) => x && x !== state.currentText);
    if (!windowCues.length) return;

    let cachedAheadRun = 0;
    for (const txt of windowCues) {
      if (ME.translator.peek && ME.translator.peek(txt)) cachedAheadRun++;
      else break;
    }
    if (cachedAheadRun >= 4) return;

    const texts = windowCues
      .filter((txt) => !(ME.translator.peek && ME.translator.peek(txt)))
      .slice(0, batchTarget);

    if (texts.length) {
      ME.log("prefetch", texts.length, "cue (đệm trước:", cachedAheadRun, ")");
      ME.translator.prefetchBatch(texts, pageCtx).then(() => notifyListeners());
    }
  }

  function maybeCaptionHint(now, text) {
    if (!state.enabled || !state.video) return;
    if (adapter && adapter.shouldSkipHint && adapter.shouldSkipHint()) {
      life.playStartedAt = 0;
      return;
    }
    if (text) {
      life.captionEverSeen = true;
      life.playStartedAt = 0;
      return;
    }
    if (state.video.paused || state.video.ended) {
      life.playStartedAt = 0;
      return;
    }
    if (life.captionEverSeen || life.hintShown) return;

    if (!life.playStartedAt) life.playStartedAt = now;
    if (now - life.playStartedAt < C.captionHintDelayMs) return;

    life.hintShown = true;
    ME.overlay.toast(
      adapter.captionHint || "Chưa thấy phụ đề gốc. Hãy bật phụ đề (CC) của trang.",
      7000
    );
  }

  function tick(now) {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      pendingJumpSec = parseHashJumpSec() || pendingJumpSec;
      reset("url-change");
      if (adapter.prepare) adapter.prepare();
    }

    let video = adapter.findVideo();
    if (video && video.isConnected === false) video = null;
    if (video !== state.video) {
      bindVideo(video);
      reset(video ? "video-added" : "video-removed");
      if (video && adapter.prepare) adapter.prepare();
      lastVideoKey = ME.util.videoKey(video);
    } else {
      const key = ME.util.videoKey(video);
      if (key !== lastVideoKey) {
        lastVideoKey = key;
        if (key) {
          reset("src-change");
          if (adapter.prepare) adapter.prepare();
        }
      }
    }

    applyNativeVisibility();
    maybeApplyPendingJump(state.video);

    // Tự nạp / cập nhật ngay khi bắt được gói phụ đề mới (vd XHR timedtext của YouTube vừa tải xong)
    const curTrKey = adapter.getTranscriptKey ? adapter.getTranscriptKey() : "";
    if (state.video && adapter.getCues && (!life.transcript || (curTrKey && curTrKey !== life.transcriptKey))) {
      const syncCues = adapter.getCues();
      if (syncCues && syncCues.length) {
        life.transcript = syncCues;
        life.transcriptKey = curTrKey;
        rebuildMergedTranscript();
      }
    }

    const raw = state.enabled ? adapter.getText(state) : "";
    if (raw !== lastRawCue) {
      lastRawCue = raw;
      lastNormalizedCue = raw ? ME.util.normalizeCue(raw) : "";
    }
    let text = lastNormalizedCue;
    if (text) {
      emptyCueSince = 0;
    } else if (
      !hasFullTranscript() &&
      state.currentText &&
      state.video &&
      !state.video.paused &&
      !state.video.ended
    ) {
      // Giữ 220ms chống nháy rỗng khi React/DOM của Udemy/YouTube vừa unmount node phụ đề để gắn lại câu mới
      if (!emptyCueSince) emptyCueSince = now;
      if (now - emptyCueSince < 220) {
        text = state.currentText;
      }
    } else {
      emptyCueSince = 0;
    }
    if (liveMerger && state.video) {
      liveMerger.touch(state.video.currentTime, state.currentText);
    }
    if (state.sentenceText && !hasFullTranscript() && state.video) {
      recordSeenSentence(state.sentenceText, state.viText);
    }
    const cueChanged = text !== state.currentText;
    if (cueChanged) onCueChanged(text);

    handleLoopAndShadowing();
    maybeCaptionHint(now, text);
    maybeLoadTranscript(now);
    prefetchUpcoming(now);

    // Chỉ đo lại getBoundingClientRect() khi vừa đổi câu hoặc mỗi 600ms để loại bỏ hoàn toàn khựng hình 60fps!
    if (cueChanged || now - lastPosTickAt >= 600) {
      lastPosTickAt = now;
      ME.overlay.position();
    }
  }

  function toggle() {
    state.enabled = !state.enabled;
    requestToken++;
    ME.translator.cancelPending();
    clearLoop();
    if (adapter.onReset) adapter.onReset("toggle");
    if (liveMerger) liveMerger.reset();
    if (adapter.onToggle) adapter.onToggle(state.enabled);
    lastRawCue = null;
    lastNormalizedCue = "";
    emptyCueSince = 0;
    state.currentText = "";
    state.sentenceText = "";
    state.viText = "";
    state.shadowPaused = false;
    translatedSentence = "";
    applyNativeVisibility();
    maybeApplyPendingJump(state.video);
    ME.overlay.render(state);
    notifyListeners();
  }

  function retranslateCurrent() {
    if (!state.enabled || !state.currentText || (!C.showVietnamese && !C.dubbingEnabled)) return;
    translatedSentence = "";
    onCueChanged(state.currentText, true);
  }

  function onSettingsChange(next, meta) {
    applyNativeVisibility();
    maybeApplyPendingJump(state.video);
    ME.overlay.applySettings();

    if (!C.shadowingMode && state.shadowPaused) {
      state.shadowPaused = false;
    }

    if (!C.showVietnamese && !C.dubbingEnabled) {
      requestToken++;
      ME.translator.cancelPending();
      state.viText = "";
      translatedSentence = "";
      ME.overlay.render(state);
      notifyListeners();
      return;
    }

    const prev = meta && meta.previous;
    const engineChanged =
      prev &&
      (prev.translateEngine !== next.translateEngine ||
        prev.geminiModel !== next.geminiModel ||
        prev.openrouterModel !== next.openrouterModel ||
        prev.protectProperNouns !== next.protectProperNouns ||
        prev.mergeSubtitles !== next.mergeSubtitles ||
        prev.sourceLang !== next.sourceLang ||
        prev.targetLang !== next.targetLang);

    if (prev && prev.showReading !== next.showReading) {
      maybeUpdateReading(state.currentText, requestToken);
    }

    if (engineChanged || (state.enabled && state.currentText && !state.viText)) {
      retranslateCurrent();
      return;
    }
    ME.overlay.render(state);
    notifyListeners();
  }

  function loop() {
    if (!running) return;
    try {
      tick(performance.now());
    } catch (e) {
      ME.warn("tick lỗi:", e);
    }
    setTimeout(loop, state.video ? C.checkIntervalMs : 500);
  }

  function start(a) {
    adapter = a || createUniversalAdapter();
    if (!a) activeDetectorId = "";
    else activeDetectorId = `site:${adapter.id}`;
    ME.overlay.init(adapter);
    if (!settingsBound && ME.settings) {
      settingsBound = true;
      ME.settings.subscribe(onSettingsChange);
    }
    if (!glossaryBound && ME.translator && ME.translator.subscribeGlossaryChange) {
      glossaryBound = true;
      ME.translator.subscribeGlossaryChange(retranslateCurrent);
    }
    if (!onlineListenerBound && window.addEventListener) {
      onlineListenerBound = true;
      window.addEventListener("online", () => {
        if (networkDegraded) {
          networkDegraded = false;
          state.networkDegraded = false;
          lastOfflineToastAt = -Infinity;
          applyNativeVisibility();
          ME.overlay.toast("✓ Đã kết nối mạng trở lại — tiếp tục dịch phụ đề.", 2500);
          retranslateCurrent();
        }
      });
    }
    loadBookmarkIds();
    applyNativeVisibility();
    maybeApplyPendingJump(state.video);
    bindVideo(adapter.findVideo());
    lastVideoKey = ME.util.videoKey(state.video);
    if (adapter.prepare) adapter.prepare();
    if (adapter.bindNavigation) {
      adapter.bindNavigation((reason) => {
        lastUrl = location.href;
        bindVideo(adapter.findVideo());
        lastVideoKey = ME.util.videoKey(state.video);
        reset(reason || "spa-navigate");
        if (adapter.prepare) adapter.prepare();
      });
    }
    ME.log("engine start:", adapter.id);
    if (!running) {
      running = true;
      loop();
    }
  }

  function getSurroundingContext(customSentence = "") {
    const target = String(customSentence || state.sentenceText || state.currentText || "")
      .replace(/\s+/g, " ")
      .trim();
    const timeline = getTimeline();
    if (!target || !timeline || !timeline.length) {
      return { sentence: target, before: [], after: [] };
    }

    let idx = timeline.findIndex((it) => it.text === target);
    if (idx < 0) {
      idx = timeline.findIndex((it) => it.text.includes(target) || target.includes(it.text));
    }
    if (idx < 0 && state.video) {
      const vt = Number(state.video.currentTime) || 0;
      for (let i = timeline.length - 1; i >= 0; i--) {
        if (timeline[i].start <= vt + 0.3) {
          idx = i;
          break;
        }
      }
    }
    if (idx < 0) return { sentence: target, before: [], after: [] };

    const before = timeline.slice(Math.max(0, idx - 2), idx).map((x) => x.text);
    const after = timeline.slice(idx + 1, idx + 3).map((x) => x.text);
    return { sentence: target, before, after };
  }

  ME.engine = {
    start,
    toggle,
    tickNow: () => tick(performance.now()),
    retranslateCurrent,
    prevCue,
    nextCue,
    cycleLoop,
    cycleSpeed,
    seekTo,
    toggleBookmark,
    isBookmarked: (sentenceEn) => bookmarkedIds.has(makeBookmarkId(sentenceEn)),
    getTimeline,
    hasFullTranscript,
    getSurroundingContext,
    getEffectiveSourceLang,
    getDiagnostics: () => ({
      adapterId: adapter ? adapter.id : "",
      activeDetector: activeDetectorId,
      detectorTrace: lastDetectorTrace,
      sourceLang: C.sourceLang || "en",
      detectedLang: state.detectedLang || "",
      targetLang: C.targetLang || "vi",
      currentText: state.currentText || "",
      sentenceText: state.sentenceText || "",
      lastLatencyMs,
    }),
    subscribe: (fn) => {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    state,
  };
})();
