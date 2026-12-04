// Động cơ chính: theo dõi câu phụ đề hiện tại -> dịch -> báo overlay vẽ.
// Xử lý cả SPA (đổi bài không F5), đổi <video>, fullscreen, và dịch trước cue.
(() => {
  const ME = window.MiniEjoy;
  const C = ME.config;

  const state = { enabled: true, currentText: "", viText: "", video: null };
  const life = {
    captionEverSeen: false,
    playStartedAt: 0,
    hintShown: false,
    transcript: null,
    transcriptUrlTried: "",
  };

  let adapter = null;
  let lastUrl = location.href;
  let lastVideoKey = "";
  let requestToken = 0;
  let videoHandlers = null;
  let lastPrefetchAt = 0;
  let lastTranscriptTryAt = 0;
  let running = false;
  let settingsBound = false;

  // Ẩn phụ đề gốc của trang khi: người dùng bật "ẩn phụ đề gốc",
  // hoặc họ tắt dòng tiếng Anh (để không còn chữ Anh nào bị trùng).
  // Khi tắt hẳn Mini Ejoy thì trả phụ đề gốc lại như cũ.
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
    state.currentText = "";
    state.viText = "";
    life.captionEverSeen = false;
    life.playStartedAt = 0;
    life.hintShown = false;
    life.transcript = null;
    life.transcriptUrlTried = "";
    lastPrefetchAt = 0;
    lastTranscriptTryAt = 0;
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
    };
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("emptied", onEmptied);
    video.addEventListener("seeking", onSeeking);
    videoHandlers = { video, onMeta, onEmptied, onSeeking };
    ME.log("gắn video:", video.currentSrc || video.src || "(chưa có src)");
  }

  async function onNewText(text) {
    const token = ++requestToken;
    state.currentText = text;
    if (text) ME.log("cue:", text);

    if (!text || !C.showVietnamese) {
      state.viText = "";
      ME.overlay.render(state);
      return;
    }

    const cached = ME.translator.peek(text);
    if (cached) {
      state.viText = cached;
      ME.overlay.render(state);
      return;
    }

    if (!state.viText || !(adapter && adapter.keepViWhileLoading)) {
      state.viText = "…";
    }
    ME.overlay.render(state);

    const translated = await ME.translator.request(text);
    if (token !== requestToken || state.currentText !== text) return; // câu đã đổi trong lúc chờ
    state.viText = translated || "(không dịch được)";
    ME.overlay.render(state);
  }

  // Lấy danh sách cue đầy đủ (4B): ưu tiên track.cues, sau đó fetch VTT qua service worker.
  async function maybeLoadTranscript(now) {
    if (!state.video || life.transcript || now - lastTranscriptTryAt < 3000) return;
    lastTranscriptTryAt = now;

    const cues = adapter.getCues ? adapter.getCues() : [];
    if (cues && cues.length) {
      life.transcript = cues;
      ME.log("transcript từ track:", cues.length, "cue");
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
        }
      }
    } catch (e) {
      ME.warn("fetch VTT lỗi:", e);
    }
  }

  function prefetchUpcoming(now) {
    if (!state.enabled || !C.showVietnamese) return;
    if (!life.transcript || !life.transcript.length || !state.video) return;
    if (now - lastPrefetchAt < 2000) return;
    lastPrefetchAt = now;

    const t = state.video.currentTime || 0;
    const texts = life.transcript
      .filter((c) => c.end >= t && c.start <= t + C.prefetchWindowSec)
      .slice(0, C.prefetchCount)
      .map((c) => ME.util.normalizeCue(c.text))
      .filter((x) => x && x !== state.currentText);

    if (texts.length) {
      ME.log("prefetch", texts.length, "cue");
      ME.translator.prefetch(texts);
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
    // SPA: URL đổi (chuyển bài) mà không reload trang.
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
    const raw = state.enabled ? adapter.getText(state) : "";
    const text = raw ? ME.util.normalizeCue(raw) : "";
    if (text !== state.currentText) onNewText(text);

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
    if (adapter.onToggle) adapter.onToggle(state.enabled);
    state.currentText = "";
    state.viText = "";
    applyNativeVisibility();
    ME.overlay.render(state);
  }

  // Cài đặt đổi (từ trang Options hoặc storage đồng bộ) -> áp ngay, không cần tải lại.
  function onSettingsChange() {
    applyNativeVisibility();
    ME.overlay.applySettings();

    if (!C.showVietnamese) {
      requestToken++;
      ME.translator.cancelPending();
      state.viText = "";
      ME.overlay.render(state);
      return;
    }

    // Vừa bật lại tiếng Việt -> dịch lại câu đang hiện.
    if (state.enabled && state.currentText && !state.viText) {
      onNewText(state.currentText);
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
    // Chưa có video (trang không phải player): kiểm tra thưa hơn cho nhẹ máy.
    setTimeout(loop, state.video ? C.checkIntervalMs : 500);
  }

  function start(a) {
    adapter = a;
    ME.overlay.init(adapter);
    if (!settingsBound && ME.settings) {
      settingsBound = true;
      ME.settings.subscribe(onSettingsChange);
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

  ME.engine = { start, toggle, state };
})();
