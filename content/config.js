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
    checkIntervalMs: 100,
    cacheMax: 500,
  };
})();
