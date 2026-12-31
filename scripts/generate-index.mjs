// TakanakoSUB GitHub Pages 自動索引產生器
// 掃描 subtitles/ 內所有 .srt 檔案，自動解析 yt-dlp 的 [11碼ID] 與資料夾分類，輸出至 dist/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SUBTITLES_DIR = path.join(ROOT_DIR, 'subtitles');
const WEB_DIR = path.join(ROOT_DIR, 'web');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const LANG_LABELS = {
  'zh-tw': '繁中',
  'zh-hant': '繁中',
  'zh-hk': '繁中',
  cht: '繁中',
  tc: '繁中',
  'zh-cn': '簡中',
  'zh-hans': '簡中',
  chs: '簡中',
  sc: '簡中',
  zh: '中文',
  ja: '日文',
  jp: '日文',
  jpn: '日文',
  en: '英文',
  eng: '英文',
  ko: '韓文',
  kor: '韓文',
};

/**
 * 解析檔名中的 yt-dlp YouTube Video ID（方括號內 11 碼英數/-/_）
 */
export function extractYoutubeId(fileName) {
  const matches = [...String(fileName || '').matchAll(/\[([A-Za-z0-9_-]{11})\]/g)];
  if (matches.length === 0) return null;
  return matches[matches.length - 1][1];
}

/**
 * 從檔名萃取出語言代碼、顯示標籤與乾淨標題
 */
export function parseSubtitleFileName(fileName) {
  const videoId = extractYoutubeId(fileName);

  // 移除結尾 .srt
  let base = fileName.replace(/\.srt$/i, '');

  // 偵測結尾語言碼（例如 .zh-TW / .ja / .en / .zh-Hant）
  let language = null;
  let languageLabel = null;
  const langMatch = base.match(/\.([A-Za-z]{2,4}(?:-[A-Za-z0-9]{2,4})?)$/);
  if (langMatch) {
    const candidate = langMatch[1].toLowerCase();
    if (LANG_LABELS[candidate]) {
      language = langMatch[1];
      languageLabel = LANG_LABELS[candidate];
      base = base.slice(0, -langMatch[0].length);
    }
  }

  // 若含有 [videoId]，從顯示標題中移除讓名稱更清爽
  let title = base;
  if (videoId) {
    title = title.replace(new RegExp(`\\s*\\[${escapeRegex(videoId)}\\]\\s*`, 'g'), ' ').trim();
  }
  title = title.replace(/\s{2,}/g, ' ').trim() || base;

  return {
    videoId,
    language,
    languageLabel,
    title,
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkSrtFiles(dir, result = []) {
  if (!fs.existsSync(dir)) return result;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrtFiles(fullPath, result);
    } else if (entry.isFile() && /\.srt$/i.test(entry.name)) {
      result.push(fullPath);
    }
  }
  return result;
}

export function buildIndex({ subtitlesDir = SUBTITLES_DIR, webDir = WEB_DIR, distDir = DIST_DIR } = {}) {
  // 重建 dist/ 目錄
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(distDir, 'subtitles'), { recursive: true });

  // 複製 web/ 手機與電腦免安裝播放網頁資產至 dist/
  if (webDir && fs.existsSync(webDir)) {
    fs.cpSync(webDir, distDir, { recursive: true });
  }

  const srtFiles = walkSrtFiles(subtitlesDir);
  const subtitles = [];

  for (const fullPath of srtFiles) {
    const relFromSub = path.relative(subtitlesDir, fullPath);
    const posixRelFromSub = relFromSub.split(path.sep).join('/');
    const segments = posixRelFromSub.split('/');
    const fileName = segments[segments.length - 1];
    const category = segments.length > 1 ? segments.slice(0, -1).join(' / ') : '未分類';

    const parsed = parseSubtitleFileName(fileName);
    const stat = fs.statSync(fullPath);
    const publicRelPath = `subtitles/${posixRelFromSub}`;

    // 複製 .srt 到 dist/subtitles/...
    const destPath = path.join(distDir, ...publicRelPath.split('/'));
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(fullPath, destPath);

    subtitles.push({
      title: parsed.title,
      fileName,
      category,
      videoId: parsed.videoId,
      language: parsed.language,
      languageLabel: parsed.languageLabel,
      path: publicRelPath,
      size: stat.size,
    });
  }

  // 依分類與標題排序（啟用自然數字排序，例如 #1, #2, ..., #10）
  subtitles.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category, 'zh-Hant', { numeric: true });
    if (catCmp !== 0) return catCmp;
    return a.title.localeCompare(b.title, 'zh-Hant', { numeric: true });
  });

  const payload = {
    name: 'TakanakoSUB',
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    count: subtitles.length,
    subtitles,
  };

  fs.writeFileSync(path.join(distDir, 'index.json'), JSON.stringify(payload, null, 2), 'utf8');
  fs.writeFileSync(path.join(distDir, '.nojekyll'), '', 'utf8');
  // 若未提供自訂 web/index.html，才產生預設清單預覽頁
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    fs.writeFileSync(path.join(distDir, 'index.html'), buildPreviewHtml(payload), 'utf8');
  }

  return payload;
}

function buildPreviewHtml(payload) {
  const rows = payload.subtitles
    .map(
      (s) =>
        `<li><strong>${escapeHtml(s.title)}</strong> <span>[${escapeHtml(s.category)}]</span>${
          s.videoId ? ` <code>${escapeHtml(s.videoId)}</code>` : ''
        }</li>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TakanakoSUB 雲端字幕庫</title>
  <style>
    body { font-family: "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif; background: #14141a; color: #f3f4f6; max-width: 760px; margin: 40px auto; padding: 0 20px; line-height: 1.6; }
    h1 { color: #ff4d6d; margin-bottom: 6px; }
    .meta { color: #9ca3af; font-size: 14px; margin-bottom: 24px; }
    a { color: #fda4af; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    code { background: rgba(255,255,255,0.1); padding: 2px 6px; border-radius: 4px; font-size: 12px; }
  </style>
</head>
<body>
  <h1>TakanakoSUB 公開字幕庫</h1>
  <div class="meta">目前收錄 <strong>${payload.count}</strong> 份字幕・最後更新：${escapeHtml(payload.updatedAt)}・<a href="./index.json">檢視 index.json</a></div>
  <ul>${rows || '<li>尚未上傳字幕檔</li>'}</ul>
</body>
</html>`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 直接執行此腳本時進行建置
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const result = buildIndex();
  console.log(`[TakanakoSUB] 已成功產生 index.json，共收錄 ${result.count} 份字幕。`);
}
