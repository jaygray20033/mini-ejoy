// Công cụ "📋 Sao chép báo cáo trang" đã làm sạch thông tin nhạy cảm + Bảng Debug nổi (Phase 10C).
// - Tự gom thông tin chẩn đoán: URL đã xoá token, <video>, textTracks, <track>, ứng viên DOM,
//   số iframe, và kết quả từng bước của chuỗi Universal Detector.
// - Làm sạch nghiêm ngặt: xoá query có chữ ký/token (expiry, hmac, sig, token, key, jwt...),
//   ẩn email, cắt ngắn HTML để an toàn tuyệt đối khi dán vào chat hỗ trợ.
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});

  const SENSITIVE_PARAM_RE =
    /^(?:token|access_token|id_token|refresh_token|auth|authorization|sig|signature|hmac|hash|expiry|expires|exp|key|key-pair-id|api_key|apikey|jwt|hdnts|policy|session|sessionid|sid|uid|userid|email|user|pass|password|secret|nonce|x-amz-[a-z0-9-]+|awsaccesskeyid|googleaccessid)$/i;

  const LONG_SECRET_VALUE_RE = /^[A-Za-z0-9+/_=.-]{28,}$/;
  const EMAIL_TEST_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  const EMAIL_GLOBAL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  let hudHost = null;
  let hudBody = null;
  let hudTimer = 0;
  let hudVisible = false;

  // Làm sạch URL: xoá user/pass, ẩn các tham số chữ ký/token và chuỗi bí mật dài.
  function sanitizeUrl(rawUrl) {
    const str = String(rawUrl || "").trim();
    if (!str) return "";
    if (str.startsWith("blob:")) return "blob:[local-media]";
    if (str.startsWith("data:")) return "data:[inline]";

    try {
      const u = new URL(str, location.href);
      u.username = "";
      u.password = "";
      u.hash = "";
      for (const [k, v] of [...u.searchParams.entries()]) {
        if (SENSITIVE_PARAM_RE.test(k) || LONG_SECRET_VALUE_RE.test(v)) {
          u.searchParams.set(k, "[REDACTED]");
        } else if (EMAIL_TEST_RE.test(v)) {
          u.searchParams.set(k, "[EMAIL_REDACTED]");
        }
      }
      return u.toString().replace(/%5B([A-Z_]*REDACTED)%5D/g, "[$1]");
    } catch (e) {
      return str
        .replace(EMAIL_GLOBAL_RE, "[EMAIL_REDACTED]")
        .replace(
          /([?&](?:token|access_token|auth|sig|signature|hmac|expiry|expires|exp|key|api_key|jwt|hdnts|policy|session|uid|pass|password|secret)=)[^&#]*/gi,
          "$1[REDACTED]"
        )
        .replace(/([?&][^=&]{1,32}=)[^&#]{24,}/g, "$1[REDACTED]")
        .slice(0, 260);
    }
  }

  function sanitizeTextSnippet(raw, maxLen = 160) {
    return String(raw || "")
      .replace(EMAIL_GLOBAL_RE, "[EMAIL_REDACTED]")
      .replace(/(?:Bearer\s+)?[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, "[JWT_REDACTED]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function sanitizeElementSummary(el) {
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();
    const id = el.id ? sanitizeTextSnippet(el.id, 48) : "";
    const cls =
      typeof el.className === "string"
        ? sanitizeTextSnippet(el.className, 90)
        : "";
    const dataPurpose = el.getAttribute ? el.getAttribute("data-purpose") || "" : "";
    const dataTestId = el.getAttribute ? el.getAttribute("data-testid") || "" : "";
    const lang = el.getAttribute ? el.getAttribute("lang") || "" : "";
    const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const rect = r
      ? `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`
      : "";
    const sample = sanitizeTextSnippet(el.innerText || el.textContent || "", 90);
    return {
      tag,
      id: id || undefined,
      class: cls || undefined,
      dataPurpose: dataPurpose || undefined,
      dataTestId: dataTestId || undefined,
      lang: lang || undefined,
      rect,
      sample,
    };
  }

  function buildPageReport() {
    const manifestVer =
      typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest
        ? chrome.runtime.getManifest().version
        : "unknown";

    const videos = [...document.querySelectorAll("video")].map((v, idx) => {
      const r = v.getBoundingClientRect ? v.getBoundingClientRect() : {};
      const tracks = v.textTracks
        ? [...v.textTracks].map((t) => ({
            kind: t.kind,
            language: t.language,
            label: sanitizeTextSnippet(t.label, 40),
            mode: t.mode,
            cuesCount: t.cues ? t.cues.length : null,
            activeCount: t.activeCues ? t.activeCues.length : null,
          }))
        : [];
      const trackTags = [...v.querySelectorAll("track")].map((tr) => ({
        kind: tr.getAttribute("kind") || "",
        srclang: tr.getAttribute("srclang") || "",
        label: sanitizeTextSnippet(tr.getAttribute("label") || "", 40),
        src: sanitizeUrl(tr.src || tr.getAttribute("src") || ""),
      }));
      return {
        index: idx,
        rect: `${Math.round(r.width || v.clientWidth || 0)}x${Math.round(r.height || v.clientHeight || 0)}`,
        readyState: v.readyState,
        paused: v.paused,
        currentTime: Math.round((Number(v.currentTime) || 0) * 10) / 10,
        duration: Number.isFinite(v.duration) ? Math.round(v.duration) : "live/unknown",
        src: sanitizeUrl(v.currentSrc || v.src || ""),
        textTracks: tracks,
        trackElements: trackTags,
      };
    });

    const captionNodes = [
      ...document.querySelectorAll(
        '[class*="caption" i], [class*="subtitle" i], [id*="caption" i], [id*="subtitle" i], [data-purpose*="caption" i], [data-testid*="subtitle" i], [data-testid*="caption" i]'
      ),
    ]
      .filter((el) => !el.closest || !el.closest("[data-mini-ejoy-host]"))
      .slice(0, 12)
      .map(sanitizeElementSummary)
      .filter(Boolean);

    const iframes = [...document.querySelectorAll("iframe")].slice(0, 10).map((f) => ({
      src: sanitizeUrl(f.src || f.getAttribute("src") || ""),
      rect: f.getBoundingClientRect
        ? `${Math.round(f.getBoundingClientRect().width)}x${Math.round(f.getBoundingClientRect().height)}`
        : "",
    }));

    const diag =
      ME.engine && ME.engine.getDiagnostics ? ME.engine.getDiagnostics() : {};

    return {
      miniEjoyVersion: manifestVer,
      timestamp: new Date().toISOString(),
      frame: window.top === window ? "top" : "iframe",
      pageUrl: sanitizeUrl(location.href),
      hostname: location.hostname,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      settings: {
        sourceLang: ME.config && ME.config.sourceLang,
        targetLang: ME.config && ME.config.targetLang,
        engine: ME.config && ME.config.translateEngine,
        showOriginal: ME.config && ME.config.showOriginal,
        hideNativeCaptions: ME.config && ME.config.hideNativeCaptions,
      },
      detectorDiagnostics: diag,
      videoCount: videos.length,
      videos,
      captionDomCandidates: captionNodes,
      iframeCount: document.querySelectorAll("iframe").length,
      iframes,
    };
  }

  async function copyPageReport() {
    const report = buildPageReport();
    const json = JSON.stringify(report, null, 2);
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(json);
        copied = true;
      }
    } catch (e) {}

    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = json;
        ta.style.cssText = "position:fixed;left:-9999px;top:0;";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        ta.remove();
      } catch (e) {}
    }

    if (ME.overlay && ME.overlay.toast) {
      ME.overlay.toast(
        copied
          ? "📋 Đã sao chép báo cáo chẩn đoán trang (đã lọc sạch token)!"
          : "⚠️ Trình duyệt chặn clipboard — hãy thử bấm từ trang đang mở.",
        3200
      );
    }
    return { ok: copied, report, json };
  }

  // Bảng Debug nổi tuỳ chọn trên trang (10C): hiển thị detector đang dùng, frame, ngôn ngữ, câu & độ trễ dịch.
  function renderHud() {
    if (!hudVisible || !hudBody) return;
    const d = (ME.engine && ME.engine.getDiagnostics && ME.engine.getDiagnostics()) || {};
    const frameLabel = window.top === window ? "top" : "iframe";
    hudBody.textContent =
      `Detector : ${d.activeDetector || "(chưa khớp)"}\n` +
      `Frame    : ${frameLabel} (${location.hostname})\n` +
      `Lang     : ${d.detectedLang || d.sourceLang || "auto"} -> ${d.targetLang || "vi"}\n` +
      `Latency  : ${d.lastLatencyMs != null ? d.lastLatencyMs + " ms" : "—"}\n` +
      `Cue      : ${sanitizeTextSnippet(d.currentText || "(trống)", 72)}`;
  }

  function toggleDebugHud(force) {
    hudVisible = force === undefined ? !hudVisible : !!force;
    if (!hudVisible) {
      clearInterval(hudTimer);
      hudTimer = 0;
      if (hudHost) hudHost.style.display = "none";
      return false;
    }
    if (!hudHost && document.body) {
      hudHost = document.createElement("div");
      hudHost.setAttribute("data-mini-ejoy-host", "debug-hud");
      hudHost.style.cssText =
        "all:initial;position:fixed;top:12px;right:12px;z-index:2147483646;";
      const sh = hudHost.attachShadow({ mode: "open" });
      sh.innerHTML = `
        <style>
          .hud{background:rgba(16,19,32,.9);color:#e2e8f0;border:1px solid rgba(139,116,255,.5);
            border-radius:9px;padding:8px 11px;font:11.5px/1.45 Consolas,monospace;
            min-width:250px;max-width:340px;box-shadow:0 8px 20px rgba(0,0,0,.4);}
          .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;
            font:700 11.5px system-ui,sans-serif;color:#c4b5fd;}
          .x{border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:13px;padding:0 4px;}
          pre{margin:0;white-space:pre-wrap;word-break:break-word;}
        </style>
        <div class="hud">
          <div class="top"><span>🩺 Mini Ejoy Debug</span><button class="x" type="button">✕</button></div>
          <pre class="body"></pre>
        </div>`;
      hudBody = sh.querySelector(".body");
      sh.querySelector(".x").addEventListener("click", () => toggleDebugHud(false));
      document.body.appendChild(hudHost);
    }
    if (hudHost) hudHost.style.display = "block";
    renderHud();
    clearInterval(hudTimer);
    hudTimer = setInterval(renderHud, 400);
    return true;
  }

  ME.report = {
    sanitizeUrl,
    sanitizeTextSnippet,
    buildPageReport,
    copyPageReport,
    toggleDebugHud,
    isHudOpen: () => hudVisible,
  };
})();
