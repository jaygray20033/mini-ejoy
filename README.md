# Mini Ejoy

Extension Chrome/Edge (dùng cá nhân) hiển thị **phụ đề song ngữ Anh–Việt**, **dịch chuẩn theo câu hoàn chỉnh + thuật ngữ + Gemini AI**, **rê/click tra từ tức thì**, **điều khiển học tập (lặp câu, shadowing, transcript)** và **sổ từ vựng / ôn tập Leitner** trên **Udemy**, **Udemy Business**, **Coursera** và **YouTube**.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học / video → **F5** → bật phụ đề tiếng Anh (CC) của player.

> Nếu đang dùng extension **Ejoy thật** trên Coursera/YouTube, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Tính năng chính & Phím tắt

- **AI Plus bằng Gemini miễn phí (Phase 6)** — chỉ gọi khi bạn bấm nút, có cache lâu dài:
  - `💡 Giải thích câu` (`Alt + G` hoặc nút `💡` trên thanh điều khiển / Transcript / popup từ): phân tích bản dịch tự nhiên, cấu trúc ngữ pháp, thành ngữ/cụm động từ và 2–3 ví dụ tương tự (có nút 🔊 nghe đọc).
  - `🧠 Nghĩa trong câu` (trong popup tra từ): giải thích nghĩa chính xác, vai trò ngữ pháp và sắc thái của từ/cụm từ ngay trong câu đang học.
  - `📝 Tóm tắt` (trên đầu bảng Transcript): tóm tắt toàn bộ bài giảng (tự chia nhỏ nếu bài dài), liệt kê ý chính + thuật ngữ cốt lõi + nút **📋 Sao chép Markdown**.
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
  - Xem lại từ vựng & câu Bookmark, sửa từ, lọc theo khoá học/ngày, **ôn tập Flashcard (Leitner 1→3→7→14 ngày)**, theo dõi **streak**, sao lưu/khôi phục JSON và xuất **Anki (.tsv) / CSV** tại trang **📚 Sổ từ vựng & Ôn tập**.
- **Dịch chuẩn hơn (Phase 3B)**:
  - **Tầng A (không cần key)**: gộp cue bị cắt đôi thành câu hoàn chỉnh trước khi dịch + bảo vệ thuật ngữ/tên riêng bằng Glossary Placeholder.
  - **Tầng B (Gemini free key)**: dịch & prefetch theo lô 12 câu kèm tên khoá/bài + câu trước làm ngữ cảnh; hết quota tự rơi về Google → MyMemory.
- **Độ ổn định & Trải nghiệm (Phase 8)**:
  - Hỗ trợ giao diện **Sáng / Tối / Theo hệ thống (Dark/Light/Auto)** và ngôn ngữ **Tiếng Việt / English** cho Popup, Cài đặt & Sổ từ vựng.
  - Tự giữ phụ đề tiếng Anh gốc kèm thông báo nhỏ khi mất mạng / lỗi dịch vụ và tự hồi phục khi có mạng lại; hỗ trợ cả **Udemy Business** (`*.udemybusiness.com`), cửa sổ hẹp, công tắc **Debug** và nút **Xoá toàn bộ dữ liệu**.

## Cấu trúc thư mục

```
manifest.json                   # Manifest V3 (v0.9.5) + manifest.commands + Udemy Business
background/service-worker.js    # dịch đơn/lô, Gemini AI Plus, Glossary, từ điển, IndexedDB, commands
content/
  config.js                     # cấu hình mặc định + log
  main.js                       # điểm vào
  settings.js                   # nạp/lưu/áp dụng cài đặt
  site-utils.js                 # helper dùng chung + lấy tên khoá học/bài giảng
  sentence-merger.js            # gộp cue VTT/track & bộ đệm trượt thành câu hoàn chỉnh
  sites/udemy.js                # adapter Udemy & Udemy Business (DOM + <track> fallback)
  sites/coursera.js             # adapter Coursera (textTracks + VTT fallback)
  sites/youtube.js              # adapter YouTube (DOM segment/line + debounce + câu cuộn)
  word-utils.js                 # tách từ, đoán lemma, đánh dấu từ đã lưu
  overlay.js                    # overlay Shadow DOM + thanh nút điều khiển học tập (.ctrl-bar)
  transcript-panel.js           # bảng Transcript song ngữ bên cạnh (Shadow DOM)
  ai-modal.js                   # hộp thoại AI Plus: Giải thích câu & Tóm tắt bài giảng (Shadow DOM)
  translator.js                 # hàng đợi dịch + prefetch theo lô
  subtitle-engine.js            # vòng đời video/SPA, đồng bộ câu gộp, nhảy câu/loop/shadowing/bookmark
  word-popup.js                 # popup tra từ, phát âm, ⭐ Lưu từ, 🚫 Đừng dịch từ này
  player-controls.js            # phím tắt học tập + Auto-pause / Auto-resume
  styles.css                    # ẩn phụ đề gốc của trang
lib/
  settings-schema.js            # schema cài đặt dùng chung (theme, uiLang, debug...)
  i18n.js                       # từ điển giao diện song ngữ VI/EN & áp dụng Dark/Light theme
  glossary.js                   # quản lý Glossary + placeholder [[T0]] + tên riêng viết hoa
  prompts.js                    # mẫu prompt JSON cho dịch lô Gemini & AI Plus (giải thích, nghĩa từ, tóm tắt)
  ai-plus.js                    # gọi Gemini AI Plus, parse JSON an toàn, chia nhỏ bài dài, cache AI lâu dài
  translate.js                  # Gemini + Google gtx + MyMemory + fallback + cooldown
  translate-cache.js            # cache bản dịch lâu dài trong service worker
  dictionary.js                 # Free Dictionary API
  vocab-db.js                   # IndexedDB lưu từ vựng, Leitner SRS, Bookmark, streak & Backup JSON
  cache.js                      # cache bản dịch trong bộ nhớ trang
  vtt-parser.js                 # parse VTT/SRT
options/                        # cài đặt giao diện, điều khiển học tập, Gemini, Glossary
popup/                          # công tắc nhanh, mở Transcript, Sổ từ & Cài đặt
vocab/                          # Sổ từ, Ôn Flashcard Leitner, Bookmark, thống kê streak, Anki/CSV/JSON
icons/
```

## Trạng thái

Đã hoàn thành **Phase 0–8 (gồm cả mục 4D YouTube, Udemy Business và Phase 3B)**, kiểm thử tự động **100/100 PASS**. Kế hoạch chi tiết xem tại `docs/todo.md`.
