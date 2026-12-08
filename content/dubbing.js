// Bộ điều phối Thuyết minh tiếng Việt (AI Video Dubbing v2.1 — Chống lặp tuyệt đối & Đồng bộ mượt):
// - Chỉ kích hoạt trên Coursera, Udemy (gồm Udemy Business) và YouTube.
// - Chống đọc lặp 3 lớp:
//   1) Bộ nhớ vòng (recentHistory) ghi nhớ 12 câu gần nhất (cả EN lẫn VI trong 35 giây): dù phụ đề chớp tắt hay đẩy lại câu cũ cũng tuyệt đối KHÔNG đọc lần 2 (chỉ xoá bộ nhớ khi người dùng chủ động Tua / Lặp câu Alt+R).
//   2) Cắt phần đầu đã đọc (stripSpokenPrefix): nếu câu mới là bản nối dài của câu vừa đọc ("A" -> "A + B"), tự động cắt bỏ "A" và chỉ đọc tiếp phần mới "B"!
//   3) KHÔNG gọi video.pause()/play() giữa bài giảng để tránh player YouTube/Udemy bị khựng buffer lặp lại âm thanh.
// - Đồng bộ tốc độ thực tế: nạp đón đầu tuần tự 5 câu vào RAM + tự điều chỉnh tốc độ đọc êm (1.05x–1.50x, giữ nguyên cao độ preservesPitch=true).

(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.dubbing) return;
  const C = ME.config;

  const SUPPORTED_HOST_RE = /(^|\.)(coursera\.org|udemy\.com|udemybusiness\.com|youtube\.com)$/i;
  const DUCK_HOLD_MS = 850;
  const MAX_COMFORT_RATE_MULTIPLIER = 1.48;
  const ABSOLUTE_MAX_AUDIO_RATE = 1.72;
  const REPEAT_WINDOW_SEC = 45;

  let initialized = false;
  let trackedVideo = null;
  let videoEventCleanup = null;
  let localToggleGuardUntil = 0;

  let userOriginalVolume = 1;
  let isDucked = false;
  let internalVolumeWrite = false;
  let duckRestoreTimer = 0;
  let rampInterval = 0;

  let activeAudio = null;
  let activeObjectUrl = "";
  let speakingNow = false;
  let currentSpokenEn = "";
  let currentSpokenVi = "";
  let lastVideoTimeSeen = -1;
  let sessionToken = 0;

  const queue = []; // [{ en, vi, startSec, endSec, nextStartSec }]
  const recentHistory = []; // [{ enNorm, viNorm, enRaw, viRaw, videoSec }] tối đa 14 câu gần nhất
  const prefetchedSpeechKeys = new Set();
  let prefetchRunning = false;

  function isSupportedSite(hostname = location.hostname) {
    return SUPPORTED_HOST_RE.test(String(hostname || "").trim());
  }

  function isActive() {
    return !!(
      isSupportedSite() &&
      C.dubbingEnabled &&
      ME.engine &&
      ME.engine.state &&
      ME.engine.state.enabled
    );
  }

  function clamp(v, min, max) {
    const n = Number(v);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function normKey(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function clearSpokenHistory() {
    recentHistory.length = 0;
  }

  function recordHistory(en, vi, videoSec) {
    const enNorm = normKey(en);
    const viNorm = normKey(vi);
    if (!enNorm && !viNorm) return;
    recentHistory.push({
      enNorm,
      viNorm,
      enRaw: String(en || "").trim(),
      viRaw: String(vi || "").trim(),
      videoSec: Number(videoSec) || 0,
    });
    if (recentHistory.length > 18) recentHistory.shift();
  }

  function highTokenOverlap(aNorm, bNorm) {
    const aWords = aNorm.split(" ").filter((w) => w.length >= 2);
    const bWords = bNorm.split(" ").filter((w) => w.length >= 2);
    if (aWords.length < 4 || bWords.length < 4) return false;
    const refSet = new Set(aWords);
    let hit = 0;
    for (const w of bWords) {
      if (refSet.has(w)) hit++;
    }
    return hit / bWords.length >= 0.84;
  }

  function extractExtensionTail(prevEnRaw, prevViRaw, en, vi) {
    const cleanPrevVi = String(prevViRaw || "").replace(/[.?!…]+$/, "").trim();
    if (
      cleanPrevVi.length >= 6 &&
      vi &&
      vi.toLowerCase().startsWith(cleanPrevVi.toLowerCase() + " ")
    ) {
      const tailVi = vi.slice(cleanPrevVi.length).replace(/^[,;:\s—-]+/, "").trim();
      if (tailVi.length >= 4) {
        const tailEn =
          ME.merger && ME.merger.stripPrefixOverlap
            ? ME.merger.stripPrefixOverlap(prevEnRaw, en) || en
            : en;
        return { en: tailEn, vi: tailVi, retranslateTail: false };
      }
      return null;
    }

    // Trường hợp AI dịch lại cả câu gộp bằng từ ngữ khác ("microservices" -> "dịch vụ vi mô") khiến prefix tiếng Việt khác đi:
    // cắt phần tiếng Anh chưa đọc (tailEn) để chỉ dịch & đọc đúng vế mới, tuyệt đối không lặp lại vế đầu!
    const tailEn =
      ME.merger && ME.merger.stripPrefixOverlap
        ? ME.merger.stripPrefixOverlap(prevEnRaw, en)
        : "";
    if (tailEn && tailEn !== en) {
      const wordCount = tailEn.split(/\s+/).filter(Boolean).length;
      if (wordCount >= 2) {
        return { en: tailEn, vi: "", retranslateTail: true };
      }
      return null;
    }
    return undefined;
  }

  // Kiểm tra câu đã đọc chưa, hoặc nếu câu mới chứa phần đầu vừa đọc rồi thì cắt lấy phần đuôi mới!
  function deduplicateAgainstHistory(en, vi, videoSec) {
    const enNorm = normKey(en);
    const viNorm = normKey(vi);
    if (!enNorm || !viNorm) return null;

    const activeRefs = [];
    if (currentSpokenEn || currentSpokenVi) {
      activeRefs.push({
        enNorm: normKey(currentSpokenEn),
        viNorm: normKey(currentSpokenVi),
        enRaw: currentSpokenEn,
        viRaw: currentSpokenVi,
        videoSec,
      });
    }
    for (const q of queue) {
      activeRefs.push({
        enNorm: normKey(q.en),
        viNorm: normKey(q.vi),
        enRaw: q.en,
        viRaw: q.vi,
        videoSec: q.startSec,
      });
    }

    const allRefs = [...recentHistory, ...activeRefs];

    for (let i = allRefs.length - 1; i >= 0; i--) {
      const h = allRefs[i];
      if (Math.abs(videoSec - h.videoSec) > REPEAT_WINDOW_SEC) continue;

      if ((h.enNorm && h.enNorm === enNorm) || (h.viNorm && h.viNorm === viNorm)) {
        return null;
      }
      if (
        (h.enNorm.length >= 10 && h.enNorm.includes(enNorm)) ||
        (h.viNorm.length >= 10 && h.viNorm.includes(viNorm))
      ) {
        return null;
      }
      if (
        Math.abs(videoSec - h.videoSec) <= 20 &&
        ((h.enNorm && highTokenOverlap(h.enNorm, enNorm)) ||
          (h.viNorm && highTokenOverlap(h.viNorm, viNorm)))
      ) {
        return null;
      }
    }

    // Kiểm tra nối dài ("A" -> "A + B") so với câu đang đọc hoặc 2 câu vừa đọc gần nhất trong 14 giây
    for (let i = allRefs.length - 1; i >= Math.max(0, allRefs.length - 3); i--) {
      const h = allRefs[i];
      if (!h.enNorm || Math.abs(videoSec - h.videoSec) > 14) continue;
      if (enNorm.startsWith(h.enNorm + " ") || (h.viNorm && viNorm.startsWith(h.viNorm + " "))) {
        const sliced = extractExtensionTail(h.enRaw, h.viRaw, en, vi);
        if (sliced !== undefined) return sliced;
      }
    }

    return { en, vi, retranslateTail: false };
  }

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false });
          resolve(res || { ok: false });
        });
      } catch (e) {
        resolve({ ok: false });
      }
    });
  }

  function ensureNativeCaptionsActive() {
    try {
      if (/youtube\.com$/i.test(location.hostname)) {
        const ccBtn = document.querySelector(
          '#movie_player .ytp-subtitles-button[aria-pressed="false"]'
        );
        if (ccBtn && typeof ccBtn.click === "function") {
          ccBtn.click();
        }
      }
    } catch (e) {}
  }

  function pickBestBrowserVietnameseVoice(preferredVoiceId = "Kore") {
    if (typeof speechSynthesis === "undefined" || !speechSynthesis.getVoices) {
      return { voice: null, isNeuralQuality: false };
    }
    const voices = speechSynthesis.getVoices() || [];
    const viVoices = voices.filter(
      (v) =>
        /^vi(-|_|$)/i.test(String(v.lang || "")) || /vietnam/i.test(String(v.name || ""))
    );
    if (!viVoices.length) return { voice: null, isNeuralQuality: false };

    const preferMale = /^(Charon|Puck|Fenrir|NamMinh)$/i.test(String(preferredVoiceId || ""));

    const scoreVoice = (v) => {
      const name = String(v.name || "");
      let s = 40;
      if (/Online\s*\(Natural\)|Neural/i.test(name)) s = 100;
      else if (/Natural/i.test(name)) s = 92;
      else if (/Google/i.test(name) && v.localService === false) s = 82;
      else if (/Linh.*(Enhanced|Premium)/i.test(name)) s = 78;
      else if (v.localService === false) s = 68;

      if (preferMale && /NamMinh|\bMale\b|\bNam\b/i.test(name)) s += 6;
      if (!preferMale && /HoaiMy|\bFemale\b|Linh/i.test(name)) s += 6;
      return s;
    };

    const sorted = [...viVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
    const best = sorted[0];
    return {
      voice: best,
      isNeuralQuality: scoreVoice(best) >= 78,
    };
  }

  // --- Quản lý Audio Ducking ---
  function setVideoVolumeSafe(video, vol) {
    if (!video) return;
    internalVolumeWrite = true;
    try {
      video.volume = clamp(vol, 0, 1);
    } catch (e) {
    } finally {
      setTimeout(() => {
        internalVolumeWrite = false;
      }, 30);
    }
  }

  function engageDucking() {
    clearTimeout(duckRestoreTimer);
    duckRestoreTimer = 0;
    clearInterval(rampInterval);
    rampInterval = 0;

    const video = ME.engine && ME.engine.state && ME.engine.state.video;
    if (!video) return;

    if (!isDucked) {
      userOriginalVolume = clamp(video.volume, 0, 1);
      isDucked = true;
    }
    const targetDuck = Math.min(userOriginalVolume, clamp(C.dubDuckVolume ?? 0.15, 0, 0.8));
    if (Math.abs((Number(video.volume) || 0) - targetDuck) > 0.01) {
      setVideoVolumeSafe(video, targetDuck);
    }
  }

  function scheduleRestoreVolume(immediate = false) {
    clearTimeout(duckRestoreTimer);
    duckRestoreTimer = 0;
    clearInterval(rampInterval);
    rampInterval = 0;

    const doRestore = () => {
      const video = (ME.engine && ME.engine.state && ME.engine.state.video) || trackedVideo;
      if (!isDucked || !video) {
        isDucked = false;
        return;
      }
      if (immediate) {
        setVideoVolumeSafe(video, userOriginalVolume);
        isDucked = false;
        return;
      }
      let step = 0;
      const startVol = Number(video.volume) || 0;
      const diff = userOriginalVolume - startVol;
      if (Math.abs(diff) < 0.02) {
        setVideoVolumeSafe(video, userOriginalVolume);
        isDucked = false;
        return;
      }
      rampInterval = setInterval(() => {
        step++;
        if (speakingNow || !video) {
          clearInterval(rampInterval);
          rampInterval = 0;
          return;
        }
        if (step >= 4) {
          clearInterval(rampInterval);
          rampInterval = 0;
          setVideoVolumeSafe(video, userOriginalVolume);
          isDucked = false;
        } else {
          setVideoVolumeSafe(video, startVol + (diff * step) / 4);
        }
      }, 45);
    };

    if (immediate) {
      doRestore();
    } else {
      duckRestoreTimer = setTimeout(doRestore, DUCK_HOLD_MS);
    }
  }

  function revokeActiveObjectUrl() {
    if (activeObjectUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
      try {
        URL.revokeObjectURL(activeObjectUrl);
      } catch (e) {}
    }
    activeObjectUrl = "";
  }

  function stopAllPlayback(restoreImmediate = true) {
    sessionToken++;
    queue.length = 0;
    speakingNow = false;
    currentSpokenEn = "";
    currentSpokenVi = "";

    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.src = "";
      } catch (e) {}
      activeAudio = null;
    }
    revokeActiveObjectUrl();
    try {
      if (typeof speechSynthesis !== "undefined" && speechSynthesis.cancel) {
        speechSynthesis.cancel();
      }
    } catch (e) {}

    scheduleRestoreVolume(restoreImmediate);
  }

  function resolveSentenceTiming(sentenceEn) {
    const video = ME.engine && ME.engine.state && ME.engine.state.video;
    const vt = video ? Number(video.currentTime) || 0 : 0;
    const timeline = ME.engine && ME.engine.getTimeline ? ME.engine.getTimeline() : [];

    if (Array.isArray(timeline) && timeline.length) {
      let idx = timeline.findIndex((g) => g.text === sentenceEn);
      if (idx < 0) {
        idx = timeline.findIndex(
          (g) => g.text.includes(sentenceEn) || sentenceEn.includes(g.text)
        );
      }
      if (idx >= 0) {
        const cur = timeline[idx];
        const next = timeline[idx + 1];
        const endSec = Math.max(cur.end, cur.start + 1.4);
        const nextStartSec = next
          ? Math.min(endSec + 2.8, Math.max(cur.end, next.start))
          : endSec + 2.2;
        return { startSec: cur.start, endSec, nextStartSec };
      }
    }

    const words = String(sentenceEn || "").split(/\s+/).filter(Boolean).length;
    const estSpan = Math.max(1.8, words / 2.8);
    return {
      startSec: vt,
      endSec: vt + estSpan,
      nextStartSec: vt + estSpan + 0.35,
    };
  }

  function computeLiveRemainingWindowSec(item) {
    const video = ME.engine && ME.engine.state && ME.engine.state.video;
    const vt = video ? Number(video.currentTime) || 0 : item.startSec;
    const vRate = video ? clamp(video.playbackRate || 1, 0.5, 2.5) : 1;
    const remainVideoSec = Math.max(1.1, item.nextStartSec - vt);
    return remainVideoSec / vRate;
  }

  function computeOptimalRate(audioDurationSec, liveWindowSec) {
    const video = ME.engine && ME.engine.state && ME.engine.state.video;
    const vRate = video ? clamp(video.playbackRate || 1, 0.5, 2.2) : 1;
    const userRate = clamp(C.dubRate || 1.0, 0.85, 1.4);
    const baseRate = clamp(vRate * userRate * 1.05, 0.85, ABSOLUTE_MAX_AUDIO_RATE);

    let rate = baseRate;
    if (audioDurationSec > 0 && liveWindowSec > 0) {
      const needed = audioDurationSec / liveWindowSec;
      const maxComfort = Math.min(
        ABSOLUTE_MAX_AUDIO_RATE,
        baseRate * MAX_COMFORT_RATE_MULTIPLIER
      );
      if (needed > baseRate) {
        rate = clamp(needed, baseRate, maxComfort);
      }
    }
    if (queue.length >= 1) {
      rate = Math.min(ABSOLUTE_MAX_AUDIO_RATE, rate * 1.12);
    }
    return Math.round(rate * 100) / 100;
  }

  function applyPitchPreservation(audio) {
    if (!audio) return;
    try {
      if ("preservesPitch" in audio) audio.preservesPitch = true;
      if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = true;
      if ("mozPreservesPitch" in audio) audio.mozPreservesPitch = true;
    } catch (e) {}
  }

  function toFastPlayableUrl(dataUrl) {
    revokeActiveObjectUrl();
    if (
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function" ||
      typeof Blob === "undefined" ||
      typeof atob !== "function" ||
      !String(dataUrl || "").startsWith("data:")
    ) {
      return dataUrl;
    }
    try {
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx < 0) return dataUrl;
      const meta = dataUrl.slice(5, commaIdx);
      const mime = meta.split(";")[0] || "audio/wav";
      const bin = atob(dataUrl.slice(commaIdx + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });
      activeObjectUrl = URL.createObjectURL(blob);
      return activeObjectUrl;
    } catch (e) {
      return dataUrl;
    }
  }

  function playViaAudioElement(dataUrl, item, myToken) {
    return new Promise((resolve) => {
      if (myToken !== sessionToken) return resolve(false);
      const audio = new Audio();
      activeAudio = audio;
      applyPitchPreservation(audio);
      audio.volume = clamp(C.dubVolume ?? 1.0, 0.1, 1.0);
      audio.preload = "auto";
      audio.src = toFastPlayableUrl(dataUrl);

      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (activeAudio === audio) activeAudio = null;
        revokeActiveObjectUrl();
        resolve(ok);
      };

      audio.onloadedmetadata = () => {
        if (myToken !== sessionToken) return finish(false);
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        const liveWin = computeLiveRemainingWindowSec(item);
        audio.playbackRate = computeOptimalRate(dur, liveWin);
      };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      engageDucking();
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => finish(false));
      }
    });
  }

  function playViaBrowserSpeech(text, voiceObj, item, myToken) {
    return new Promise((resolve) => {
      if (myToken !== sessionToken || typeof speechSynthesis === "undefined") {
        return resolve(false);
      }
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        if (voiceObj) {
          u.voice = voiceObj;
          u.lang = voiceObj.lang || "vi-VN";
        } else {
          u.lang = "vi-VN";
        }
        const syllables = String(text || "").split(/\s+/).filter(Boolean).length;
        const estDur = syllables / 4.1;
        const liveWin = computeLiveRemainingWindowSec(item);
        u.rate = clamp(computeOptimalRate(estDur, liveWin), 0.85, 1.5);
        u.pitch = 1.0;
        u.volume = clamp(C.dubVolume ?? 1.0, 0.1, 1.0);

        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          resolve(ok);
        };
        u.onend = () => finish(true);
        u.onerror = () => finish(false);

        engageDucking();
        speechSynthesis.speak(u);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function speakSingleItem(item, myToken) {
    if (item.retranslateTail && !item.vi && ME.translator && ME.translator.request) {
      const tailVi = await ME.translator.request(item.en);
      if (myToken !== sessionToken || !tailVi) return;
      const tailNorm = normKey(tailVi);
      if (
        !tailNorm ||
        recentHistory.some(
          (h) =>
            Math.abs(item.startSec - h.videoSec) <= REPEAT_WINDOW_SEC &&
            (h.viNorm === tailNorm || (h.viNorm.length >= 10 && h.viNorm.includes(tailNorm)))
        )
      ) {
        return;
      }
      item.vi = tailVi;
      currentSpokenVi = tailVi;
      recordHistory(item.en, tailVi, item.startSec);
    }

    if (!item.vi) return;

    const providerPref = C.dubVoiceProvider || "auto";
    const voicePref = C.dubVoiceName || "Kore";

    setTimeout(() => pumpAudioPrefetch(), 50);

    if (providerPref === "browser") {
      const { voice } = pickBestBrowserVietnameseVoice(voicePref);
      if (voice) {
        const ok = await playViaBrowserSpeech(item.vi, voice, item, myToken);
        if (ok) return;
      }
      const cloudRes = await sendBg({
        type: "dub-synthesize",
        text: item.vi,
        provider: "cloud",
        lang: C.targetLang || "vi",
      });
      if (myToken !== sessionToken) return;
      if (cloudRes && cloudRes.ok && cloudRes.audioDataUrl) {
        await playViaAudioElement(cloudRes.audioDataUrl, item, myToken);
      }
      return;
    }

    const res = await sendBg({
      type: "dub-synthesize",
      text: item.vi,
      provider: providerPref,
      voice: voicePref,
      lang: C.targetLang || "vi",
      isPrefetch: false,
    });
    if (myToken !== sessionToken) return;

    if (res && res.ok && res.audioDataUrl) {
      const played = await playViaAudioElement(res.audioDataUrl, item, myToken);
      if (played || myToken !== sessionToken) return;
    }

    const { voice, isNeuralQuality } = pickBestBrowserVietnameseVoice(voicePref);
    const speakText = (res && res.cleanedText) || item.vi;
    if (voice && isNeuralQuality) {
      const ok = await playViaBrowserSpeech(speakText, voice, item, myToken);
      if (ok || myToken !== sessionToken) return;
    }

    const fallbackCloud = await sendBg({
      type: "dub-synthesize",
      text: speakText,
      provider: "cloud",
      lang: C.targetLang || "vi",
    });
    if (myToken !== sessionToken) return;
    if (fallbackCloud && fallbackCloud.ok && fallbackCloud.audioDataUrl) {
      const playedCloud = await playViaAudioElement(
        fallbackCloud.audioDataUrl,
        item,
        myToken
      );
      if (playedCloud || myToken !== sessionToken) return;
    }

    if (voice) {
      await playViaBrowserSpeech(speakText, voice, item, myToken);
    }
  }

  async function drainQueue() {
    if (speakingNow) return;
    const video = ME.engine && ME.engine.state && ME.engine.state.video;
    if (!isActive() || !video || video.paused || video.ended) {
      speakingNow = false;
      scheduleRestoreVolume(false);
      return;
    }

    const vt = Number(video.currentTime) || 0;
    while (queue.length > 1 && vt > queue[0].nextStartSec + 0.25) {
      queue.shift();
    }

    const nextItem = queue.shift();
    if (!nextItem) {
      speakingNow = false;
      scheduleRestoreVolume(false);
      return;
    }

    speakingNow = true;
    const myToken = sessionToken;
    currentSpokenEn = nextItem.en;
    currentSpokenVi = nextItem.vi || "";
    if (nextItem.vi) {
      recordHistory(nextItem.en, nextItem.vi, vt);
    }

    try {
      await speakSingleItem(nextItem, myToken);
    } finally {
      if (myToken === sessionToken) {
        speakingNow = false;
        currentSpokenEn = "";
        currentSpokenVi = "";
        if (queue.length > 0) {
          drainQueue();
        } else {
          scheduleRestoreVolume(false);
          pumpAudioPrefetch();
        }
      }
    }
  }

  async function pumpAudioPrefetch() {
    if (prefetchRunning || !isActive() || !ME.engine || !ME.translator) return;
    const providerPref = C.dubVoiceProvider || "auto";
    if (providerPref === "browser") return;

    const video = ME.engine.state && ME.engine.state.video;
    if (!video || video.paused) return;
    const vt = Number(video.currentTime) || 0;
    const timeline = ME.engine.getTimeline ? ME.engine.getTimeline() : [];
    if (!Array.isArray(timeline) || !timeline.length) return;

    const upcoming = timeline
      .filter((g) => g.end > vt && g.start <= vt + 28)
      .slice(0, 5);
    if (!upcoming.length) return;

    prefetchRunning = true;
    const myToken = sessionToken;
    try {
      for (const g of upcoming) {
        if (myToken !== sessionToken || !isActive()) break;
        if (normKey(g.text) === normKey(currentSpokenEn)) continue;
        const vi = ME.translator.peek ? ME.translator.peek(g.text) : null;
        if (!vi || vi === "…") continue;

        const pKey = `${providerPref}|${C.dubVoiceName || "Kore"}|${vi}`;
        if (prefetchedSpeechKeys.has(pKey)) continue;
        prefetchedSpeechKeys.add(pKey);
        if (prefetchedSpeechKeys.size > 100) {
          const oldest = prefetchedSpeechKeys.values().next().value;
          prefetchedSpeechKeys.delete(oldest);
        }

        await sendBg({
          type: "dub-synthesize",
          text: vi,
          provider: providerPref,
          voice: C.dubVoiceName || "Kore",
          lang: C.targetLang || "vi",
          isPrefetch: true,
        });
      }
    } finally {
      prefetchRunning = false;
    }
  }

  function bindToVideo(video) {
    const target = isActive() ? video : null;
    if (trackedVideo === target) return;
    if (videoEventCleanup) {
      videoEventCleanup();
      videoEventCleanup = null;
    }
    trackedVideo = target || null;
    if (!target) return;

    userOriginalVolume = clamp(target.volume, 0, 1);

    const onPause = () => {
      if (speakingNow || queue.length) stopAllPlayback(true);
    };
    const onSeeking = () => {
      // Người dùng tua lại hoặc Loop câu (Alt+R) -> xoá bộ nhớ chống lặp để cho phép đọc lại câu vừa tua tới!
      clearSpokenHistory();
      stopAllPlayback(true);
    };
    const onRateChange = () => {
      if (activeAudio && Number.isFinite(activeAudio.duration) && queue[0]) {
        activeAudio.playbackRate = computeOptimalRate(
          activeAudio.duration,
          computeLiveRemainingWindowSec(queue[0])
        );
      }
    };
    const onVolumeChange = () => {
      if (internalVolumeWrite) return;
      if (!isDucked) {
        userOriginalVolume = clamp(target.volume, 0, 1);
      } else {
        const targetDuck = Math.min(userOriginalVolume, clamp(C.dubDuckVolume ?? 0.15, 0, 0.8));
        if (target.volume > targetDuck + 0.05 && speakingNow) {
          setVideoVolumeSafe(target, targetDuck);
        }
      }
    };
    const onTimeUpdate = () => {
      if (
        isActive() &&
        typeof document !== "undefined" &&
        document.hidden &&
        ME.engine &&
        ME.engine.tickNow
      ) {
        ME.engine.tickNow();
      }
    };

    target.addEventListener("pause", onPause);
    target.addEventListener("ended", onPause);
    target.addEventListener("seeking", onSeeking);
    target.addEventListener("ratechange", onRateChange);
    target.addEventListener("volumechange", onVolumeChange);
    target.addEventListener("timeupdate", onTimeUpdate);

    videoEventCleanup = () => {
      target.removeEventListener("pause", onPause);
      target.removeEventListener("ended", onPause);
      target.removeEventListener("seeking", onSeeking);
      target.removeEventListener("ratechange", onRateChange);
      target.removeEventListener("volumechange", onVolumeChange);
      target.removeEventListener("timeupdate", onTimeUpdate);
    };
  }

  function onEngineStateUpdate(st) {
    bindToVideo(st && st.video);

    if (!isActive() || !st || !st.video || st.video.paused || st.video.ended) {
      if (!isActive() && (speakingNow || isDucked || queue.length)) {
        stopAllPlayback(true);
      }
      return;
    }

    const vt = Number(st.video.currentTime) || 0;
    // Nếu thời gian video lùi lại >= 0.8s (do Loop câu Alt+R hoặc tua nhanh không bắn seeking kịp), xoá lịch sử để đọc lại bình thường
    if (lastVideoTimeSeen >= 0 && vt < lastVideoTimeSeen - 0.8) {
      clearSpokenHistory();
    }
    lastVideoTimeSeen = vt;

    const rawEn = String(st.sentenceText || st.currentText || "").trim();
    const rawVi = String(st.viText || "").trim();

    if (rawEn) {
      engageDucking();
    }

    if (!rawEn || !rawVi || rawVi === "…") {
      pumpAudioPrefetch();
      return;
    }

    // Nếu câu đang chờ cuối hàng đợi chỉ là bản ngắn hơn của câu vừa cập nhật, cập nhật tại chỗ trước khi kiểm tra lịch sử
    if (queue.length > 0) {
      const tail = queue[queue.length - 1];
      if (rawEn.startsWith(tail.en) || tail.en.startsWith(rawEn)) {
        const timing = resolveSentenceTiming(rawEn);
        tail.en = rawEn;
        tail.vi = rawVi;
        tail.endSec = timing.endSec;
        tail.nextStartSec = timing.nextStartSec;
        return;
      }
    }

    const deduped = deduplicateAgainstHistory(rawEn, rawVi, vt);
    if (!deduped) {
      pumpAudioPrefetch();
      return;
    }

    const timing = resolveSentenceTiming(deduped.en);
    if (queue.length >= 2) {
      queue.shift();
    }
    queue.push({
      en: deduped.en,
      vi: deduped.vi,
      retranslateTail: !!deduped.retranslateTail,
      startSec: timing.startSec,
      endSec: timing.endSec,
      nextStartSec: timing.nextStartSec,
    });

    drainQueue();
  }

  async function toggleDubbing() {
    if (!isSupportedSite()) {
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("🎧 Thuyết minh hiện chỉ hỗ trợ trên Coursera, Udemy và YouTube.", 2800);
      }
      return false;
    }
    const next = !C.dubbingEnabled;
    localToggleGuardUntil = Date.now() + 600;
    C.dubbingEnabled = next;
    if (ME.settings && ME.settings.save) {
      ME.settings.save({ dubbingEnabled: next });
    }
    clearSpokenHistory();
    if (!next) {
      stopAllPlayback(true);
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("🔇 Đã tắt Thuyết minh tiếng Việt", 2000);
      }
    } else {
      ensureNativeCaptionsActive();
      if (ME.overlay && ME.overlay.toast) {
        ME.overlay.toast("🎧 Đã bật Thuyết minh tiếng Việt (Alt+V)", 2400);
      }
      if (ME.engine && ME.engine.state) {
        if (ME.engine.state.currentText && !ME.engine.state.viText && ME.engine.retranslateCurrent) {
          ME.engine.retranslateCurrent();
        } else {
          onEngineStateUpdate(ME.engine.state);
        }
      }
    }
    if (ME.overlay && ME.engine) {
      ME.overlay.render(ME.engine.state);
    }
    return next;
  }

  function init() {
    if (initialized) return;
    initialized = true;
    if (!isSupportedSite()) return;

    try {
      if (typeof speechSynthesis !== "undefined" && speechSynthesis.getVoices) {
        speechSynthesis.getVoices();
        if ("onvoiceschanged" in speechSynthesis) {
          speechSynthesis.addEventListener("voiceschanged", () => {
            speechSynthesis.getVoices();
          });
        }
      }
    } catch (e) {}

    if (ME.engine && ME.engine.subscribe) {
      ME.engine.subscribe(onEngineStateUpdate);
    }
    if (ME.settings && ME.settings.subscribe) {
      ME.settings.subscribe((next, meta) => {
        if (Date.now() < localToggleGuardUntil) return;
        const prev = meta && meta.previous;
        if (prev && prev.dubbingEnabled && !next.dubbingEnabled) {
          clearSpokenHistory();
          stopAllPlayback(true);
        } else if (prev && !prev.dubbingEnabled && next.dubbingEnabled && ME.engine) {
          if (!speakingNow && !queue.length) {
            clearSpokenHistory();
            ensureNativeCaptionsActive();
            onEngineStateUpdate(ME.engine.state);
          }
        }
      });
    }
    if (window && window.addEventListener) {
      window.addEventListener("beforeunload", () => stopAllPlayback(true));
    }
  }

  ME.dubbing = {
    init,
    isSupportedSite,
    isActive,
    toggle: toggleDubbing,
    stop: () => stopAllPlayback(true),
    pickBestBrowserVietnameseVoice,
  };
})();
