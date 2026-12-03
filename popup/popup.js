document.getElementById("ver").textContent = chrome.runtime.getManifest().version;

document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
