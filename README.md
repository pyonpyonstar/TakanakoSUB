# TakanakoSUB 公開字幕空間

此儲存庫提供 **TakanakoSUB** 瀏覽器擴充套件（Chrome / Edge / Brave）免登入、免認證讀取公開 `.srt` 字幕檔。

## 日常上傳新字幕步驟（約 30 秒）
1. 點開上方的 `subtitles/` 資料夾（可以自由建立子資料夾分類，例如 `subtitles/演唱會/`、`subtitles/訪談/`）。
2. 點擊右上角 **Add file → Upload files**，將做好的 `.srt` 檔案直接拖曳上傳並按 **Commit changes**。
3. 等待約 20～40 秒，GitHub Actions 會自動重新掃描並更新公開清單 `index.json`。

## 自動比對 YouTube 影片 ID 命名提示
使用 `yt-dlp` 下載影片或字幕時，檔名後方預設帶有 `[11碼影片ID]`，例如：
`演唱會精選 [dQw4w9WgXcQ].zh-TW.srt`

**完全不需要改檔名！** 只要檔名裡有 `[11碼影片ID]`，使用者在 YouTube 打開該影片時，TakanakoSUB 按鈕就會自動亮起提示數字並置頂推薦這份字幕。
