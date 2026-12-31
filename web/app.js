// TakanakoSUB 手機／電腦免安裝網頁播放器核心邏輯
(function () {
  'use strict';

  const CONFIG = window.TAKANAKO_WEB_CONFIG;
  const SrtParser = window.TakanakoSrtParser;
  const STORAGE_KEY = 'takanakosub_web_settings_v1';

  const state = {
    settings: Object.assign({}, CONFIG.defaultSettings),
    subtitles: [],
    selectedCategory: 'ALL',
    searchQuery: '',
    currentVideoId: null,
    currentSubMeta: null, // { title, path, source: 'cloud'|'local', rawBytes, encoding, preferredEncoding }
    cues: [],
    offsetSeconds: 0,
    lastCueKey: '',
    stageWidth: 360,
    stageHeight: 202,
    isSwitchingVideo: false,
    ytPlayer: null,
    ytApiReady: false,
    pendingVideoId: null,
    rafId: null,
    toastTimer: null,
    isPseudoFullscreen: false,
  };

  // DOM 參考
  const $ = (id) => document.getElementById(id);
  const stageEl = $('player-stage');
  const stageEmptyEl = $('stage-empty');
  const stageErrorEl = $('stage-error');
  const stageErrorTitleEl = $('stage-error-title');
  const stageErrorDescEl = $('stage-error-desc');
  const stageErrorLinkEl = $('stage-error-link');
  const subtitleAnchorEl = $('subtitle-anchor');
  const subtitleBoxEl = $('subtitle-box');
  const subtitleToastEl = $('subtitle-toast');
  const nowTitleEl = $('now-title');
  const nowMetaEl = $('now-meta');
  const ytOriginLinkEl = $('yt-origin-link');
  const settingsDrawerEl = $('settings-drawer');
  const fsDrawerEl = $('fs-drawer');

  function init() {
    loadSettings();
    renderColorPresets();
    syncStyleControls();
    applySubtitleStyles();
    renderSupportSection();
    bindUiEvents();
    setupResizeObserver();
    loadYouTubeIframeApi();
    fetchCloudIndex(false);
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        state.settings = Object.assign({}, CONFIG.defaultSettings, JSON.parse(raw));
      }
    } catch (_) {
      // ignore
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch (_) {
      // ignore
    }
  }

  function updateStageMetrics() {
    const rect = stageEl.getBoundingClientRect();
    const w = Math.round(rect.width || stageEl.clientWidth || 0);
    const h = Math.round(rect.height || stageEl.clientHeight || 0);
    if (w > 60 && h > 40) {
      state.stageWidth = w;
      state.stageHeight = h;
      applySubtitleStyles();
    }
  }

  function scheduleMetricsRefresh() {
    updateStageMetrics();
    setTimeout(updateStageMetrics, 150);
    setTimeout(updateStageMetrics, 400);
  }

  function setupResizeObserver() {
    scheduleMetricsRefresh();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.round(entry.contentRect.width);
          const h = Math.round(entry.contentRect.height);
          if (w > 60 && h > 40 && (Math.abs(w - state.stageWidth) > 2 || Math.abs(h - state.stageHeight) > 2)) {
            state.stageWidth = w;
            state.stageHeight = h;
            applySubtitleStyles();
          }
        }
      });
      ro.observe(stageEl);
    }
    window.addEventListener('resize', scheduleMetricsRefresh);
    window.addEventListener('orientationchange', scheduleMetricsRefresh);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        scheduleMetricsRefresh();
        renderSubtitleAtCurrentTime(true);
      }
    });
  }

  // ===== YouTube IFrame Player API =====
  function loadYouTubeIframeApi() {
    window.onYouTubeIframeAPIReady = () => {
      state.ytApiReady = true;
      if (state.pendingVideoId) {
        const vid = state.pendingVideoId;
        state.pendingVideoId = null;
        loadYouTubeVideo(vid);
      }
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  }

  function loadYouTubeVideo(videoId) {
    if (!videoId) return;
    const changed = state.currentVideoId !== videoId;
    state.currentVideoId = videoId;
    stageEmptyEl.hidden = true;
    stageErrorEl.hidden = true;
    $('btn-share').disabled = false;
    ytOriginLinkEl.href = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    ytOriginLinkEl.hidden = false;

    if (changed) {
      // 切換新影片時立即隱藏舊時間點字幕，避免新片尚未就緒前誤顯示上一支影片進度的字幕
      state.isSwitchingVideo = true;
      state.lastCueKey = '__SWITCHING__';
      subtitleBoxEl.textContent = '';
      subtitleBoxEl.classList.add('is-empty');
      scheduleMetricsRefresh();
    }

    // 更新瀏覽器網址列，方便直接複製或分享單集連結
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('v', videoId);
      history.replaceState(null, '', url.toString());
    } catch (_) {
      // ignore
    }

    if (!state.ytApiReady || !window.YT || !window.YT.Player) {
      state.pendingVideoId = videoId;
      return;
    }

    if (state.ytPlayer && typeof state.ytPlayer.loadVideoById === 'function') {
      state.ytPlayer.loadVideoById(videoId);
      return;
    }

    state.ytPlayer = new window.YT.Player('yt-player', {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        playsinline: 1,
        fs: 0, // 隱藏 YT 原生全螢幕鈕，改用可疊字的全螢幕按鈕
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3,
      },
      events: {
        onReady: () => {
          state.isSwitchingVideo = false;
          scheduleMetricsRefresh();
          startSyncLoop();
        },
        onStateChange: (e) => {
          if (e.data === window.YT.PlayerState.PLAYING) {
            state.isSwitchingVideo = false;
            scheduleMetricsRefresh();
            startSyncLoop();
          } else if (e.data === window.YT.PlayerState.CUED) {
            state.isSwitchingVideo = false;
            renderSubtitleAtCurrentTime(true);
          } else {
            stopSyncLoop();
            renderSubtitleAtCurrentTime(true);
          }
        },
        onError: (e) => {
          state.isSwitchingVideo = false;
          handleYouTubeError(e.data, videoId);
        },
      },
    });
  }

  function handleYouTubeError(code, videoId) {
    stopSyncLoop();
    stageErrorEl.hidden = false;
    stageErrorLinkEl.href = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    if (code === 101 || code === 150) {
      stageErrorTitleEl.textContent = '這支影片未開放外部網頁嵌入播放';
      stageErrorDescEl.textContent =
        '影片發布者關閉了嵌入權限。建議改用電腦瀏覽器的 TakanakoSUB 擴充套件直接於 YouTube 觀看，或點擊下方開啟原片。';
    } else {
      stageErrorTitleEl.textContent = `影片無法載入（錯誤碼 ${code}）`;
      stageErrorDescEl.textContent = '影片可能已被設為私人、移除或網路暫時中斷。';
    }
  }

  // ===== 高精度字幕同步迴圈 =====
  function startSyncLoop() {
    if (state.rafId !== null) return;
    const tick = () => {
      state.rafId = null;
      renderSubtitleAtCurrentTime(false);
      if (
        state.ytPlayer &&
        typeof state.ytPlayer.getPlayerState === 'function' &&
        state.ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING
      ) {
        state.rafId = requestAnimationFrame(tick);
      }
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function stopSyncLoop() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function renderSubtitleAtCurrentTime(force) {
    if (
      state.isSwitchingVideo ||
      !state.settings.enabled ||
      state.cues.length === 0 ||
      !state.ytPlayer ||
      typeof state.ytPlayer.getCurrentTime !== 'function'
    ) {
      if (state.lastCueKey !== '__HIDDEN__') {
        subtitleBoxEl.textContent = '';
        subtitleBoxEl.classList.add('is-empty');
        state.lastCueKey = '__HIDDEN__';
      }
      return;
    }

    const nowSec = state.ytPlayer.getCurrentTime();
    const effectiveSec = nowSec - state.offsetSeconds;
    const active = SrtParser.findActiveCues(state.cues, effectiveSec);

    if (active.length === 0) {
      if (state.lastCueKey !== '__EMPTY__') {
        subtitleBoxEl.textContent = '';
        subtitleBoxEl.classList.add('is-empty');
        state.lastCueKey = '__EMPTY__';
      }
      return;
    }

    const key = active.map((c) => c.id).join(',');
    if (!force && key === state.lastCueKey) return;

    state.lastCueKey = key;
    subtitleBoxEl.textContent = '';
    subtitleBoxEl.classList.remove('is-empty');
    active.forEach((cue) => {
      const div = document.createElement('div');
      div.className = 'subtitle-line';
      div.appendChild(SrtParser.renderCueTextSafe(cue.text, document));
      subtitleBoxEl.appendChild(div);
    });
  }

  function applySubtitleStyles() {
    const s = state.settings;
    const bottom = Math.max(2, Math.min(80, Number(s.bottomPercent) || 10));
    subtitleAnchorEl.style.bottom = `${bottom}%`;

    // 同時參考播放器實際寬度與高度，確保手機直屏(約11.5px)、手機橫屏全螢幕(約16px)、電腦(20~42px)在 100% 時都自然合身
    const w = state.stageWidth || stageEl.clientWidth || 360;
    const h = state.stageHeight || stageEl.clientHeight || 202;
    const rawBase = Math.min(w * 0.036, h * 0.044);
    const basePx = Math.max(11.5, Math.min(42, rawBase));
    const scale = Math.max(50, Math.min(200, Number(s.fontSizePercent) || 100)) / 100;
    const finalPx = Math.round(basePx * scale * 10) / 10;

    const opacity = Math.max(0, Math.min(100, Number(s.bgOpacity) ?? 68)) / 100;
    const bgStyle = opacity <= 0.01 ? 'transparent' : `rgba(8, 8, 12, ${opacity.toFixed(2)})`;

    let textShadow = 'none';
    if (s.textOutline === 'shadow') {
      textShadow = '0 2px 6px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.9)';
    } else if (s.textOutline === 'outline') {
      textShadow =
        '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, ' +
        '0 -1.5px 0 #000, 0 1.5px 0 #000, -1.5px 0 0 #000, 1.5px 0 0 #000, 0 2px 6px rgba(0,0,0,0.85)';
    }

    subtitleBoxEl.style.fontSize = `${finalPx}px`;
    subtitleBoxEl.style.color = s.textColor || '#ffffff';
    subtitleBoxEl.style.backgroundColor = bgStyle;
    subtitleBoxEl.style.textShadow = textShadow;
    subtitleBoxEl.style.fontWeight = s.fontBold ? '700' : '500';
  }

  function showToast(msg, ms = 1800) {
    subtitleToastEl.textContent = msg;
    subtitleToastEl.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      subtitleToastEl.classList.remove('is-visible');
    }, ms);
  }

  // ===== 雲端字幕庫 =====
  async function fetchCloudIndex(forceRefresh) {
    const listEl = $('subtitle-list');
    listEl.innerHTML = '<div class="list-empty">正在載入雲端字幕清單...</div>';

    try {
      const url = `./index.json${forceRefresh ? '?t=' + Date.now() : ''}`;
      const resp = await fetch(url, { cache: forceRefresh ? 'no-store' : 'default' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      state.subtitles = Array.isArray(data.subtitles) ? data.subtitles : [];
      $('cloud-count').textContent = String(state.subtitles.length);
      renderCategories();
      renderSubtitleList();
      handleInitialUrlParams();
    } catch (err) {
      listEl.innerHTML = `<div class="list-empty">無法讀取雲端字幕清單（${escapeHtml(err.message)}）</div>`;
    }
  }

  function handleInitialUrlParams() {
    if (state.currentVideoId) return;
    const params = new URLSearchParams(window.location.search);
    const vid = params.get('v');
    if (vid && /^[A-Za-z0-9_-]{11}$/.test(vid)) {
      const matched = state.subtitles.find((s) => s.videoId === vid);
      if (matched) {
        selectCloudSubtitle(matched, false);
      } else {
        loadYouTubeVideo(vid);
        updateNowPlayingBar(`YouTube 影片 (${vid})`, '未在雲端找到自動配對字幕，可從下方選擇或載入本機 .srt');
      }
    }
  }

  function renderCategories() {
    const wrap = $('category-pills');
    const prevScrollLeft = wrap.scrollLeft;
    const counts = new Map();
    for (const s of state.subtitles) {
      const cat = s.category || '未分類';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    // 依字幕數量由多到少排序（最熱門的 TAKANEKO TV 排最前面），同數量依筆畫/名稱排
    const cats = Array.from(counts.keys()).sort(
      (a, b) => (counts.get(b) - counts.get(a)) || a.localeCompare(b, 'zh-Hant')
    );
    const allCats = [['ALL', `全部 (${state.subtitles.length})`], ...cats.map((c) => [c, `${c} (${counts.get(c)})`])];

    wrap.innerHTML = allCats
      .map(
        ([val, label]) =>
          `<button type="button" class="cat-pill${state.selectedCategory === val ? ' is-active' : ''}" data-cat="${escapeHtml(val)}">${escapeHtml(label)}</button>`
      )
      .join('');

    wrap.scrollLeft = prevScrollLeft;

    wrap.querySelectorAll('.cat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.dataset.cat;
        renderCategories();
        renderSubtitleList();
      });
    });
  }

  function renderSubtitleList() {
    const listEl = $('subtitle-list');
    const q = state.searchQuery.toLowerCase();

    const filtered = state.subtitles.filter((item) => {
      const cat = item.category || '未分類';
      if (state.selectedCategory !== 'ALL' && cat !== state.selectedCategory) return false;
      if (!q) return true;
      const hay = `${item.title || ''} ${item.fileName || ''} ${cat} ${item.videoId || ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="list-empty">找不到符合條件的字幕</div>';
      return;
    }

    listEl.innerHTML = filtered
      .map((item) => {
        const isPlaying = state.currentSubMeta && state.currentSubMeta.path === item.path;
        const playBadge = item.videoId
          ? '<span class="badge badge-play">▶ 一鍵播放</span>'
          : '<span class="badge badge-subonly">📄 僅字幕檔</span>';
        const catBadge = `<span class="badge">${escapeHtml(item.category || '未分類')}</span>`;
        const activeBadge = isPlaying ? '<span class="badge badge-active">載入中</span>' : '';

        return `
          <button type="button" class="sub-card${isPlaying ? ' is-playing' : ''}" data-path="${escapeHtml(item.path)}">
            <div class="sub-card-title">${escapeHtml(item.title || item.fileName)}</div>
            <div class="sub-card-meta">${playBadge}${catBadge}${activeBadge}</div>
          </button>
        `;
      })
      .join('');

    const byPath = new Map(filtered.map((it) => [it.path, it]));
    listEl.querySelectorAll('.sub-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = byPath.get(btn.dataset.path);
        if (item) selectCloudSubtitle(item, true);
      });
    });
  }

  async function selectCloudSubtitle(item, scrollToPlayer) {
    if (scrollToPlayer) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    if (item.videoId) {
      loadYouTubeVideo(item.videoId);
    }

    showToast('正在載入字幕...');
    try {
      const encoded = item.path
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const resp = await fetch(`./${encoded}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const bytes = new Uint8Array(buf);

      applySubtitleBytes(bytes, {
        title: item.title || item.fileName,
        path: item.path,
        source: 'cloud',
        preferredEncoding: 'auto',
      });

      if (!item.videoId && !state.currentVideoId) {
        switchTab('custom');
        showToast('已載入字幕！請貼上對應 YouTube 網址開始觀看', 3000);
      } else {
        showToast(`已載入：${item.title || item.fileName}`);
      }
    } catch (err) {
      showToast(`字幕載入失敗：${err.message}`, 2800);
    }
  }

  async function loadLocalSrtFile(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const cleanTitle = file.name.replace(/\.srt$/i, '');
      applySubtitleBytes(bytes, {
        title: cleanTitle,
        path: null,
        source: 'local',
        preferredEncoding: 'auto',
      });
      $('local-file-status').textContent = `已載入：${file.name}`;
      showToast(`已載入本機字幕：${cleanTitle}`);
    } catch (err) {
      showToast(`讀取本機檔失敗：${err.message}`, 2600);
    }
  }

  function applySubtitleBytes(bytes, meta) {
    const { text, encoding } = SrtParser.decodeBytes(bytes, meta.preferredEncoding || 'auto');
    const cues = SrtParser.parseSrt(text);
    if (cues.length === 0) {
      showToast('找不到有效的 SRT 時間軸內容', 2500);
      return;
    }

    state.cues = cues;
    state.offsetSeconds = 0;
    state.currentSubMeta = {
      title: meta.title,
      path: meta.path || null,
      source: meta.source,
      rawBytes: bytes,
      encoding,
      preferredEncoding: meta.preferredEncoding || 'auto',
      cueCount: cues.length,
    };

    state.settings.enabled = true;
    $('encoding-select').value = state.currentSubMeta.preferredEncoding;
    updateOffsetReadouts();
    updateToggleSubLabels();
    updateNowPlayingBar(
      meta.title,
      `${meta.source === 'cloud' ? '雲端字幕' : '本機字幕'}・共 ${cues.length} 句・編碼 ${encoding.toUpperCase()}`
    );
    renderSubtitleList();
    renderSubtitleAtCurrentTime(true);
  }

  function updateNowPlayingBar(title, meta) {
    nowTitleEl.textContent = title;
    nowMetaEl.textContent = meta;
  }

  // ===== 全螢幕（支援 Android 橫屏鎖定 + iOS 劇院滿版降級） =====
  function isInFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement || state.isPseudoFullscreen);
  }

  async function toggleFullscreen() {
    if (isInFullscreen()) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }

  async function enterFullscreen() {
    try {
      if (stageEl.requestFullscreen) {
        await stageEl.requestFullscreen();
      } else if (stageEl.webkitRequestFullscreen) {
        stageEl.webkitRequestFullscreen();
      } else {
        // iPhone Safari 降級成 CSS 滿版劇院模式
        state.isPseudoFullscreen = true;
        stageEl.classList.add('is-pseudo-fullscreen');
        document.body.classList.add('is-locked-scroll');
      }
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (_) {
      state.isPseudoFullscreen = true;
      stageEl.classList.add('is-pseudo-fullscreen');
      document.body.classList.add('is-locked-scroll');
    }
    syncFullscreenUi();
  }

  async function exitFullscreen() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (_) {
      // ignore
    }
    state.isPseudoFullscreen = false;
    stageEl.classList.remove('is-pseudo-fullscreen');
    document.body.classList.remove('is-locked-scroll');
    fsDrawerEl.hidden = true;
    if (screen.orientation && screen.orientation.unlock) {
      try {
        screen.orientation.unlock();
      } catch (_) {}
    }
    syncFullscreenUi();
  }

  function syncFullscreenUi() {
    const active = isInFullscreen();
    $('btn-fullscreen').textContent = active ? '✕ 退出全螢幕' : '⛶ 含字幕全螢幕';
    if (!active) {
      fsDrawerEl.hidden = true;
      $('fs-hud').classList.remove('is-awake');
    }
    scheduleMetricsRefresh();
  }

  // ===== UI 事件綁定 =====
  function bindUiEvents() {
    // 分頁切換
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('jump-support-btn').addEventListener('click', () => {
      switchTab('support');
      document.querySelector('.library-column').scrollIntoView({ behavior: 'smooth' });
    });

    // 搜尋與刷新
    $('search-input').addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim();
      renderSubtitleList();
    });
    $('refresh-index-btn').addEventListener('click', () => fetchCloudIndex(true));

    // 分類膠囊列：支援電腦版滑鼠左鍵拖曳與滾輪左右捲動
    setupCategoryDragScroll();

    // 快速工具列
    $('btn-fullscreen').addEventListener('click', toggleFullscreen);
    $('fs-hud-exit').addEventListener('click', exitFullscreen);
    $('fs-hud-toggle').addEventListener('click', () => {
      const opening = fsDrawerEl.hidden;
      fsDrawerEl.hidden = !opening;
      $('fs-hud').classList.toggle('is-awake', opening);
    });

    document.addEventListener('fullscreenchange', syncFullscreenUi);
    document.addEventListener('webkitfullscreenchange', syncFullscreenUi);

    $('btn-toggle-sub').addEventListener('click', toggleSubtitleVisibility);
    $('fs-sub-toggle').addEventListener('click', toggleSubtitleVisibility);

    $('btn-toggle-settings').addEventListener('click', () => {
      const opening = settingsDrawerEl.hidden;
      settingsDrawerEl.hidden = !opening;
      $('btn-toggle-settings').classList.toggle('is-active', opening);
    });

    $('btn-share').addEventListener('click', shareCurrentVideo);

    // 全螢幕迷你抽屜控制
    $('fs-seek-back').addEventListener('click', () => seekBy(-10));
    $('fs-seek-fwd').addEventListener('click', () => seekBy(10));
    $('fs-play-toggle').addEventListener('click', togglePlayPause);
    $('fs-offset-minus').addEventListener('click', () => adjustOffset(-0.2, true));
    $('fs-offset-plus').addEventListener('click', () => adjustOffset(0.2, true));
    $('fs-size-minus').addEventListener('click', () => stepFontSize(-10));
    $('fs-size-plus').addEventListener('click', () => stepFontSize(10));
    $('fs-pos-up').addEventListener('click', () => stepBottomPos(3));
    $('fs-pos-down').addEventListener('click', () => stepBottomPos(-3));

    // 時間軸按鈕
    document.querySelectorAll('[data-offset-delta]').forEach((btn) => {
      btn.addEventListener('click', () => adjustOffset(parseFloat(btn.dataset.offsetDelta), false));
    });
    $('offset-reset').addEventListener('click', () => setOffset(0, false));

    // 外觀滑桿
    $('font-size').addEventListener('input', (e) => {
      state.settings.fontSizePercent = Number(e.target.value);
      $('font-size-val').textContent = `${state.settings.fontSizePercent}%`;
      applySubtitleStyles();
      saveSettings();
    });

    $('bottom-pos').addEventListener('input', (e) => {
      state.settings.bottomPercent = Number(e.target.value);
      $('bottom-pos-val').textContent = `${state.settings.bottomPercent}%`;
      applySubtitleStyles();
      saveSettings();
    });

    $('bg-opacity').addEventListener('input', (e) => {
      state.settings.bgOpacity = Number(e.target.value);
      $('bg-opacity-val').textContent = `${state.settings.bgOpacity}%`;
      applySubtitleStyles();
      saveSettings();
    });

    $('color-picker').addEventListener('input', (e) => {
      state.settings.textColor = e.target.value;
      syncColorDots();
      applySubtitleStyles();
      saveSettings();
    });

    document.querySelectorAll('[data-outline]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.textOutline = btn.dataset.outline;
        syncOutlineBtns();
        applySubtitleStyles();
        saveSettings();
      });
    });

    $('font-bold').addEventListener('change', (e) => {
      state.settings.fontBold = e.target.checked;
      applySubtitleStyles();
      saveSettings();
    });

    $('encoding-select').addEventListener('change', (e) => {
      if (!state.currentSubMeta || !state.currentSubMeta.rawBytes) return;
      const pref = e.target.value;
      const { text, encoding } = SrtParser.decodeBytes(state.currentSubMeta.rawBytes, pref);
      const cues = SrtParser.parseSrt(text);
      if (cues.length > 0) {
        state.cues = cues;
        state.currentSubMeta.encoding = encoding;
        state.currentSubMeta.preferredEncoding = pref;
        renderSubtitleAtCurrentTime(true);
        showToast(`已切換編碼：${encoding.toUpperCase()}`);
      }
    });

    $('reset-style-btn').addEventListener('click', () => {
      const keepEnabled = state.settings.enabled;
      state.settings = Object.assign({}, CONFIG.defaultSettings, { enabled: keepEnabled });
      syncStyleControls();
      applySubtitleStyles();
      saveSettings();
      showToast('已重設為預設外觀');
    });

    // 自訂 YouTube 連結
    $('load-custom-yt-btn').addEventListener('click', () => {
      const raw = $('custom-yt-input').value.trim();
      const vid = extractVideoIdFromInput(raw);
      if (!vid) {
        showToast('無法辨識 YouTube 網址或 11 碼影片 ID', 2400);
        return;
      }
      const matched = state.subtitles.find((s) => s.videoId === vid);
      if (matched) {
        selectCloudSubtitle(matched, true);
      } else {
        loadYouTubeVideo(vid);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        updateNowPlayingBar(
          state.currentSubMeta ? state.currentSubMeta.title : `自訂 YouTube 影片 (${vid})`,
          state.currentSubMeta ? `已配對目前載入的字幕（共 ${state.cues.length} 句）` : '已載入影片，可選擇雲端或本機 .srt 字幕'
        );
        showToast('已載入影片');
      }
    });

    // 本機 SRT 選檔與拖曳
    const dropzone = $('local-dropzone');
    const fileInput = $('local-file-input');
    dropzone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadLocalSrtFile(f);
      fileInput.value = '';
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadLocalSrtFile(f);
    });
  }

  function setupCategoryDragScroll() {
    const wrap = $('category-pills');
    if (!wrap) return;

    let isDown = false;
    let didDrag = false;
    let startX = 0;
    let startScrollLeft = 0;

    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDown = true;
      didDrag = false;
      startX = e.pageX;
      startScrollLeft = wrap.scrollLeft;
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      const dx = e.pageX - startX;
      if (!didDrag && Math.abs(dx) > 4) {
        didDrag = true;
        wrap.classList.add('is-dragging');
      }
      if (didDrag) {
        e.preventDefault();
        wrap.scrollLeft = startScrollLeft - dx;
      }
    });

    window.addEventListener('mouseup', () => {
      if (!isDown) return;
      isDown = false;
      wrap.classList.remove('is-dragging');
      // 稍後清除旗標，確保剛拖曳結束不會誤觸 click
      if (didDrag) {
        setTimeout(() => {
          didDrag = false;
        }, 0);
      }
    });

    wrap.addEventListener(
      'click',
      (e) => {
        if (didDrag) {
          e.preventDefault();
          e.stopPropagation();
          didDrag = false;
        }
      },
      true
    );

    // 滑鼠滾輪於分類列上直接橫向捲動
    wrap.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && wrap.scrollWidth > wrap.clientWidth) {
          e.preventDefault();
          wrap.scrollLeft += e.deltaY;
        }
      },
      { passive: false }
    );
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-pane').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.pane === tabName);
    });
  }

  function toggleSubtitleVisibility() {
    state.settings.enabled = !state.settings.enabled;
    saveSettings();
    updateToggleSubLabels();
    renderSubtitleAtCurrentTime(true);
    showToast(state.settings.enabled ? '外掛字幕：開啟' : '外掛字幕：已隱藏');
  }

  function updateToggleSubLabels() {
    $('btn-toggle-sub').textContent = state.settings.enabled ? '💬 字幕：開' : '💬 字幕：關';
    $('fs-sub-toggle').textContent = state.settings.enabled ? '字幕：開' : '字幕：關';
  }

  function adjustOffset(delta, toast) {
    setOffset(state.offsetSeconds + delta, toast);
  }

  function setOffset(val, toast) {
    state.offsetSeconds = Math.max(-600, Math.min(600, Math.round(val * 100) / 100));
    updateOffsetReadouts();
    renderSubtitleAtCurrentTime(true);
    if (toast) {
      const sign = state.offsetSeconds > 0 ? '+' : '';
      showToast(`時間軸：${sign}${state.offsetSeconds.toFixed(1)}s`);
    }
  }

  function updateOffsetReadouts() {
    const sign = state.offsetSeconds > 0 ? '+' : '';
    const txt = `${sign}${state.offsetSeconds.toFixed(1)}s`;
    $('offset-display').textContent = txt;
    $('fs-offset-readout').textContent = txt;
  }

  function stepFontSize(delta) {
    const next = Math.max(50, Math.min(200, (Number(state.settings.fontSizePercent) || 100) + delta));
    state.settings.fontSizePercent = next;
    syncStyleControls();
    applySubtitleStyles();
    saveSettings();
    showToast(`字體大小：${next}%`);
  }

  function stepBottomPos(delta) {
    const next = Math.max(2, Math.min(80, (Number(state.settings.bottomPercent) || 10) + delta));
    state.settings.bottomPercent = next;
    syncStyleControls();
    applySubtitleStyles();
    saveSettings();
    showToast(`字幕高度：${next}%`);
  }

  function seekBy(deltaSec) {
    if (!state.ytPlayer || typeof state.ytPlayer.getCurrentTime !== 'function') return;
    const target = Math.max(0, state.ytPlayer.getCurrentTime() + deltaSec);
    state.ytPlayer.seekTo(target, true);
    renderSubtitleAtCurrentTime(true);
  }

  function togglePlayPause() {
    if (!state.ytPlayer || typeof state.ytPlayer.getPlayerState !== 'function') return;
    if (state.ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING) {
      state.ytPlayer.pauseVideo();
    } else {
      state.ytPlayer.playVideo();
    }
  }

  async function shareCurrentVideo() {
    if (!state.currentVideoId) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?v=${encodeURIComponent(state.currentVideoId)}`;
    const shareTitle = state.currentSubMeta ? `${state.currentSubMeta.title}｜TakanakoSUB` : 'TakanakoSUB 外掛字幕';

    if (navigator.share) {
      try {
        await navigator.share({ title: shareTitle, url: shareUrl });
        return;
      } catch (_) {
        // 使用者取消或瀏覽器不允許時退回複製
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('已複製本集分享連結！');
    } catch (_) {
      prompt('請複製以下本集分享連結：', shareUrl);
    }
  }

  function renderColorPresets() {
    const row = $('color-row');
    const picker = $('color-picker');
    (CONFIG.colorPresets || []).forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-dot';
      btn.dataset.color = preset.value;
      btn.title = preset.label;
      btn.style.background = preset.value;
      btn.addEventListener('click', () => {
        state.settings.textColor = preset.value;
        picker.value = preset.value;
        syncColorDots();
        applySubtitleStyles();
        saveSettings();
      });
      row.insertBefore(btn, picker);
    });
  }

  function syncStyleControls() {
    $('font-size').value = state.settings.fontSizePercent;
    $('font-size-val').textContent = `${state.settings.fontSizePercent}%`;
    $('bottom-pos').value = state.settings.bottomPercent;
    $('bottom-pos-val').textContent = `${state.settings.bottomPercent}%`;
    $('bg-opacity').value = state.settings.bgOpacity;
    $('bg-opacity-val').textContent = `${state.settings.bgOpacity}%`;
    $('color-picker').value = state.settings.textColor || '#ffffff';
    $('font-bold').checked = Boolean(state.settings.fontBold);
    updateToggleSubLabels();
    syncColorDots();
    syncOutlineBtns();
  }

  function syncColorDots() {
    const cur = (state.settings.textColor || '#ffffff').toLowerCase();
    document.querySelectorAll('.color-dot').forEach((d) => {
      d.classList.toggle('is-selected', d.dataset.color.toLowerCase() === cur);
    });
  }

  function syncOutlineBtns() {
    document.querySelectorAll('[data-outline]').forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.outline === state.settings.textOutline);
    });
  }

  function renderSupportSection() {
    const d = CONFIG.donations;
    const active = (d.methods || []).filter((m) => m.enabled && m.url && m.url.trim());
    const primaryUrl = active.length > 0 ? active[0].url.trim() : '';
    const qrActive = Boolean(d.qrCode && d.qrCode.enabled && d.qrCode.imagePath);

    const methodsHtml =
      active.length > 0
        ? active
            .map(
              (m) => `
            <div class="donate-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size:14.5px;">${escapeHtml(m.name)}</strong>
                ${m.badge ? `<span class="badge badge-active">${escapeHtml(m.badge)}</span>` : ''}
              </div>
              <div style="font-size:12px;color:#9ca3af;">${escapeHtml(m.description || '')}</div>
              <a class="donate-cta" href="${escapeHtml(m.url)}" target="_blank" rel="noopener noreferrer">☕ 點此直接前往贊助頁面 ↗</a>
              <div class="donate-url-row">
                <a class="donate-url-link" href="${escapeHtml(m.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.url)}</a>
                <button type="button" class="donate-copy-btn" data-copy-url="${escapeHtml(m.url)}">複製網址</button>
              </div>
            </div>
          `
            )
            .join('')
        : `
          <div class="donate-placeholder">
            <strong>贊助管道籌備中（預留區）</strong>
            日後申請完 Portaly、綠界、歐付寶或 Ko-fi 後，開啟 <code>web/site-config.js</code> 填入連結並設為 <code>enabled: true</code> 即可啟用。
          </div>
        `;

    const qrImgHtml = `<img src="${escapeHtml(d.qrCode.imagePath)}" alt="贊助 QR Code" />`;
    const qrHtml = qrActive
      ? `<div class="qr-box">
          ${primaryUrl ? `<a href="${escapeHtml(primaryUrl)}" target="_blank" rel="noopener noreferrer" title="點擊開啟贊助連結">${qrImgHtml}</a>` : qrImgHtml}
          <div style="font-size:12px;color:#d1d5db;margin-top:6px;">${escapeHtml(d.qrCode.label || '')}（電腦可掃碼・手機可直接點擊上方按鈕或此圖開啟）</div>
        </div>`
      : '';

    const container = $('support-container');
    container.innerHTML = `
      <div class="donate-hero">
        <div style="font-size:15px;font-weight:800;margin-bottom:5px;">${escapeHtml(d.headline)}</div>
        <div style="font-size:12.5px;color:#d1d5db;">${escapeHtml(d.message)}</div>
      </div>
      ${methodsHtml}
      ${qrHtml}
    `;

    container.querySelectorAll('[data-copy-url]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const u = btn.dataset.copyUrl;
        try {
          await navigator.clipboard.writeText(u);
          btn.textContent = '已複製！';
          showToast('已複製贊助網址！');
          setTimeout(() => {
            btn.textContent = '複製網址';
          }, 1600);
        } catch (_) {
          prompt('請複製以下贊助網址：', u);
        }
      });
    });
  }

  function extractVideoIdFromInput(input) {
    if (!input) return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;
    try {
      const u = new URL(input);
      if (u.hostname.includes('youtu.be')) {
        const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
        return /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
      }
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/^\/(?:embed|live|shorts)\/([A-Za-z0-9_-]{11})/);
      if (m) return m[1];
    } catch (_) {
      // ignore
    }
    return null;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  init();
})();
