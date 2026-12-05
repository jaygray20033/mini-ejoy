# Mini Ejoy (v1.0.0 – Universal)

Extension Chrome/Edge hiển thị **phụ đề song ngữ đa ngôn ngữ (Anh / Nhật / Trung / Hàn… → Việt)**, **tự dò phụ đề trên mọi trang video + chọn phụ đề bằng chuột**, **dịch chuẩn theo câu hoàn chỉnh + thuật ngữ + Gemini AI**, **rê/click tra từ tức thì (kể cả Nhật/Trung)**, **điều khiển học tập (lặp câu, shadowing, transcript)** và **sổ từ vựng ôn tập Leitner** trên **Udemy**, **Udemy Business**, **Coursera**, **YouTube**, **Bilibili** và bất kỳ trang web nào bạn bật thêm.

## Cài đặt

1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode**.
3. **Load unpacked** → chọn thư mục `mini-ejoy` (thư mục chứa `manifest.json`).
4. Mở khoá học / video → bật phụ đề gốc (CC) của player (hoặc bấm icon Mini Ejoy → **➕ Bật trên trang này** nếu là trang web mới).

> Nếu đang dùng extension **Ejoy thật** trên Coursera/YouTube, hãy tắt nó khi test để tránh hai extension vẽ chồng lên nhau.

## Tính năng chính & Phím tắt

- **Universal – Đa trang web & Đa ngôn ngữ (Phase 10)**:
  - **Chuỗi 6 bộ dò tự động**: Quy tắc đã lưu → Preset trang đã biết (Udemy, Coursera, YouTube, Bilibili, TED, edX…) → `video.textTracks` → `<track src>` VTT → Tự dò DOM (Heuristic chống nhiễu bình luận bay/danmaku) → File `.srt/.vtt` tải lên.
  - **🎯 Chọn phụ đề bằng chuột**: rê và click vào dòng phụ đề bất kỳ để tạo CSS selector bền (tự gọt hậu tố băm ngẫu nhiên) mà không cần mở DevTools.
  - **📋 Sao chép báo cáo trang sạch + 🩺 Bảng Debug nổi**: tự gom thông tin chẩn đoán và lọc sạch token/chữ ký/email.
  - **➕ Bật trên trang mới**: cấp quyền theo từng tên miền (`optional_host_permissions` + `chrome.scripting`), kích hoạt ngay cả trong `iframe` mà không cần F5.
  - **Đa ngôn ngữ (Anh / Nhật / Trung / Hàn…)**: tách từ Nhật/Trung bằng `Intl.Segmenter`, dòng phiên âm **Pinyin / Hán-Việt / Furigana-Romaji**, từ điển đa ngữ (`en`, `ja`, `zh`), gộp câu CJK (`。！？`), Glossary theo cặp ngôn ngữ và giọng đọc TTS tự động.
- **AI Plus bằng Gemini miễn phí (Phase 6)** — chỉ gọi khi bạn bấm nút, có cache lâu dài:
  - `💡 Giải thích câu` (`Alt + G` hoặc nút `💡`): phân tích bản dịch tự nhiên, cấu trúc ngữ pháp, thành ngữ/cụm từ và 2–3 ví dụ tương tự.
  - `🧠 Nghĩa trong câu` (trong popup tra từ): giải thích nghĩa chính xác và sắc thái ngay trong câu đang học.
  - `📝 Tóm tắt` (trên đầu bảng Transcript): tóm tắt toàn bộ bài giảng (tự chia nhỏ nếu bài dài) + **📋 Sao chép Markdown**.
- **Điều khiển học tập (Phase 5)**:
  - `Alt + ,` / `Alt + .`: nhảy về **câu trước** / **câu sau**.
  - `Alt + R`: **lặp lại câu hiện tại** (`3×` → `∞` → Tắt).
  - `Alt + S`: chế độ **Shadowing** (tự tạm dừng ở cuối mỗi câu để nhại lại).
  - `Alt + B`: **Bookmark câu** hiện tại kèm timestamp vào IndexedDB.
  - `Alt + H`: mở/đóng bảng **Transcript song ngữ bên cạnh**.
  - `Alt + 1` / `Alt + 2` / `Alt + T`: bật/tắt dòng gốc, dòng dịch, hoặc toàn bộ phụ đề; `Alt + P`: bật/tắt Auto-pause.
- **Tra từ & Sổ từ vựng Leitner (Phase 4 & 7)**:
  - Rê chuột (~220 ms), click từ, hoặc **bôi đen cụm từ** để xem IPA / Pinyin / Romaji, nghĩa, ví dụ và nghe 🔊 phát âm.
  - Ôn tập **Flashcard Leitner (`1 → 3 → 7 → 14 ngày`)**, theo dõi **streak**, sao lưu/khôi phục JSON và xuất **Anki (`.tsv`) / CSV**.
- **Độ ổn định & Trải nghiệm (Phase 8)**:
  - Giao diện **Dark / Light / Auto**, ngôn ngữ **Tiếng Việt / English**, tự giữ phụ đề gốc khi mất mạng và tự hồi phục khi online, công tắc **Debug** & nút **Xoá toàn bộ dữ liệu**.

## Cấu trúc thư mục

```
manifest.json                   # Manifest V3 (v1.0.0) + optional_host_permissions + commands
background/service-worker.js    # dịch đa ngữ, AI Plus, từ điển, đăng ký trang động, IndexedDB
content/
  detectors/
    saved-rule.js               # #1 quy tắc phụ đề đã lưu theo từng trang + báo hỏng selector
    presets.js                  # #2 preset trang đã biết (Udemy, Coursera, YouTube, Bilibili, TED, edX)
    text-tracks.js              # #3 đọc video.textTracks theo ngôn ngữ nguồn
    vtt-track.js                # #4 fetch <track src> VTT qua service worker
    dom-heuristic.js            # #5 tự dò DOM bằng MutationObserver + loại trừ danmaku/nhiễu
    subtitle-file.js            # #6 nạp file .srt/.vtt người dùng tải lên
  picker.js                     # 🎯 chế độ chọn phụ đề bằng chuột (tạo CSS selector bền)
  report.js                     # 📋 sao chép báo cáo trang sạch token + 🩺 bảng Debug HUD
  sites/                        # hook chuyên biệt cho Udemy, Coursera, YouTube
  sentence-merger.js            # gộp cue VTT/track & bộ đệm trượt (hỗ trợ cả CJK 。！？)
  word-utils.js                 # tách từ (Regex cho hệ Latin + Intl.Segmenter cho Nhật/Trung)
  overlay.js                    # overlay Shadow DOM (dòng phiên âm + gốc + dịch + .ctrl-bar)
  subtitle-engine.js            # điều phối Universal Detector, đồng bộ câu, loop/shadowing/bookmark
  transcript-panel.js           # bảng Transcript song ngữ bên cạnh
  ai-modal.js                   # hộp thoại AI Plus: Giải thích câu & Tóm tắt bài giảng
  word-popup.js                 # popup tra từ đa ngữ, TTS, ⭐ Lưu từ, 🚫 Đừng dịch từ này
  player-controls.js            # phím tắt học tập + Auto-pause / Auto-resume
lib/
  languages.js                  # danh sách ngôn ngữ, dò hệ chữ, khớp track & chọn giọng TTS
  dictionaries/                 # en.js (Free Dict), ja.js (JLPT + Jisho), zh.js (HSK + Wiktionary)
  annotators/                   # pinyin.js (Pinyin + Hán-Việt + dt=rm), furigana.js (Hepburn Romaji)
  dictionary.js                 # giao diện chung lookup(word, lang) & phiên âm câu
  glossary.js                   # Glossary theo khoá học & cặp ngôn ngữ + placeholder [[T0]]
  prompts.js                    # mẫu prompt JSON đa ngôn ngữ cho Gemini dịch lô & AI Plus
  ai-plus.js                    # gọi Gemini AI Plus, chia nhỏ bài dài, cache AI lâu dài
  translate.js                  # Gemini + Google gtx + MyMemory + fallback + cooldown
  vocab-db.js                   # IndexedDB từ vựng, Leitner SRS, Bookmark, streak & Backup JSON
  i18n.js                       # từ điển giao diện VI/EN & Dark/Light theme
options/                        # cài đặt ngôn ngữ, quy tắc trang, trang đã bật, Gemini, Glossary
popup/                          # bật trang mới, chọn phụ đề, nạp .srt, báo cáo trang, công tắc nhanh
vocab/                          # Sổ từ, Ôn Flashcard Leitner, Bookmark, thống kê streak, Anki/CSV/JSON
```

## Trạng thái

Đã hoàn thành trọn vẹn **Phase 0 → Phase 10 ("Universal" v1.0.0)**, kiểm thử tự động **119/119 PASS**.
