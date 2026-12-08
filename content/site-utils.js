// Hàm dùng chung cho các adapter Udemy/Coursera.
// Chỉ phụ thuộc DOM, không gọi mạng.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  function cleanCue(text) {
    const raw = String(text || "");
    if (!raw) return "";
    // Fast-path: đa số cue DOM không có thẻ HTML hay thực thể '&' -> bỏ qua DOMParser để nhẹ main thread.
    if (!/[<&]/.test(raw)) {
      return raw.replace(/\s+/g, " ").trim();
    }
    try {
      const doc = new DOMParser().parseFromString(raw.replace(/<br\s*\/?>/gi, " "), "text/html");
      return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }
  }

  // Chuẩn hoá trước khi hiển thị/dịch: bỏ thẻ HTML, [Music], ♪, gộp khoảng trắng.
  function normalizeCue(text) {
    return cleanCue(text)
      .replace(
        /[[(]\s*(music|applause|laughter|inaudible|silence|sound effect|background noise)\s*[\])]/gi,
        " "
      )
      .replace(/[♪♫♬♩]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Trang có thể có nhiều <video> (preview, quảng cáo...). Ưu tiên video đang hiển thị to nhất.
  function findVideo() {
    const videos = [...document.querySelectorAll("video")];
    if (!videos.length) return null;
    const visible = videos
      .map((v) => ({ v, area: (v.clientWidth || 0) * (v.clientHeight || 0) }))
      .filter((x) => x.area > 0)
      .sort((a, b) => b.area - a.area);
    return (visible[0] && visible[0].v) || videos[0];
  }

  function trackLanguage(t) {
    return String((t && t.language) || "").toLowerCase();
  }

  // Chọn track phụ đề theo ngôn ngữ nguồn cài đặt (mặc định 'en'; hỗ trợ 'ja', 'zh', 'ko', 'auto'...).
  function pickTrack(video, desiredSource, targetLang) {
    const v = video || findVideo();
    if (!v || !v.textTracks) return null;
    const src =
      desiredSource ||
      (ME.detectors &&
        ME.detectors.savedRule &&
        ME.detectors.savedRule.getSourceLangOverride &&
        ME.detectors.savedRule.getSourceLangOverride()) ||
      (ME.config && ME.config.sourceLang) ||
      "en";
    const tgt = targetLang || (ME.config && ME.config.targetLang) || "vi";

    if (window.MiniEjoyLangs && window.MiniEjoyLangs.pickBestTrack) {
      return window.MiniEjoyLangs.pickBestTrack(v.textTracks, src, tgt);
    }

    const tracks = [...v.textTracks].filter((t) => t.kind !== "metadata");
    const english = tracks.filter((t) => /^en/i.test(trackLanguage(t)));
    return (
      english.find(
        (t) => t.kind === "captions" && !/auto|machine|generated/i.test(String(t.label || ""))
      ) ||
      english.find((t) => !/auto|machine|generated/i.test(String(t.label || ""))) ||
      english[0] ||
      tracks.find((t) => /english/i.test(String(t.label || ""))) ||
      null
    );
  }

  function pickEnglishTrack(video) {
    return pickTrack(video);
  }

  function activeTrackCues(track) {
    if (!track || !track.activeCues || !track.activeCues.length) return [];
    const rawCues = [...track.activeCues]
      .map((c) => ({
        start: Number(c && c.startTime) || 0,
        end: Number(c && c.endTime) || 0,
        text: cleanCue(c && c.text),
      }))
      .filter((c) => c.text);
    if (!rawCues.length) return [];

    // Khi 2 cue VTT chồng lấp thời gian (cue cũ chưa hết hạn nhưng cue mới đã bắt đầu, rất phổ biến trên Coursera/Udemy),
    // chỉ lấy nhóm cue có startTime mới nhất để không phát chuỗi ghép "Cue1 + Cue2" rồi lại phát "Cue2" lần nữa!
    let maxStart = rawCues[0].start;
    for (let i = 1; i < rawCues.length; i++) {
      if (rawCues[i].start > maxStart) maxStart = rawCues[i].start;
    }
    const newest = rawCues.filter((c) => Math.abs(c.start - maxStart) <= 0.08);

    const deduped = [];
    for (const c of newest) {
      const prev = deduped[deduped.length - 1];
      if (prev) {
        const pLow = prev.toLowerCase();
        const cLow = c.text.toLowerCase();
        if (cLow === pLow || pLow.endsWith(" " + cLow)) continue;
        if (cLow.startsWith(pLow + " ")) {
          deduped[deduped.length - 1] = c.text;
          continue;
        }
      }
      deduped.push(c.text);
    }
    return deduped;
  }

  function allTrackCues(track) {
    if (!track || !track.cues) return [];
    return [...track.cues]
      .map((c) => ({
        start: Number(c.startTime) || 0,
        end: Number(c.endTime) || 0,
        text: cleanCue(c.text),
      }))
      .filter((c) => c.text);
  }

  function videoKey(video) {
    if (!video) return "";
    return String(video.currentSrc || video.src || "");
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  function firstText(selectors) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        const t = el && (el.textContent || "").replace(/\s+/g, " ").trim();
        if (t) return t;
      } catch (e) {
        /* bỏ qua selector lỗi */
      }
    }
    return "";
  }

  // Lấy ngữ cảnh trang (tên khoá học, tên bài giảng, mã phạm vi khoá học) phục vụ Gemini & Glossary.
  function getPageContext() {
    const host = String(location.hostname || "").toLowerCase();
    const pathname = String(location.pathname || "");
    const docTitle = String((document && document.title) || "")
      .replace(/\s+/g, " ")
      .trim();

    let courseTitle = "";
    let lectureTitle = "";
    let courseScope = host;

    if (/(^|\.)(udemy|udemybusiness)\.com$/.test(host)) {
      const m = pathname.match(/\/course\/([^/?#]+)/i);
      courseScope = m ? `udemy:${m[1].toLowerCase()}` : "udemy";
      courseTitle =
        firstText(['[data-purpose="course-header-title"]', "header h1"]) ||
        docTitle.replace(/\s*\|\s*Udemy.*$/i, "");
      lectureTitle = firstText([
        '[aria-current="true"] [data-purpose="item-title"]',
        '[data-purpose="curriculum-item-viewer-content"] h1',
      ]);
    } else if (/(^|\.)coursera\.org$/.test(host)) {
      const m = pathname.match(/\/learn\/([^/?#]+)/i);
      courseScope = m ? `coursera:${m[1].toLowerCase()}` : "coursera";
      lectureTitle = firstText(["h1", '[data-testid="item-name"]']);
      courseTitle = docTitle
        .replace(/\s*[|-]\s*Coursera.*$/i, "")
        .replace(lectureTitle, "")
        .replace(/^[|\s-]+|[|\s-]+$/g, "");
      if (!courseTitle) courseTitle = m ? m[1].replace(/-/g, " ") : "Coursera";
    } else if (/(^|\.)youtube\.com$/.test(host)) {
      courseScope = "youtube";
      lectureTitle =
        firstText(["ytd-watch-metadata h1 yt-formatted-string", "ytd-watch-metadata h1", "#title h1"]) ||
        docTitle.replace(/\s*-\s*YouTube$/i, "");
      courseTitle = firstText(["ytd-channel-name a", "#channel-name a"]) || "YouTube";
    } else {
      lectureTitle = firstText(["h1"]) || docTitle;
    }

    return {
      courseTitle: courseTitle.slice(0, 140),
      lectureTitle: lectureTitle.slice(0, 160),
      courseScope,
    };
  }

  ME.util = {
    cleanCue,
    normalizeCue,
    findVideo,
    pickTrack,
    pickEnglishTrack,
    activeTrackCues,
    allTrackCues,
    videoKey,
    isTypingTarget,
    getPageContext,
  };
})();
