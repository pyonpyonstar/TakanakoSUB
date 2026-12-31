// TakanakoSUB SRT 字幕解析引擎與自動編碼偵測
// 支援 UTF-8 / UTF-16 / Big5 / GB18030 自動防亂碼，以及安全白名單文字格式化
(function (root) {
  'use strict';

  // 台灣繁體常用高頻字（用於 Big5 與 GB18030 分數平手時的輔助判別）
  const TRADITIONAL_HINT_RE = /[的是一不在人有我他這為之來以個中上們到說國和地也子時道出而要於就下得可你年生自會那後能對著事其裡所去行過家十用發天如然作方成者多日都三小軍二無同麼經法當起與好看學進種將還分此心前面又定見只主沒公從體點這們對會來過經還點現開關聽說請謝對嗎呢吧嗎讓這]/g;

  /**
   * 偵測位元組編碼並解碼成文字
   * @param {Uint8Array} bytes
   * @param {'auto'|'utf-8'|'big5'|'gb18030'} preferredEncoding
   * @returns {{ text: string, encoding: string }}
   */
  function decodeBytes(bytes, preferredEncoding = 'auto') {
    if (!(bytes instanceof Uint8Array)) {
      bytes = new Uint8Array(bytes);
    }

    if (preferredEncoding && preferredEncoding !== 'auto') {
      try {
        const text = new TextDecoder(preferredEncoding, { fatal: false }).decode(bytes);
        return { text: stripBom(text), encoding: preferredEncoding };
      } catch (_) {
        // 指定編碼不支援時退回 UTF-8
        return { text: stripBom(new TextDecoder('utf-8').decode(bytes)), encoding: 'utf-8' };
      }
    }

    // 1. 檢查 BOM
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { text: stripBom(new TextDecoder('utf-8').decode(bytes)), encoding: 'utf-8' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { text: stripBom(new TextDecoder('utf-16le').decode(bytes)), encoding: 'utf-16le' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { text: stripBom(new TextDecoder('utf-16be').decode(bytes)), encoding: 'utf-16be' };
    }

    // 2. 嘗試嚴格 UTF-8 解碼（大多數現代字幕皆為 UTF-8）
    try {
      const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text: stripBom(utf8Text), encoding: 'utf-8' };
    } catch (_) {
      // 非 UTF-8，進入 Big5 / GB18030 候選比對
    }

    const candidates = ['big5', 'gb18030'];
    let best = null;

    for (const enc of candidates) {
      try {
        const decoded = new TextDecoder(enc, { fatal: false }).decode(bytes);
        const score = scoreDecodedText(decoded, enc);
        if (!best || score > best.score) {
          best = { text: stripBom(decoded), encoding: enc, score };
        }
      } catch (_) {
        // 忽略不支援的編碼器
      }
    }

    if (best) {
      return { text: best.text, encoding: best.encoding };
    }

    return { text: stripBom(new TextDecoder('utf-8').decode(bytes)), encoding: 'utf-8' };
  }

  function scoreDecodedText(text, encoding) {
    // 只取前 8000 字元抽樣即可大幅加快大檔案評分
    const sample = text.length > 8000 ? text.slice(0, 8000) : text;
    let score = 0;

    // 出現解碼失敗字元 U+FFFD 扣重分
    const replacementMatches = sample.match(/\uFFFD/g);
    const replacementCount = replacementMatches ? replacementMatches.length : 0;
    score -= replacementCount * 100;

    // 控制字元（排除換行、Tab）扣分
    const weirdControlMatches = sample.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g);
    if (weirdControlMatches) {
      score -= weirdControlMatches.length * 40;
    }

    // 常見漢字加分
    const cjkMatches = sample.match(/[\u4E00-\u9FFF]/g);
    const cjkCount = cjkMatches ? cjkMatches.length : 0;
    score += cjkCount * 2;

    // 常見繁體高頻字加分（Big5 準確命中時通常遠高於亂碼）
    const tradMatches = sample.match(TRADITIONAL_HINT_RE);
    const tradCount = tradMatches ? tradMatches.length : 0;
    score += tradCount * 5;

    // SRT 時間碼格式若完整保留，代表編碼並未破壞 ASCII 結構
    if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(sample)) {
      score += 50;
    }

    // 同分時偏好繁體中文 Big5
    if (encoding === 'big5') {
      score += 1;
    }

    return score;
  }

  function stripBom(str) {
    return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
  }

  /**
   * 將 SRT 時間字串轉成秒數
   * @param {string} timeStr 例如 "01:02:03,450" 或 "00:02:03.45"
   * @returns {number}
   */
  function parseTimestamp(timeStr) {
    const match = timeStr.trim().match(/^(\d{1,3}):(\d{2}):(\d{2})(?:[,.](\d{1,3}))?$/);
    if (!match) return NaN;
    const hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const seconds = parseInt(match[3], 10);
    const msStr = (match[4] || '0').padEnd(3, '0');
    const ms = parseInt(msStr, 10);
    return hours * 3600 + minutes * 60 + seconds + ms / 1000;
  }

  /**
   * 解析 SRT 文字內容成標準化字幕陣列
   * @param {string} rawText
   * @returns {Array<{ id: number, start: number, end: number, text: string }>}
   */
  function parseSrt(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];

    const normalized = stripBom(rawText)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');

    const lines = normalized.split('\n');
    const cues = [];
    const timeLineRe = /^(\d{1,3}:\d{2}:\d{2}(?:[,.]\d{1,3})?)\s*-->\s*(\d{1,3}:\d{2}:\d{2}(?:[,.]\d{1,3})?)/;

    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      const timeMatch = line.match(timeLineRe);

      if (!timeMatch) {
        i++;
        continue;
      }

      const start = parseTimestamp(timeMatch[1]);
      const end = parseTimestamp(timeMatch[2]);
      i++;

      const textLines = [];
      while (i < lines.length) {
        const current = lines[i];
        // 空行代表本句字幕結束
        if (current.trim() === '') {
          i++;
          break;
        }
        // 防呆：若檔案缺少空行，遇到下一個「序號 + 時間行」或直接遇到下一個時間行時提早斷開
        if (timeLineRe.test(current.trim())) {
          break;
        }
        if (
          /^\d+$/.test(current.trim()) &&
          i + 1 < lines.length &&
          timeLineRe.test(lines[i + 1].trim())
        ) {
          break;
        }
        textLines.push(current);
        i++;
      }

      if (!Number.isNaN(start) && !Number.isNaN(end) && end > start) {
        const cleanedText = cleanCueText(textLines.join('\n'));
        if (cleanedText.length > 0) {
          cues.push({
            id: cues.length + 1,
            start,
            end,
            text: cleanedText,
          });
        }
      }
    }

    // 依開始時間排序，確保查找順序正確
    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    return cues;
  }

  /**
   * 清理字幕內常見 ASS 位置指令與多餘前後空白
   * @param {string} text
   * @returns {string}
   */
  function cleanCueText(text) {
    return text
      // 移除 ASS 風格標籤如 {\an8}、{\pos(100,200)}
      .replace(/\{\\[^}]*\}/g, '')
      // 支援 ASS 強制換行符號 \N 與 \n
      .replace(/\\N/g, '\n')
      // 將 <br> / <br/> 統一成換行
      .replace(/<br\s*\/?>/gi, '\n')
      .trim();
  }

  /**
   * 查詢某時間點所有正在顯示中的字幕（支援雙語/重疊對話）
   * @param {Array<{ id: number, start: number, end: number, text: string }>} cues
   * @param {number} timeSec
   * @returns {Array<{ id: number, start: number, end: number, text: string }>}
   */
  function findActiveCues(cues, timeSec) {
    if (!cues || cues.length === 0 || !Number.isFinite(timeSec)) return [];

    // 利用二分搜尋找到最後一個 start <= timeSec 的索引
    let low = 0;
    let high = cues.length - 1;
    let rightBound = -1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (cues[mid].start <= timeSec) {
        rightBound = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (rightBound === -1) return [];

    // 往前檢查可能重疊的字幕（大多數重疊在最近 15 句內；為求嚴謹同時考慮超長雙語標註，最多回溯 50 句）
    const active = [];
    const minIdx = Math.max(0, rightBound - 50);
    for (let idx = minIdx; idx <= rightBound; idx++) {
      const cue = cues[idx];
      if (cue.start <= timeSec && timeSec < cue.end) {
        active.push(cue);
      }
    }

    return active;
  }

  /**
   * 安全地將字幕文字渲染成 DOM Fragment（防 XSS，只允許 i/b/u 與換行）
   * @param {string} text
   * @param {Document} doc
   * @returns {DocumentFragment}
   */
  function renderCueTextSafe(text, doc) {
    const fragment = doc.createDocumentFragment();
    const lines = text.split('\n');

    lines.forEach((line, lineIdx) => {
      if (lineIdx > 0) {
        fragment.appendChild(doc.createElement('br'));
      }
      appendFormattedLine(fragment, line, doc);
    });

    return fragment;
  }

  function appendFormattedLine(parent, line, doc) {
    // 簡易安全詞法分析器：僅辨識 <i> </i> <b> </b> <u> </u>，移除其餘 HTML 標籤（如 <font ...>）但保留內文
    const tokenRe = /(<\/?(?:i|b|u|em|strong|font)(?:\s[^>]*)?>)/gi;
    const parts = line.split(tokenRe);
    const stack = [parent];

    for (const part of parts) {
      if (!part) continue;
      const openMatch = part.match(/^<(i|b|u|em|strong)(?:\s[^>]*)?>$/i);
      const closeMatch = part.match(/^<\/(i|b|u|em|strong)>$/i);
      const fontMatch = part.match(/^<\/?font(?:\s[^>]*)?>$/i);

      if (openMatch) {
        const tag = openMatch[1].toLowerCase();
        const mappedTag = tag === 'em' ? 'i' : tag === 'strong' ? 'b' : tag;
        const el = doc.createElement(mappedTag);
        stack[stack.length - 1].appendChild(el);
        stack.push(el);
      } else if (closeMatch) {
        if (stack.length > 1) {
          stack.pop();
        }
      } else if (fontMatch) {
        // 忽略 <font> 標籤本身以維持使用者自訂顏色一致性，避免破壞可讀性
        continue;
      } else {
        stack[stack.length - 1].appendChild(doc.createTextNode(part));
      }
    }
  }

  /**
   * 從檔名解析 yt-dlp 格式的 YouTube Video ID（方括號內的 11 碼英數/-/_）
   * 若有多個方括號（例如 [中字] 標題 [dQw4w9WgXcQ].zh-TW.srt），取最後一個符合 11 碼規則的 ID。
   * @param {string} fileName
   * @returns {string|null}
   */
  function extractYoutubeId(fileName) {
    if (!fileName || typeof fileName !== 'string') return null;
    const matches = [...fileName.matchAll(/\[([A-Za-z0-9_-]{11})\]/g)];
    if (matches.length === 0) return null;
    return matches[matches.length - 1][1];
  }

  /**
   * Base64 轉 Uint8Array（供接收來自 Background Service Worker 的原始字幕位元組）
   * @param {string} base64
   * @returns {Uint8Array}
   */
  function base64ToBytes(base64) {
    const binaryStr = atob(base64);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    return bytes;
  }

  root.TakanakoSrtParser = {
    decodeBytes,
    parseTimestamp,
    parseSrt,
    findActiveCues,
    renderCueTextSafe,
    extractYoutubeId,
    base64ToBytes,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
