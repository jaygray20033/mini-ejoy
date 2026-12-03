// Điểm vào: nhận diện trang đang mở (Udemy/Coursera) rồi khởi động các phần.
(() => {
  const ME = window.MiniEjoy;
  if (ME.started) return;
  ME.started = true;

  const adapter = Object.values(ME.sites).find((s) => s.match(location.hostname));
  if (!adapter) return;

  ME.engine.start(adapter);
  ME.playerControls.init({ onToggle: () => ME.engine.toggle() });
  ME.wordPopup.init();
})();
