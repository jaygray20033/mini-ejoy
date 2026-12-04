document.getElementById("ver").textContent = chrome.runtime.getManifest().version;

chrome.runtime.sendMessage({ type: "vocab-keys" }, (res) => {
  if (chrome.runtime.lastError || !res || !res.ok) return;
  document.getElementById("vocabCount").textContent = String(res.count || 0);
});

document.getElementById("openVocab").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("vocab/vocab.html") });
  window.close();
});

document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
