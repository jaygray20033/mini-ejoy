# Mini Ejoy

Extension Chrome (dùng cá nhân) hiển thị **phụ đề song ngữ Anh–Việt** trên Udemy và Coursera.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học → **F5** → bật phụ đề tiếng Anh (CC) của player.

> Nếu đang dùng extension **Ejoy thật** trên Coursera, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Sử dụng

- **Alt + T**: bật/tắt phụ đề tiếng Việt.
- Udemy: extension thêm dòng tiếng Việt (vàng) phía trên phụ đề tiếng Anh có sẵn của Udemy.
- Coursera: extension tự vẽ cả dòng Anh (trắng) và Việt (vàng) ở đáy video.
- Sau ~12 giây video chạy mà chưa thấy phụ đề, extension hiện nhắc bật CC.
- Hoạt động cả khi fullscreen (overlay tự chuyển vào phần tử fullscreen).

## Quy trình dev

Không cần Node.js/bundler — extension chạy JS thuần.

1. Sửa file trong `content/`, `lib/`, `background/`…
2. Vào `chrome://extensions` → bấm nút **⟳** ở Mini Ejoy.
3. **F5** trang khoá học (content script cũ không tự thay).
4. Debug: DevTools → Console. Bật log chi tiết bằng cách đặt `debug: true` trong `content/config.js`.

## Cấu trúc

```
manifest.json                 # Manifest V3
background/service-worker.js  # dịch, tra từ, fetch VTT (tránh CORS)
content/
  config.js                   # cài đặt chung + log
  main.js                     # điểm vào
  site-utils.js               # helper dùng chung (clean cue, tìm video, chọn track)
  sites/udemy.js              # adapter Udemy (đọc phụ đề bằng DOM)
  sites/coursera.js           # adapter Coursera (textTracks + VTT fallback)
  subtitle-engine.js          # vòng đời video/SPA, lấy cue, nhắc CC
  translator.js               # hàng đợi dịch + prefetch
  overlay.js                  # overlay Shadow DOM + toast
  player-controls.js          # phím tắt
  word-popup.js               # (Phase 4)
lib/
  translate.js                # Google gtx + MyMemory fallback + cooldown
  dictionary.js               # Free Dictionary API
  cache.js                    # cache bản dịch trong trang
  vtt-parser.js               # parse VTT/SRT
popup/ options/ vocab/ icons/
```

## Trạng thái

Đã xong Phase 0–2 (code): khung MV3, lấy phụ đề Udemy/Coursera, dịch + overlay song ngữ, xử lý SPA/fullscreen, dịch trước cue, nhắc bật CC.
Đang chờ test thật trên Udemy/Coursera. Kế hoạch đầy đủ: `docs/todo.md`.
