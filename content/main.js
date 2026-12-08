// Điểm vào Universal (Phase 10): chạy được trên cả các trang mặc định (Udemy, Coursera, YouTube, Bilibili)
// lẫn bất kỳ trang web/iframe nào người dùng bật thêm ("Bật trên trang này").
(async () => {
  const ME = window.MiniEjoy;
  if (!ME || ME.started) return;
  ME.started = true;

  const version = chrome.runtime.getManifest().version;
  const where = window.top === window ? "top frame" : "iframe";
  console.info(`[Mini Ejoy] v${version} đang chạy trên ${location.hostname} (${where})`);

  try {
    if (ME.settings) {
      try {
        await ME.settings.init();
      } catch (e) {
        console.error("[Mini Ejoy] Không nạp được cài đặt, dùng mặc định:", e);
      }
    }
    if (ME.detectors && ME.detectors.savedRule && ME.detectors.savedRule.init) {
      try {
        await ME.detectors.savedRule.init();
      } catch (e) {}
    }

    // Khởi động với Universal Detector (tự thử: quy tắc lưu -> preset -> textTracks -> VTT -> heuristic -> file .srt/.vtt)
    ME.engine.start();
    const activeAdapter = ME.universalAdapter || Object.values(ME.sites || {})[0];
    if (ME.transcriptPanel) ME.transcriptPanel.init(activeAdapter);
    if (ME.aiModal) ME.aiModal.init(activeAdapter);
    ME.playerControls.init({ onToggle: () => ME.engine.toggle() });
    if (ME.dubbing && ME.dubbing.init) ME.dubbing.init();
    ME.wordPopup.init(activeAdapter);
  } catch (e) {
    console.error("[Mini Ejoy] Khởi động thất bại:", e);
  }
})();
