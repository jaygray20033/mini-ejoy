// Động cơ chính: theo dõi câu phụ đề hiện tại -> gộp câu hoàn chỉnh -> dịch -> báo overlay vẽ.
// - Dòng EN (state.currentText): hiển thị đúng theo cue gốc đang phát (và bọc từ để tra nghĩa).
// - Dòng VI (state.viText): hiển thị bản dịch của CÂU HOÀN CHỈNH chứa cue đang phát
//   (tránh dịch vụn từng mẩu bị cắt đôi giữa câu).
// - Xử lý SPA, đổi <video>, fullscreen, và dịch trước theo lô (batch prefetch).
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;

  const state = {
    enabled: true,
    currentText: "",
    sentenceText: "",
    viText: "",
    video: null,
  };
  const life = {
    captionEverSeen: false,
    playStartedAt: 0,
    hintShown: false,
    transcript: null,
    mergedTranscript: null,
    transcriptUrlTried: "",
  };

  const liveMerger = ME.merger ? ME.merger.createLiveMerger() : null;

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

  function nativeShouldHide() {
    if (!state.enabled) return false;
    if (adapter && adapter.canHideNative && !adapter.canHideNative()) return false;
    return !!(C.hideNativeCaptions || !C.showEnglish || C.wordLookup);
  }

  function applyNativeVisibility() {
    const root = document.documentElement;
    if (!root) return;
    const hide = nativeShouldHide();
    if (root.classList.contains("mini-ejoy-hide-native") !== hide) {
      root.classList.toggle("mini-ejoy-hide-native", hide);
    }
  }

  function reset(reason) {
    requestToken++;
    ME.translator.cancelPending();
    if (adapter && adapter.onReset) adapter.onReset(reason);
    if (liveMerger) liveMerger.reset();
    state.currentText = "";
    state.sentenceText = "";
    state.viText = "";
    translatedSentence = "";
    life.captionEverSeen = false;
    life.playStartedAt = 0;
    life.hintShown = false;
    life.transcript = null;
    life.mergedTranscript = null;
    life.transcriptUrlTried = "";
    lastPrefetchAt = -Infinity;
    lastTranscriptTryAt = -Infinity;
    applyNativeVisibility();
    ME.overlay.render(state);
    ME.log("reset:", reason);
  }

  function unbindVideo() {
    if (!videoHandlers) return;
    const { video, onMeta, onEmptied, onSeeking } = videoHandlers;
    video.removeEventListener("loadedmetadata", onMeta);
    video.removeEventListener("emptied", onEmptied);
    video.removeEventListener("seeking", onSeeking);
    videoHandlers = null;
  }

  function bindVideo(video) {
    if (state.video === video) return;
    unbindVideo();
    state.video = video || null;
    if (!video) return;

    const onMeta = () => reset("loadedmetadata");
    const onEmptied = () => reset("emptied");
    const onSeeking = () => {
      if (adapter && adapter.onSeek) adapter.onSeek();
      if (liveMerger) liveMerger.reset();
    };
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("emptied", onEmptied);
    video.addEventListener("seeking", onSeeking);
    videoHandlers = { video, onMeta, onEmptied, onSeeking };
    ME.log("gắn video:", video.currentSrc || video.src || "(chưa có src)");
  }

  function resolveSentenceAndContext(cueText) {
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};
    if (!cueText) {
      return { sentenceText: "", context: { ...pageCtx, previousSentences: [] } };
    }

    const mergeOn = C.mergeSubtitles !== false;
    const vt = state.video ? Number(state.video.currentTime) || 0 : 0;

    // 1) Có sẵn danh sách cue đầy đủ (Coursera / VTT): lấy câu hoàn chỉnh chứa cue đang phát.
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

    // 2) Trang không có VTT trước (Udemy) hoặc tắt gộp: dùng bộ đệm trượt + lưu ngữ cảnh câu trước.
    if (liveMerger) {
      const useLiveMerge = mergeOn && !(adapter && adapter.handlesOwnMerge);
      const live = liveMerger.onCue(cueText, vt, { mergeEnabled: useLiveMerge });
      return {
        sentenceText: live.sentenceText || cueText,
        context: { ...pageCtx, previousSentences: live.previousSentences },
      };
    }

    return { sentenceText: cueText, context: { ...pageCtx, previousSentences: [] } };
  }

  async function onCueChanged(cueText, forceRetranslate = false) {
    state.currentText = cueText;
    if (cueText) ME.log("cue:", cueText);

    if (!cueText || !C.showVietnamese) {
      requestToken++;
      state.sentenceText = cueText || "";
      state.viText = "";
      translatedSentence = "";
      ME.overlay.render(state);
      return;
    }

    const { sentenceText, context } = resolveSentenceAndContext(cueText);
    state.sentenceText = sentenceText;

    // Cùng 1 câu đã gộp với cue trước đó và đã có bản dịch -> chỉ cập nhật chữ EN theo cue mới,
    // giữ nguyên bản dịch câu hoàn chỉnh ở dòng VI (không gọi API lại, không chớp).
    if (!forceRetranslate && sentenceText === translatedSentence && state.viText && state.viText !== "…") {
      ME.overlay.render(state);
      return;
    }

    const cached = ME.translator.peek(sentenceText);
    if (cached) {
      translatedSentence = sentenceText;
      state.viText = cached;
      ME.overlay.render(state);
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

    const translated = await ME.translator.request(sentenceText, context);
    if (token !== requestToken || state.sentenceText !== sentenceText) return;
    translatedSentence = sentenceText;
    state.viText = translated || "(không dịch được)";
    ME.overlay.render(state);
  }

  function rebuildMergedTranscript() {
    if (!life.transcript || !life.transcript.length || !ME.merger) {
      life.mergedTranscript = null;
      return;
    }
    life.mergedTranscript = ME.merger.mergeCues(life.transcript);
    ME.log(
      "gộp transcript:",
      life.transcript.length,
      "cue ->",
      life.mergedTranscript.length,
      "câu"
    );
    // Nếu đang hiện 1 cue đơn trước khi VTT nạp xong, nâng cấp ngay lên bản dịch câu hoàn chỉnh.
    if (state.enabled && state.currentText && C.showVietnamese && C.mergeSubtitles !== false) {
      onCueChanged(state.currentText, true);
    }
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
    if (!state.enabled || !C.showVietnamese || !state.video) return;
    if (now - lastPrefetchAt < 2500) return;

    const t = state.video.currentTime || 0;
    const pageCtx = ME.util.getPageContext ? ME.util.getPageContext() : {};

    // Ưu tiên dịch trước theo danh sách CÂU ĐÃ GỘP (tiết kiệm lượt gọi, ngữ cảnh chuẩn).
    if (C.mergeSubtitles !== false && life.mergedTranscript && life.mergedTranscript.length) {
      lastPrefetchAt = now;
      const windowSec = Math.max(C.prefetchWindowSec || 30, 45);
      const upcomingGroups = life.mergedTranscript
        .filter((g) => g.end >= t && g.start <= t + windowSec)
        .slice(0, C.prefetchCount || 12);

      if (!upcomingGroups.length) return;
      const firstIdx = upcomingGroups[0].index;
      const prev = life.mergedTranscript
        .slice(Math.max(0, firstIdx - 3), firstIdx)
        .map((g) => g.text);

      const texts = upcomingGroups
        .map((g) => g.text)
        .filter((x) => x && x !== state.sentenceText);

      if (texts.length) {
        ME.log("prefetch theo lô", texts.length, "câu gộp");
        ME.translator.prefetchBatch(texts, { ...pageCtx, previousSentences: prev });
      }
      return;
    }

    if (!life.transcript || !life.transcript.length) return;
    lastPrefetchAt = now;
    const texts = life.transcript
      .filter((c) => c.end >= t && c.start <= t + C.prefetchWindowSec)
      .slice(0, C.prefetchCount)
      .map((c) => ME.util.normalizeCue(c.text))
      .filter((x) => x && x !== state.currentText);

    if (texts.length) {
      ME.log("prefetch", texts.length, "cue");
      ME.translator.prefetchBatch(texts, pageCtx);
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
      reset("url-change");
      if (adapter.prepare) adapter.prepare();
    }

    const video = adapter.findVideo();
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

    // Nếu track đã có sẵn danh sách cue đồng bộ (Coursera), nạp & gộp câu TRƯỚC khi dịch cue đầu tiên.
    if (state.video && !life.transcript && adapter.getCues) {
      const syncCues = adapter.getCues();
      if (syncCues && syncCues.length) {
        life.transcript = syncCues;
        rebuildMergedTranscript();
      }
    }

    const raw = state.enabled ? adapter.getText(state) : "";
    const text = raw ? ME.util.normalizeCue(raw) : "";
    if (liveMerger && state.video) {
      liveMerger.touch(state.video.currentTime, state.currentText);
    }
    if (text !== state.currentText) onCueChanged(text);

    maybeCaptionHint(now, text);
    maybeLoadTranscript(now);
    prefetchUpcoming(now);
    ME.overlay.position();
  }

  function toggle() {
    state.enabled = !state.enabled;
    requestToken++;
    ME.translator.cancelPending();
    if (adapter.onReset) adapter.onReset("toggle");
    if (liveMerger) liveMerger.reset();
    if (adapter.onToggle) adapter.onToggle(state.enabled);
    state.currentText = "";
    state.sentenceText = "";
    state.viText = "";
    translatedSentence = "";
    applyNativeVisibility();
    ME.overlay.render(state);
  }

  function retranslateCurrent() {
    if (!state.enabled || !state.currentText || !C.showVietnamese) return;
    translatedSentence = "";
    onCueChanged(state.currentText, true);
  }

  function onSettingsChange(next, meta) {
    applyNativeVisibility();
    ME.overlay.applySettings();

    if (!C.showVietnamese) {
      requestToken++;
      ME.translator.cancelPending();
      state.viText = "";
      translatedSentence = "";
      ME.overlay.render(state);
      return;
    }

    const prev = meta && meta.previous;
    const engineChanged =
      prev &&
      (prev.translateEngine !== next.translateEngine ||
        prev.geminiModel !== next.geminiModel ||
        prev.protectProperNouns !== next.protectProperNouns ||
        prev.mergeSubtitles !== next.mergeSubtitles);

    if (engineChanged || (state.enabled && state.currentText && !state.viText)) {
      retranslateCurrent();
      return;
    }
    ME.overlay.render(state);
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
    adapter = a;
    ME.overlay.init(adapter);
    if (!settingsBound && ME.settings) {
      settingsBound = true;
      ME.settings.subscribe(onSettingsChange);
    }
    if (!glossaryBound && ME.translator && ME.translator.subscribeGlossaryChange) {
      glossaryBound = true;
      ME.translator.subscribeGlossaryChange(retranslateCurrent);
    }
    applyNativeVisibility();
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

  ME.engine = { start, toggle, retranslateCurrent, state };
})();
