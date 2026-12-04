# Mini Ejoy

Extension Chrome/Edge (dùng cá nhân) hiển thị **phụ đề song ngữ Anh–Việt**, **dịch chuẩn theo câu hoàn chỉnh + thuật ngữ + Gemini AI**, **rê/click tra từ tức thì**, **điều khiển học tập (lặp câu, shadowing, transcript)** và **sổ từ vựng / bookmark** trên **Udemy**, **Coursera** và **YouTube**.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học / video → **F5** → bật phụ đề tiếng Anh (CC) của player.

> Nếu đang dùng extension **Ejoy thật** trên Coursera/YouTube, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Tính năng chính & Phím tắt

- **Điều khiển học tập (Phase 5)** — thao tác qua **thanh nút nhỏ dưới phụ đề** hoặc phím tắt:
  - `Alt + ,` / `Alt + .`: nhảy về **câu trước** / **câu sau**.
  - `Alt + R`: **lặp lại câu hiện tại** (`3×` → `∞` → Tắt).
  - `Alt + S`: bật/tắt chế độ **Shadowing** (tự tạm dừng ở cuối mỗi câu để bạn nhại lại).
  - `Alt + B`: **Bookmark câu** hiện tại kèm timestamp vào IndexedDB.
  - `Alt + H`: mở/đóng bảng **Transcript song ngữ bên cạnh** (tìm kiếm, tự cuộn, click câu nhảy tới thời điểm).
  - `Alt + 1` / `Alt + 2` / `Alt + T`: bật/tắt dòng Anh, dòng Việt, hoặc toàn bộ phụ đề; `Alt + P`: bật/tắt Auto-pause.
  - Đổi nhanh tốc độ phát (`0.75x` → `2x`) ngay trên thanh điều khiển.
- **Tra từ kiểu Ejoy (Phase 4)**:
  - Rê chuột (~220 ms), click từ tiếng Anh, hoặc **bôi đen cụm từ** để xem IPA, dạng gốc, nghĩa Việt, định nghĩa Anh, câu ngữ cảnh và nghe 🔊 phát âm.
  - **⭐ Lưu từ** (IndexedDB dùng chung cho Udemy, Coursera, YouTube + đánh dấu màu trên phụ đề) và **🚫 Đừng dịch từ này** (thêm ngay vào Glossary).
  - Xem lại từ vựng & câu Bookmark, lọc theo khoá học và xuất **Anki (.tsv) / CSV** tại trang **📚 Sổ từ vựng & Câu đánh dấu**.
- **Dịch chuẩn hơn (Phase 3B)**:
  - **Tầng A (không cần key)**: gộp cue bị cắt đôi thành câu hoàn chỉnh trước khi dịch + bảo vệ thuật ngữ/tên riêng bằng Glossary Placeholder.
  - **Tầng B (Gemini free key)**: dịch & prefetch theo lô 12 câu kèm tên khoá/bài + câu trước làm ngữ cảnh; hết quota tự rơi về Google → MyMemory.

## Cấu trúc thư mục

```
manifest.json                   # Manifest V3 (v0.7.0) + manifest.commands
background/service-worker.js    # dịch đơn/lô, Gemini, Glossary, từ điển, IndexedDB từ & bookmark, commands
content/
  config.js                     # cấu hình mặc định + log
  main.js                       # điểm vào
  settings.js                   # nạp/lưu/áp dụng cài đặt
  site-utils.js                 # helper dùng chung + lấy tên khoá học/bài giảng
  sentence-merger.js            # gộp cue VTT/track & bộ đệm trượt thành câu hoàn chỉnh
  sites/udemy.js                # adapter Udemy (DOM)
  sites/coursera.js             # adapter Coursera (textTracks + VTT fallback)
  sites/youtube.js              # adapter YouTube (DOM segment/line + debounce + câu cuộn)
  word-utils.js                 # tách từ, đoán lemma, đánh dấu từ đã lưu
  overlay.js                    # overlay Shadow DOM + thanh nút điều khiển học tập (.ctrl-bar)
  transcript-panel.js           # bảng Transcript song ngữ bên cạnh (Shadow DOM)
  translator.js                 # hàng đợi dịch + prefetch theo lô
  subtitle-engine.js            # vòng đời video/SPA, đồng bộ câu gộp, nhảy câu/loop/shadowing/bookmark
  word-popup.js                 # popup tra từ, phát âm, ⭐ Lưu từ, 🚫 Đừng dịch từ này
  player-controls.js            # phím tắt học tập + Auto-pause / Auto-resume
  styles.css                    # ẩn phụ đề gốc của trang
lib/
  settings-schema.js            # schema cài đặt dùng chung
  glossary.js                   # quản lý Glossary + placeholder [[T0]] + tên riêng viết hoa
  prompts.js                    # mẫu prompt Gemini dịch theo lô có ngữ cảnh
  translate.js                  # Gemini + Google gtx + MyMemory + fallback + cooldown
  translate-cache.js            # cache bản dịch lâu dài trong service worker
  dictionary.js                 # Free Dictionary API
  vocab-db.js                   # IndexedDB lưu từ vựng & câu Bookmark (chống trùng)
  cache.js                      # cache bản dịch trong bộ nhớ trang
  vtt-parser.js                 # parse VTT/SRT
options/                        # cài đặt giao diện, điều khiển học tập, Gemini, Glossary
popup/                          # công tắc nhanh, mở Transcript, Sổ từ & Cài đặt
vocab/                          # tab Từ vựng & tab Câu đánh dấu, tìm kiếm, xuất Anki/CSV
icons/
```

## Trạng thái

Đã hoàn thành **Phase 0–5 (gồm cả mục 4D YouTube và Phase 3B)**, kiểm thử tự động **66/66 PASS**. Kế hoạch chi tiết xem tại `docs/todo.md`.
