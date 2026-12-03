// Cài đặt chung. Sửa ở đây nếu muốn đổi cỡ chữ, màu, vị trí...
(() => {
  const ME = (window.MiniEjoy = window.MiniEjoy || {});
  ME.sites = ME.sites || {};
  ME.config = {
    targetLang: "vi",
    viFontSize: "22px",
    viColor: "#ffe27a",
    enFontSize: "20px",
    courseraBottomOffset: 64, // px từ đáy video lên (tránh thanh điều khiển)
    udemyBottomOffset: 80, // px dự phòng khi không tìm thấy element caption
    checkIntervalMs: 100,
    cacheMax: 500,
    prefetchCount: 12, // số cue dịch trước (khi lấy được danh sách cue/VTT)
    prefetchWindowSec: 30, // chỉ dịch trước các cue trong khoảng thời gian này
    captionHintDelayMs: 12000, // chờ bao lâu trước khi nhắc bật CC
    debug: false, // bật true nếu cần log chi tiết trong DevTools
  };

  ME.log = (...args) => {
    if (ME.config.debug) console.log("[MiniEjoy]", ...args);
  };
  ME.warn = (...args) => {
    if (ME.config.debug) console.warn("[MiniEjoy]", ...args);
  };
})();
