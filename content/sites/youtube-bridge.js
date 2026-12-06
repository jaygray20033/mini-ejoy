// Cầu nối chạy ở MAIN world ngay từ document_start trên YouTube:
// 1) Bắt thụ động (read-only, 0 request thừa) gói phản hồi /api/timedtext mà chính player YouTube tải về
//    (đã có sẵn chữ ký &pot= Proof-of-Origin Token nên thành công 100%, kể cả phụ đề tự động ASR).
// 2) Đồng thời đọc danh sách captionTracks từ #movie_player làm nguồn dự phòng.
(() => {
  if (window.__miniEjoyYtBridgeLoaded) return;
  window.__miniEjoyYtBridgeLoaded = true;

  const TIMEDTEXT_EVENT = "mini-ejoy-yt-timedtext";
  let lastTrackSig = "";

  function publishTimedText(url, body) {
    if (!url || !body || typeof body !== "string" || body.length < 10) return;
    try {
      const u = new URL(url, location.origin);
      const videoId = u.searchParams.get("v") || new URLSearchParams(location.search).get("v") || "";
      const lang = u.searchParams.get("lang") || "";
      const tlang = u.searchParams.get("tlang") || "";
      // Bỏ qua nếu đây là bản tự dịch máy của riêng YouTube sang ngôn ngữ khác
      if (tlang) return;
      const fmt = u.searchParams.get("fmt") || "";
      const kind = u.searchParams.get("kind") || "";

      const payload = { videoId, lang, fmt, kind, body, ts: Date.now() };

      // Lưu bản mới nhất trên documentElement để content script khởi động trễ hơn vẫn đọc được ngay!
      try {
        document.documentElement.setAttribute(
          "data-mini-ejoy-yt-sub-cache",
          JSON.stringify(payload)
        );
      } catch (e) {}

      window.dispatchEvent(new CustomEvent(TIMEDTEXT_EVENT, { detail: payload }));
    } catch (e) {
      /* bỏ qua an toàn */
    }
  }

  // 1) Hook thụ động window.fetch cho /api/timedtext
  if (typeof window.fetch === "function") {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      const req = args[0];
      const url = typeof req === "string" ? req : (req && req.url) || "";
      const p = origFetch.apply(this, args);
      if (url && url.includes("/api/timedtext")) {
        p.then((resp) => {
          if (resp && resp.ok && typeof resp.clone === "function") {
            resp
              .clone()
              .text()
              .then((txt) => publishTimedText(url, txt))
              .catch(() => {});
          }
        }).catch(() => {});
      }
      return p;
    };
  }

  // 2) Hook thụ động XMLHttpRequest cho /api/timedtext (YouTube desktop player dùng XHR là chính!)
  if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try {
        this.__miniEjoyUrl = typeof url === "string" ? url : url ? String(url) : "";
      } catch (e) {}
      return origOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function (...args) {
      try {
        if (this.__miniEjoyUrl && this.__miniEjoyUrl.includes("/api/timedtext")) {
          this.addEventListener(
            "load",
            function () {
              try {
                if (this.status === 200 && typeof this.responseText === "string" && this.responseText) {
                  publishTimedText(this.__miniEjoyUrl, this.responseText);
                }
              } catch (e) {}
            },
            { once: true }
          );
        }
      } catch (e) {}
      return origSend.apply(this, args);
    };
  }

  // 3) Trích xuất danh sách captionTracks dự phòng từ #movie_player
  function extractTracks() {
    try {
      const player = document.getElementById("movie_player");
      if (!player) return;

      let resp = null;
      if (typeof player.getPlayerResponse === "function") {
        resp = player.getPlayerResponse();
      }
      if (!resp && window.ytInitialPlayerResponse) {
        resp = window.ytInitialPlayerResponse;
      }
      if (!resp || typeof resp !== "object") return;

      const videoId =
        (resp.videoDetails && resp.videoDetails.videoId) ||
        new URLSearchParams(location.search).get("v") ||
        "";
      const rawTracks =
        resp.captions &&
        resp.captions.playerCaptionsTracklistRenderer &&
        Array.isArray(resp.captions.playerCaptionsTracklistRenderer.captionTracks)
          ? resp.captions.playerCaptionsTracklistRenderer.captionTracks
          : [];

      const tracks = rawTracks
        .filter((t) => t && typeof t.baseUrl === "string" && t.baseUrl.startsWith("http"))
        .map((t) => ({
          baseUrl: t.baseUrl,
          languageCode: String(t.languageCode || ""),
          kind: String(t.kind || ""),
          vssId: String(t.vssId || ""),
        }));

      const payload = JSON.stringify({ videoId, tracks });
      if (payload !== lastTrackSig) {
        lastTrackSig = payload;
        player.setAttribute("data-mini-ejoy-yt-tracks", payload);
      }
    } catch (e) {}
  }

  document.addEventListener("yt-navigate-finish", () => setTimeout(extractTracks, 150));
  document.addEventListener("yt-player-updated", () => setTimeout(extractTracks, 150));
  window.addEventListener("DOMContentLoaded", extractTracks, { once: true });
  setInterval(extractTracks, 3000);
})();
