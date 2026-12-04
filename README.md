# Mini Ejoy

Extension Chrome (dùng cá nhân) hiển thị **phụ đề song ngữ Anh–Việt** trên Udemy, Coursera và YouTube.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học → **F5** → bật phụ đề tiếng Anh (CC) của player.

> Nếu đang dùng extension **Ejoy thật** trên Coursera, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Sử dụng

- **Alt + T**: bật/tắt phụ đề của extension (khi tắt, phụ đề gốc của trang hiện lại).
- Udemy: mặc định extension thêm dòng tiếng Việt (vàng) phía trên phụ đề tiếng Anh có sẵn của Udemy.
- Coursera: extension tự vẽ cả dòng Anh (trắng) và Việt (vàng) ở đáy video.
- YouTube: đọc phụ đề tiếng Anh (`lang="en"`), chờ chữ ổn định (~350 ms) và ghép dòng cuộn của phụ đề tự động trước khi dịch; tự bỏ qua quảng cáo, livestream và Shorts; hỗ trợ theater mode, fullscreen và mini-player.
- Sau ~12 giây video chạy mà chưa thấy phụ đề, extension hiện nhắc bật CC.
- Hoạt động cả khi fullscreen (overlay tự chuyển vào phần tử fullscreen).

## Cài đặt giao diện

Bấm icon extension → **Mở cài đặt** (hoặc `chrome://extensions` → Details → Extension options).

- Bật/tắt **riêng** dòng tiếng Anh và dòng tiếng Việt.
- **Ẩn phụ đề gốc của trang** để tránh trùng chữ (tắt dòng EN cũng tự ẩn).
- Chỉnh cỡ chữ, màu chữ, độ đậm, độ mờ nền, độ rộng tối đa.
- Chọn vị trí **trên / dưới** video và khoảng cách mép.
- Chọn engine dịch: **Tự động** (Google → MyMemory), Google, hoặc MyMemory.
- Xem dung lượng và **xoá cache bản dịch**; khôi phục mặc định.

Cài đặt lưu ở `chrome.storage.sync` (fallback `chrome.storage.local`) và áp dụng ngay trên các tab đang mở, không cần tải lại trang.

## Cache & dịch

- Bản dịch được cache theo `(text, from, to, engine)` trong bộ nhớ trang và trong `chrome.storage.local` (tối đa 3000 mục, tự dọn mục cũ nhất).
- Google gtx không cần key; nếu lỗi/429/timeout, extension tự chuyển MyMemory và cho engine lỗi "nghỉ" 5 phút.
- Dịch trước 12 cue trong 30 giây tới khi có đủ danh sách cue (Coursera/VTT).

## Quy trình dev

Không cần Node.js/bundler — extension chạy JS thuần.

1. Sửa file trong `content/`, `lib/`, `background/`…
2. Vào `chrome://extensions` → bấm nút **⟳** ở Mini Ejoy.
3. **F5** trang khoá học (content script cũ không tự thay).
4. Debug: DevTools → Console. Bật log chi tiết bằng cách đặt `debug: true` trong `content/config.js`.

## Cấu trúc

```
manifest.json                   # Manifest V3 (v0.5.0)
background/service-worker.js    # dịch, tra từ, fetch VTT, cache lâu dài (tránh CORS)
content/
  config.js                     # cấu hình mặc định + log
  main.js                       # điểm vào (nạp cài đặt rồi khởi động)
  settings.js                   # nạp/lưu/áp dụng cài đặt
  site-utils.js                 # helper dùng chung (chuẩn hoá cue, tìm video, chọn track)
  sites/udemy.js                # adapter Udemy (đọc phụ đề bằng DOM)
  sites/coursera.js             # adapter Coursera (textTracks + VTT fallback)
  sites/youtube.js              # adapter YouTube (DOM segment/line + debounce + câu cuộn)
  subtitle-engine.js            # vòng đời video/SPA, lấy cue, nhắc CC
  translator.js                 # hàng đợi dịch + prefetch
  overlay.js                    # overlay Shadow DOM, 2 dòng EN/VI, toast
  player-controls.js            # phím tắt
  word-popup.js                 # (Phase 4)
  styles.css                    # ẩn phụ đề gốc của trang
lib/
  settings-schema.js            # schema/mặc định dùng chung với trang Options
  translate.js                  # Google gtx + MyMemory + fallback + cooldown
  translate-cache.js            # cache bản dịch lâu dài trong service worker
  dictionary.js                 # Free Dictionary API
  cache.js                      # cache bản dịch trong trang
  vtt-parser.js                 # parse VTT/SRT
options/                        # trang cài đặt + xem trước
popup/                          # popup + nút mở cài đặt
vocab/ icons/
```

## Trạng thái

Đã xong **Phase 0–3 + mục 4D (YouTube)**: khung MV3, lấy phụ đề Udemy/Coursera/YouTube, dịch + cache lâu dài, overlay song ngữ 2 dòng bật/tắt riêng, ẩn phụ đề gốc, tuỳ chỉnh giao diện, trang Cài đặt, xử lý SPA/fullscreen/mini-player, dịch trước cue, nhắc bật CC.

Đang chờ test thật trên Udemy/Coursera. Phase 3 đã được kiểm thử tự động 18/18 trên trang giả lập Edge (dịch thật). Kế hoạch đầy đủ: `docs/todo.md`.
