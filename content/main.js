// Điểm vào: nhận diện trang đang mở (Udemy/Coursera) rồi khởi động các phần.
(() => {
  const ME = window.MiniEjoy;
  if (!ME || ME.started) return;
  ME.started = true;

  const adapter = Object.values(ME.sites).find((s) => s.match(location.hostname));
  if (!adapter) return;

  const version = chrome.runtime.getManifest().version;
  const where = window.top === window ? "top frame" : "iframe";
  console.info(`[Mini Ejoy] v${version} đang chạy trên ${location.hostname} (${where})`);

  try {
    ME.engine.start(adapter);
    ME.playerControls.init({ onToggle: () => ME.engine.toggle() });
    ME.wordPopup.init();
  } catch (e) {
    console.error("[Mini Ejoy] Khởi động thất bại:", e);
  }
})();
