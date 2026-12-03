// Động cơ chính: theo dõi câu phụ đề hiện tại -> dịch -> báo overlay vẽ.
(() => {
  const ME = window.MiniEjoy;
  const state = { enabled: true, currentText: "", viText: "" };
  let adapter, lastCheck = 0;

  async function translate(text) {
    const hit = ME.cache.get(text);
    if (hit) return hit;
    try {
      const res = await chrome.runtime.sendMessage({
        type: "translate", text, to: ME.config.targetLang,
      });
      if (res && res.ok) {
        ME.cache.set(text, res.text);
        return res.text;
      }
    } catch (e) {
      /* extension vừa được tải lại: F5 trang là hết */
    }
    return null;
  }

  async function onNewText(text) {
    state.currentText = text;
    if (!text) {
      state.viText = "";
      ME.overlay.render(state);
      return;
    }
    const cached = ME.cache.get(text);
    if (cached) {
      state.viText = cached;
      ME.overlay.render(state);
      return;
    }
    state.viText = "…";
    ME.overlay.render(state);
    const t = await translate(text);
    if (state.currentText !== text) return; // câu đã đổi trong lúc chờ dịch
    state.viText = t || "(không dịch được)";
    ME.overlay.render(state);
  }

  function tick(now) {
    if (now - lastCheck > ME.config.checkIntervalMs) {
      lastCheck = now;
      const text = adapter.getText(state);
      if (text !== state.currentText) onNewText(text);
    }
    ME.overlay.position();
    requestAnimationFrame(tick);
  }

  function toggle() {
    state.enabled = !state.enabled;
    if (adapter.onToggle) adapter.onToggle(state.enabled);
    state.currentText = ""; // ép đọc lại câu hiện tại ở lần kiểm tra kế tiếp
    state.viText = "";
    ME.overlay.render(state);
  }

  function start(a) {
    adapter = a;
    ME.overlay.init(adapter);
    requestAnimationFrame(tick);
  }

  ME.engine = { start, toggle, state };
})();
