// Điểm vào: nhận diện trang đang mở (Udemy/Coursera) rồi khởi động các phần.
(async () => {
  const ME = window.MiniEjoy;
  if (!ME || ME.started) return;
  ME.started = true;

  const adapter = Object.values(ME.sites).find((s) => s.match(location.hostname));
  if (!adapter) return;

  const version = chrome.runtime.getManifest().version;
  const where = window.top === window ? "top frame" : "iframe";
  console.info(`[Mini Ejoy] v${version} đang chạy trên ${location.hostname} (${where})`);

  try {
    // Nạp cài đặt trước để overlay/engine dùng đúng cỡ chữ, màu, vị trí ngay từ đầu.
    if (ME.settings) {
      try {
        await ME.settings.init();
      } catch (e) {
        console.error("[Mini Ejoy] Không nạp được cài đặt, dùng mặc định:", e);
      }
    }
    ME.engine.start(adapter);
    if (ME.transcriptPanel) ME.transcriptPanel.init(adapter);
    if (ME.aiModal) ME.aiModal.init(adapter);
    ME.playerControls.init({ onToggle: () => ME.engine.toggle() });
    ME.wordPopup.init(adapter);
  } catch (e) {
    console.error("[Mini Ejoy] Khởi động thất bại:", e);
  }
})();
