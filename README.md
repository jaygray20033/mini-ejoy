# Mini Ejoy

Extension Chrome/Edge (dùng cá nhân) hiển thị **phụ đề song ngữ Anh–Việt**, **dịch chuẩn theo câu hoàn chỉnh + thuật ngữ + Gemini AI**, **rê/click tra từ tức thì & lưu từ vựng** trên **Udemy**, **Coursera** và **YouTube**.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học / video → **F5** → bật phụ đề tiếng Anh (CC) của player.

> Nếu đang dùng extension **Ejoy thật** trên Coursera/YouTube, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Sử dụng chính

- **Alt + T**: bật/tắt nhanh phụ đề của extension (khi tắt, phụ đề gốc của trang hiện lại).
- **Tra từ kiểu Ejoy (Phase 4)**:
  - Rê chuột (~220 ms), click vào từ tiếng Anh trên phụ đề, hoặc **bôi đen cả cụm từ** để mở popup tra nghĩa, phiên âm IPA, dạng gốc (`lemma`), định nghĩa, câu ngữ cảnh và nghe 🔊 phát âm.
  - **Auto-pause**: tự tạm dừng video khi di chuột vào phụ đề / mở popup và tự phát tiếp khi đóng popup & rời chuột (có công tắc bật/tắt trong Cài đặt).
  - **⭐ Lưu từ**: lưu vào IndexedDB (dùng chung cho Udemy, Coursera, YouTube), tô màu nổi bật từ đã lưu ngay trên phụ đề, xem lại & xuất **Anki (.tsv) / CSV** trong trang **📚 Sổ từ vựng**.
  - **🚫 Đừng dịch từ này**: thêm nhanh từ/cụm từ vào Glossary giữ nguyên và dịch lại câu đang phát ngay tức thì.
- **Dịch chuẩn hơn (Phase 3B)**:
  - **Tầng A (không cần key)**: tự gộp các cue bị cắt đôi thành câu hoàn chỉnh trước khi dịch (dòng EN vẫn khớp đúng cue gốc); bảo vệ tên riêng/thuật ngữ (`bunny chow`, `Docker`, `Kubernetes`…) bằng Glossary + placeholder an toàn.
  - **Tầng B (Gemini free key)**: dịch theo lô (tối đa 12 câu/lượt) kèm tiêu đề khoá học/bài giảng + câu trước làm ngữ cảnh; tự rơi về Google → MyMemory nếu hết quota miễn phí.

## Cấu trúc thư mục

```
manifest.json                   # Manifest V3 (v0.6.0)
background/service-worker.js    # dịch đơn/lô, Gemini key, Glossary, từ điển, IndexedDB từ vựng, fetch VTT
content/
  config.js                     # cấu hình mặc định + log
  main.js                       # điểm vào (nạp cài đặt rồi khởi động)
  settings.js                   # nạp/lưu/áp dụng cài đặt
  site-utils.js                 # helper dùng chung + lấy tên khoá học/bài giảng
  sentence-merger.js            # gộp cue VTT/track & bộ đệm trượt thành câu hoàn chỉnh
  sites/udemy.js                # adapter Udemy (DOM)
  sites/coursera.js             # adapter Coursera (textTracks + VTT fallback)
  sites/youtube.js              # adapter YouTube (DOM segment/line + debounce + câu cuộn)
  word-utils.js                 # tách từ, đoán lemma, đánh dấu từ đã lưu
  overlay.js                    # overlay Shadow DOM, 2 dòng EN/VI, thu gọn mini-player
  translator.js                 # hàng đợi dịch + prefetch theo lô
  subtitle-engine.js            # vòng đời video/SPA, đồng bộ câu gộp, nhắc CC
  word-popup.js                 # popup tra từ, phát âm, ⭐ Lưu từ, 🚫 Đừng dịch từ này
  player-controls.js            # phím tắt Alt+T + Auto-pause / Auto-resume
  styles.css                    # ẩn phụ đề gốc của trang
lib/
  settings-schema.js            # schema cài đặt dùng chung
  glossary.js                   # quản lý Glossary + placeholder [[T0]] + tên riêng viết hoa
  prompts.js                    # mẫu prompt Gemini dịch theo lô có ngữ cảnh
  translate.js                  # Gemini + Google gtx + MyMemory + fallback + cooldown
  translate-cache.js            # cache bản dịch lâu dài trong service worker
  dictionary.js                 # Free Dictionary API
  vocab-db.js                   # IndexedDB lưu sổ từ vựng (chống trùng)
  cache.js                      # cache bản dịch trong bộ nhớ trang
  vtt-parser.js                 # parse VTT/SRT
options/                        # cài đặt giao diện, Gemini API key/model, quản lý Glossary
popup/                          # mở nhanh Sổ từ vựng & Cài đặt
vocab/                          # sổ từ vựng: tìm kiếm, lọc khoá học, nghe lại, xuất Anki/CSV
icons/
```

## Trạng thái

Đã hoàn thành **Phase 0–3, mục 4D (YouTube), Phase 3B (Tầng A + Tầng B Gemini) và Phase 4 (Tra từ + Auto-pause + Sổ từ vựng)**, kiểm thử tự động **48/48 PASS**. Kế hoạch chi tiết xem tại `docs/todo.md`.
