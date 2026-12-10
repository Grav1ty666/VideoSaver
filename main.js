const { app, BrowserWindow, WebContentsView, ipcMain, dialog, session, shell, powerSaveBlocker, Menu, clipboard, screen, webContents, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { downloadM3u8, downloadFile, cancelDownload, probeM3u8 } = require('./downloader');
const cast = require('./cast');

let mainWindow = null;
const sniffPages = new Map();
let nextSniffPageId = 0;

// ---------------- 浏览历史（持久化到 userData/history.json） ----------------
const historyFile = () => path.join(app.getPath('userData'), 'history.json');
let history = [];

function loadHistory() {
  try {
    history = JSON.parse(fs.readFileSync(historyFile(), 'utf8'));
    if (!Array.isArray(history)) history = [];
  } catch (e) { history = []; }
}

function saveHistory() {
  try { fs.writeFileSync(historyFile(), JSON.stringify(history)); } catch (e) { /* ignore */ }
}

// ---------------- 已下载内容（持久化到 userData/downloaded.json） ----------------
const downloadedFile = () => path.join(app.getPath('userData'), 'downloaded.json');
let downloaded = [];

function loadDownloaded() {
  try {
    downloaded = JSON.parse(fs.readFileSync(downloadedFile(), 'utf8'));
    if (!Array.isArray(downloaded)) downloaded = [];
  } catch (e) { downloaded = []; }
}

function saveDownloaded() {
  try { fs.writeFileSync(downloadedFile(), JSON.stringify(downloaded)); } catch (e) { /* ignore */ }
}

function recordDownloaded(filePath) {
  if (!filePath) return;
  let size = 0;
  try { size = fs.statSync(filePath).size; } catch (e) { /* ignore */ }
  const item = {
    path: filePath,
    name: path.basename(filePath),
    fileUrl: pathToFileURL(filePath).href,
    time: Date.now(),
    size
  };
  downloaded = downloaded.filter((d) => d.path !== filePath);
  downloaded.unshift(item);
  saveDownloaded();
}

function deleteDownloaded(filePath) {
  downloaded = downloaded.filter((d) => d.path !== filePath);
  saveDownloaded();
}

// 一键清空：仅清除已下载记录，保留本地文件，防止误删
function clearDownloaded() {
  downloaded = [];
  saveDownloaded();
}

// ---------------- 设置（持久化到 userData/settings.json） ----------------
const DEFAULT_SETTINGS = {
  theme: 'light',          // light | dark
  lang: 'zh',              // zh | en
  homepage: 'about:blank',
  blankHomepageDefaultMigrated: true,
  skipAds: true,
  adThreshold: 120,        // 秒，短于此的视频按广告处理
};
let appSettings = { ...DEFAULT_SETTINGS };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    appSettings = { ...DEFAULT_SETTINGS, ...s };
    if (!s.blankHomepageDefaultMigrated) {
      if (['https://www.bing.com', 'https://www.bing.com/'].includes(s.homepage)) {
        appSettings.homepage = DEFAULT_SETTINGS.homepage;
      }
      appSettings.blankHomepageDefaultMigrated = true;
      saveSettings();
    }
  } catch (e) { /* ignore */ }
}
function saveSettings() {
  try { fs.writeFileSync(settingsFile(), JSON.stringify(appSettings)); } catch (e) { /* ignore */ }
}

function classifyUrl(url, contentType = '') {
  const full = url.toLowerCase();
  const u = full.split(/[?#]/)[0];
  const ct = (contentType || '').toLowerCase();
  // 只嗅探 m3u8（mp4 等直链多为广告，不再嗅探）
  // .m3u8 可能出现在路径或查询参数中（有些站点不以 .m3u8 结尾）
  if (u.endsWith('.m3u8') || u.endsWith('.m3u') || full.includes('.m3u8') || ct.includes('mpegurl')) return 'm3u8';
  return null;
}

// ---------------- 广告跳过 / 画质切换脚本（注入到所有 frame，含广告 iframe） ----------------
// 注意：性能优先——只查询少量相关元素，且用 requestIdleCallback 在空闲时执行，避免卡顿
const HELPER_SCRIPT = `(function () {
  if (window.__adSkipHelper) return;
  window.__adSkipHelper = true;

  var AD_MAX = __AD_MAX__; // 秒，短于此的视频按广告处理（由设置注入）
  var skipTextRe = /(跳过|跳過|skip|关闭广告|關閉廣告)/i;
  var skipAttrRe = /(skip[-_]?(ad|btn|button)?|ad[-_]?skip|jump[-_]?ad|close[-_]?ad|ad[-_]?close)/i;
  var qualityRe = /^(1080p?|2160p?|4k|超清|蓝光|藍光|原画|原畫|超高清)$/i;
  var qualityClicked = false;
  var tick = 0;

  function clickableSize(el) {
    var r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && r.width < 400 && r.height < 160;
  }

  function scan() {
    const focused = document.activeElement;
    if (focused?.isContentEditable || focused?.matches('input, textarea')) return;
    try {
      tick++;
      // 关键优化：只查询可能相关的元素，避免 querySelectorAll('*') 全量遍历导致卡顿
      var els = document.querySelectorAll('button, a, [role="button"], [class*="skip"], [id*="skip"], [class*="ad"], [id*="ad"], [aria-label], [title]');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        var txt = (el.textContent || '').trim();
        if (txt && txt.length > 20) continue;
        // 属性匹配（class/id/aria-label/title，可命中无文字的图标按钮）
        var attrStr = (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '') + ' ' +
          (el.getAttribute ? (el.getAttribute('aria-label') || '') : '') + ' ' + (el.title || '');
        var byText = txt && skipTextRe.test(txt);
        var byAttr = skipAttrRe.test(attrStr);
        if ((byText || byAttr) && clickableSize(el)) {
          try { el.click(); } catch (e) {}
        }
        // 自动切最高画质（只点一次）
        if (!qualityClicked && txt && txt.length <= 8 && qualityRe.test(txt) && clickableSize(el)) {
          try { el.click(); qualityClicked = true; } catch (e) {}
        }
      }
      // 视频快进每 3 个 tick 才执行一次，进一步降低开销
      if (tick % 3 === 0) {
        var vids = document.querySelectorAll('video');
        for (var j = 0; j < vids.length; j++) {
          var v = vids[j];
          // 悬停缩略预览等小尺寸视频不按广告处理：
          // 视频列表中鼠标悬停出现的预览小窗通常很小（< 480x260），
          // 只有主播放器级别的大尺寸视频才做广告快进，避免误伤预览
          var vr = v.getBoundingClientRect();
          if (vr.width < 480 || vr.height < 260) continue;
          if (v.duration && isFinite(v.duration) && v.duration > 0 && v.duration < AD_MAX) {
            try {
              v.muted = true;
              v.playbackRate = 16;
              if (v.duration - v.currentTime > 1.5) v.currentTime = Math.max(0, v.duration - 0.5);
            } catch (e) {}
          }
        }
      }
    } catch (e) {}
  }

  // 用 requestIdleCallback 在浏览器空闲时扫描，不阻塞渲染；间隔 1500ms
  // 网页失去焦点时暂停广告辅助扫描。
  function loop() {
    if (!document.hasFocus()) {
      setTimeout(loop, 2500);
      return;
    }
    if (window.requestIdleCallback) {
      try { requestIdleCallback(scan, { timeout: 1500 }); } catch (e) { scan(); }
    } else {
      scan();
    }
    setTimeout(loop, 1500);
  }
  loop();
})();`;

function injectHelper(contents) {
  if (!appSettings.skipAds) return;
  const src = HELPER_SCRIPT.replace('__AD_MAX__', String(appSettings.adThreshold || 120));
  const doInject = () => {
    try {
      for (const frame of contents.mainFrame.framesInSubtree) {
        frame.executeJavaScript(src).catch(() => {});
      }
    } catch (e) { /* ignore */ }
  };
  contents.on('did-frame-finish-load', doInject);
  contents.on('did-navigate-in-page', doInject);
}

// Let the page initiate its media requests. Muted playback avoids unexpected audio.
const MEDIA_DISCOVERY = `(() => {
  const focused = document.activeElement;
  if (focused?.isContentEditable || focused?.matches('input, textarea')) return;
  const attempted = window.__vsMediaDiscovery ??= new WeakSet();
  let player;
  let largestArea = 0;
  for (const video of document.querySelectorAll('video')) {
    if (!video.currentSrc && !video.src && !video.srcObject && !video.querySelector('source[src]')) continue;
    const bounds = video.getBoundingClientRect();
    const area = bounds.width * bounds.height;
    if (area > largestArea) {
      player = video;
      largestArea = area;
    }
  }
  if (!player || attempted.has(player) || !player.paused || player.ended || player.played.length) return;
  attempted.add(player);
  const wasMuted = player.muted;
  player.muted = true;
  player.play().catch(() => { if (player.paused) player.muted = wasMuted; });
})()`;

let activeSniffGuest = null;
let mediaScan = null;

function stopMediaScan() {
  if (mediaScan) clearTimeout(mediaScan.timer);
  mediaScan = null;
}

function startMediaScan(page, restart = false) {
  if (!page || page.webContentsId !== activeSniffGuest || !/^https?:/i.test(page.url)) return;
  if (!restart && mediaScan?.page === page) return;
  stopMediaScan();
  const scan = { page, timer: null, remaining: 40 };
  mediaScan = scan;

  async function check() {
    if (mediaScan !== scan || page.seen.size || scan.remaining-- <= 0) return;
    const guest = webContents.fromId(page.webContentsId);
    if (!guest || guest.isDestroyed()) return;
    try {
      await Promise.allSettled(guest.mainFrame.framesInSubtree.map((frame) =>
        frame.executeJavaScript(MEDIA_DISCOVERY)
      ));
    } catch { /* A frame can be replaced during navigation. */ }
    if (mediaScan === scan) scan.timer = setTimeout(check, 750);
  }

  scan.timer = setTimeout(check, restart ? 0 : 100);
}

function setSniffPage(webContentsId, host, url, tabId) {
  const page = { webContentsId, pageId: ++nextSniffPageId, host, url, tabId, seen: new Set() };
  sniffPages.set(webContentsId, page);
  if (!host.isDestroyed()) host.send('sniffer-page', { webContentsId, pageId: page.pageId, url, tabId });
  startMediaScan(page);
}

function trackSniffTab(contents, host, tabId) {
  const id = contents.id;
  const update = (url) => setSniffPage(id, host, url, tabId);
  update(contents.getURL());

  contents.on('did-navigate', (_event, url) => update(url));
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame && sniffPages.get(id)?.url !== url) update(url);
  });
  contents.once('destroyed', () => {
    sniffPages.delete(id);
    if (activeSniffGuest === id) {
      activeSniffGuest = null;
      stopMediaScan();
    }
  });
}

function reportSniffed(page, url, type, referrer) {
  if (sniffPages.get(page.webContentsId) !== page || page.host.isDestroyed() || page.seen.has(url)) return;
  page.seen.add(url);
  const source = { webContentsId: page.webContentsId, pageId: page.pageId, url };
  page.host.send('m3u8-found', { ...source, type, referrer });
  if (type === 'm3u8') {
    probeM3u8({ url, referrer }).then((info) => {
      if (sniffPages.get(page.webContentsId) === page && !page.host.isDestroyed()) {
        page.host.send('m3u8-info', { ...info, ...source });
      }
    }).catch(() => {});
  }
}

function setupSniffer() {
  const requests = new Map();
  const filter = { urls: ['http://*/*', 'https://*/*'] };
  const { webRequest } = session.defaultSession;

  webRequest.onBeforeRequest(filter, (details, callback) => {
    const page = sniffPages.get(details.webContentsId);
    // Keep the original page across redirects. Old in-flight requests must not enter a new page.
    if (page && details.method === 'GET' && !requests.has(details.id)) {
      requests.set(details.id, { page, referrer: details.referrer || '' });
    }
    callback({});
  });
  webRequest.onSendHeaders(filter, (details) => {
    const request = requests.get(details.id);
    if (!request) return;
    const referer = Object.keys(details.requestHeaders).find((key) => key.toLowerCase() === 'referer');
    request.referrer = referer ? details.requestHeaders[referer] : (details.referrer || '');
  });
  webRequest.onHeadersReceived(filter, (details, callback) => {
    const request = requests.get(details.id);
    if (request && ((details.statusCode >= 200 && details.statusCode < 300) || details.statusCode === 304)) {
      const headers = details.responseHeaders || {};
      const contentType = Object.keys(headers).find((key) => key.toLowerCase() === 'content-type');
      const type = classifyUrl(details.url, contentType ? headers[contentType][0] : '');
      if (type) reportSniffed(request.page, details.url, type, request.referrer);
    }
    callback({});
  });
  const forget = (details) => requests.delete(details.id);
  webRequest.onCompleted(filter, forget);
  webRequest.onErrorOccurred(filter, forget);
}

// ---------------- 主窗口 ----------------
function createMainWindow() {
  // Electron 的显示器工作区和窗口尺寸都使用 DIP。
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const windowWidth = Math.min(1360, width);
  const windowHeight = Math.min(900, height);
  mainWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    x: x + Math.floor((width - windowWidth) / 2),
    y: y + Math.floor((height - windowHeight) / 2),
    title: 'VideoSaver',
    icon: path.join(__dirname, 'app.ico'),
    backgroundColor: '#fbfcff',
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', () => {
    for (const tab of browserTabs.values()) tab.webContents.close();
    browserTabs.clear();
    activeBrowserTab = null;
    browserLayout = null;
    browserFullscreen = false;
  });

  mainWindow.on('resize', syncBrowserView);
  mainWindow.on('closed', () => { mainWindow = null; currentBrowserView = null; });
}

const browserTabs = new Map();
let activeBrowserTab = null;
let browserLayout = null;
let browserFullscreen = false;
let currentBrowserView = null;
let pendingBackdrop;
let backdropSequence = 0;

function syncBrowserView() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const view = browserTabs.get(activeBrowserTab);
  const content = mainWindow.getContentBounds();
  const { x, y, width, height } = browserFullscreen
    ? { x: 0, y: 0, width: content.width, height: content.height }
    : (browserLayout?.bounds || { x: 0, y: 0, width: 0, height: 0 });
  if (currentBrowserView && currentBrowserView !== view) currentBrowserView.setVisible(false);
  currentBrowserView = view || null;
  if (!view) return;
  const bounds = {
    x: Math.max(0, x), y: Math.max(0, y),
    width: Math.max(0, Math.min(width, content.width - x)),
    height: Math.max(0, Math.min(height, content.height - y))
  };
  view.setBounds(bounds);
  view.setVisible((browserFullscreen || (!browserLayout?.blank &&
    (!browserLayout?.covered || pendingBackdrop?.view === view))) && bounds.width > 0 && bounds.height > 0);
}

function attachBrowserTab(id, url, host) {
  if (browserTabs.has(id)) return;
  const view = new WebContentsView({ webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: true
  } });
  const contents = view.webContents;
  browserTabs.set(id, view);
  view.setVisible(false);
  contents.setAudioMuted(id !== activeBrowserTab);
  mainWindow.contentView.addChildView(view);
  const send = (name, params) => {
    if (!host.isDestroyed()) host.send('browser-tab-event', { id, name, ...params });
  };
  trackSniffTab(contents, host, id);
  injectHelper(contents);
  contents.setWindowOpenHandler(({ url: link }) => {
    if (!host.isDestroyed()) host.send('open-url', link);
    return { action: 'deny' };
  });
  contents.on('did-start-loading', () => send('loading'));
  contents.on('did-stop-loading', () => send('loaded'));
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame) send('navigating');
  });
  const sendNavigation = (name, url) => {
    const history = contents.navigationHistory;
    send(name, { url, canGoBack: history.canGoBack(), canGoForward: history.canGoForward() });
  };
  contents.on('did-navigate', (_event, url) => sendNavigation('navigated', url));
  contents.on('did-navigate-in-page', (_event, url, main) => {
    if (main) sendNavigation('navigated-in-page', url);
  });
  contents.on('page-title-updated', (_event, title) => send('title', { title }));
  contents.on('enter-html-full-screen', () => {
    if (activeBrowserTab !== id) return;
    browserFullscreen = true;
    syncBrowserView();
  });
  contents.on('leave-html-full-screen', () => {
    browserFullscreen = false;
    syncBrowserView();
  });
  contents.on('context-menu', (e, params) => {
    const openNewTab = (url, activate) => {
      if (!url) return;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(activate ? 'open-url' : 'open-url-bg', url);
      }
    };
    const items = [];
    if (params.selectionText) {
      items.push({ label: '复制', click: () => { try { clipboard.writeText(params.selectionText); } catch (e) {} } });
      items.push({ type: 'separator' });
    }
    if (params.linkURL) {
      items.push({ label: '在新标签页打开', click: () => openNewTab(params.linkURL, true) });
      items.push({ label: '在新后台标签页打开', click: () => openNewTab(params.linkURL, false) });
      items.push({ label: '复制链接地址', click: () => { try { clipboard.writeText(params.linkURL); } catch (e) {} } });
      items.push({ type: 'separator' });
    }
    if (params.mediaType === 'image' && params.srcURL) {
      items.push({ label: '在新标签页打开图片', click: () => openNewTab(params.srcURL, true) });
      items.push({ label: '复制图片地址', click: () => { try { clipboard.writeText(params.srcURL); } catch (e) {} } });
      items.push({ type: 'separator' });
    }
    items.push({ label: '后退', enabled: !!contents.navigationHistory.canGoBack(), click: () => { try { contents.navigationHistory.goBack(); } catch (e) {} } });
    items.push({ label: '前进', enabled: !!contents.navigationHistory.canGoForward(), click: () => { try { contents.navigationHistory.goForward(); } catch (e) {} } });
    items.push({ label: '重新加载', click: () => { try { contents.reload(); } catch (e) {} } });
    items.push({ type: 'separator' });
    items.push({ label: '新建标签页', click: () => openNewTab('about:blank', true) });
    try {
      Menu.buildFromTemplate(items).popup({ window: mainWindow });
    } catch (e) { /* ignore */ }
  });
  syncBrowserView();
  contents.loadURL(url).catch(() => {});
}

ipcMain.on('browser-create', (event, id, url) => {
  if (event.sender === mainWindow?.webContents && Number.isSafeInteger(id) && typeof url === 'string') {
    attachBrowserTab(id, url, event.sender);
  }
});
ipcMain.on('browser-select', (event, id) => {
  if (event.sender !== mainWindow?.webContents || !browserTabs.has(id)) return;
  activeBrowserTab = id;
  for (const [tabId, view] of browserTabs) view.webContents.setAudioMuted(tabId !== id);
  syncBrowserView();
});
ipcMain.on('browser-close', (event, id) => {
  if (event.sender !== mainWindow?.webContents) return;
  const view = browserTabs.get(id);
  if (!view) return;
  if (activeBrowserTab === id) {
    activeBrowserTab = null;
    browserFullscreen = false;
  }
  browserTabs.delete(id);
  syncBrowserView();
  mainWindow.contentView.removeChildView(view);
  view.webContents.close();
});
function finishBackdrop(id) {
  if (pendingBackdrop?.id !== id) return;
  clearTimeout(pendingBackdrop.timer);
  pendingBackdrop = null;
  syncBrowserView();
}

ipcMain.on('browser-backdrop-ready', (event, id) => {
  if (event.sender === mainWindow?.webContents) finishBackdrop(id);
});

ipcMain.on('browser-layout', (event, layout) => {
  if (event.sender !== mainWindow?.webContents) return;
  const wasCovered = browserLayout?.covered;
  browserLayout = layout;
  const view = currentBrowserView;
  if (layout.covered && !wasCovered && view?.getVisible()) {
    const host = event.sender;
    const id = ++backdropSequence;
    pendingBackdrop = { id, view, timer: setTimeout(() => finishBackdrop(id), 350) };
    view.webContents.capturePage().then((image) => {
      if (pendingBackdrop?.id !== id || currentBrowserView !== view || host.isDestroyed()) return;
      if (image.isEmpty()) return finishBackdrop(id);
      host.send('browser-backdrop', 'data:image/jpeg;base64,' + image.toJPEG(80).toString('base64'), id);
    }).catch(() => finishBackdrop(id));
  } else if (!layout.covered && wasCovered) {
    if (pendingBackdrop) finishBackdrop(pendingBackdrop.id);
    event.sender.send('browser-backdrop', '');
  }
  syncBrowserView();
});
ipcMain.on('browser-action', (event, id, action, url) => {
  if (event.sender !== mainWindow?.webContents) return;
  const contents = browserTabs.get(id)?.webContents;
  if (!contents) return;
  if (action === 'load' && typeof url === 'string') contents.loadURL(url).catch(() => {});
  else if (action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  else if (action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
  else if (action === 'reload') contents.reload();
});

ipcMain.handle('shortcut-metadata', async (event, url) => {
  if (event.sender !== mainWindow?.webContents || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const response = await net.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(4500) });
    if (!response.ok || !response.headers.get('content-type')?.includes('html') || !response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    try {
      while (html.length < 131072 && !/<\/head\s*>/i.test(html)) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return { url: response.url, html: html.slice(0, 131072) };
  } catch {
    return null;
  }
});

ipcMain.on('app-quit', () => {
  try { cast && cast.shutdown && cast.shutdown(); } catch (e) { /* ignore */ }
  app.quit();
});
ipcMain.handle('app-version', () => app.getVersion());

app.whenReady().then(() => {
  loadHistory();
  loadSettings();
  loadDownloaded();
  setupSniffer();
  setupCast();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  // 退出时安全关闭：HTTP 服务、探测 socket、投屏会话，释放端口
  try { cast.shutdown(); } catch (e) { /* ignore */ }
  if (castPsbId >= 0) { try { powerSaveBlocker.stop(castPsbId); } catch (e) { /* ignore */ } }
});

// ---------------- IPC ----------------

ipcMain.on('select-sniffer-tab', (event, webContentsId, restart) => {
  if (mainWindow?.webContents !== event.sender) return;
  const page = sniffPages.get(webContentsId);
  if (page?.host !== event.sender) {
    activeSniffGuest = null;
    stopMediaScan();
    return;
  }
  activeSniffGuest = webContentsId;
  startMediaScan(page, restart);
});

ipcMain.on('reset-sniffer', (event, { webContentsId, pageId }) => {
  const page = sniffPages.get(webContentsId);
  if (page?.host === event.sender && page.pageId === pageId) {
    setSniffPage(webContentsId, page.host, page.url, page.tabId);
  }
});

// ---------------- 历史记录 IPC ----------------
ipcMain.handle('history-get', () => history);

ipcMain.on('history-add', (event, { url, title }) => {
  if (!url || url === 'about:blank') return;
  // 同一 URL 只保留最新一条
  history = history.filter((h) => h.url !== url);
  history.unshift({ url, title: title || url, time: Date.now() });
  if (history.length > 500) history.length = 500;
  saveHistory();
});

ipcMain.on('history-delete', (event, url) => {
  history = history.filter((h) => h.url !== url);
  saveHistory();
});

ipcMain.on('history-clear', () => {
  history = [];
  saveHistory();
});

// ---------------- 设置 IPC ----------------
ipcMain.handle('settings-get', () => appSettings);

ipcMain.handle('settings-update', (event, patch) => {
  appSettings = { ...appSettings, ...patch };
  saveSettings();
  return appSettings;
});

// ---------------- 缓存查询 / 清除 ----------------
// 仅清理浏览器 HTTP 缓存相关目录，不删 Local Storage，避免登录态丢失
const CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'blob_storage'];

function duDir(dir) {
  let total = 0;
  try {
    const st = fs.statSync(dir);
    if (!st.isDirectory()) return st.size;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      try {
        if (entry.isDirectory()) total += duDir(p);
        else total += fs.statSync(p).size;
      } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore */ }
  return total;
}

function getCacheInfo() {
  const cacheRoot = app.getPath('userData');
  let size = 0;
  for (const d of CACHE_DIRS) size += duDir(path.join(cacheRoot, d));
  const tmp = app.getPath('temp');
  try {
    for (const f of fs.readdirSync(tmp)) {
      if (f.startsWith('m3u8dl-')) size += duDir(path.join(tmp, f));
    }
  } catch (e) { /* ignore */ }
  return { cacheDir: cacheRoot, size };
}

async function clearCache() {
  try { if (session.defaultSession.clearCache) await session.defaultSession.clearCache(); } catch (e) { /* ignore */ }
  const cacheRoot = app.getPath('userData');
  for (const d of CACHE_DIRS) {
    fs.rm(path.join(cacheRoot, d), { recursive: true, force: true }, () => {});
  }
  const tmp = app.getPath('temp');
  try {
    for (const f of fs.readdirSync(tmp)) {
      if (f.startsWith('m3u8dl-')) fs.rm(path.join(tmp, f), { recursive: true, force: true }, () => {});
    }
  } catch (e) { /* ignore */ }
  return getCacheInfo();
}

ipcMain.handle('cache-info', () => getCacheInfo());
ipcMain.handle('cache-clear', async () => clearCache());

// ---------------- 已下载内容 IPC ----------------
ipcMain.handle('downloaded-get', () => downloaded);
ipcMain.handle('downloaded-local-video', async (event, filePath) => {
  if (event.sender !== mainWindow?.webContents || typeof filePath !== 'string' ||
      !path.isAbsolute(filePath) || !downloaded.some((item) => item.path === filePath)) return null;
  const url = pathToFileURL(filePath);
  if (url.hostname) return null;
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile() ? url.href : null;
  } catch {
    return null;
  }
});
ipcMain.handle('downloaded-delete', (event, payload) => {
  // 兼容旧参数（纯字符串）与新参数 { path, deleteFile }
  const filePath = typeof payload === 'string' ? payload : payload.path;
  const deleteFile = typeof payload === 'object' && !!payload.deleteFile;
  deleteDownloaded(filePath);
  if (deleteFile) {
    try { fs.rmSync(filePath, { force: true }); } catch (e) { /* ignore */ }
  }
  return downloaded;
});
ipcMain.handle('downloaded-clear', () => {
  clearDownloaded();
  return downloaded;
});
ipcMain.on('open-folder', (event, filePath) => {
  try { shell.showItemInFolder(filePath); } catch (e) { /* ignore */ }
});

function makeId() {
  return 'dl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function fileNameFor(title = '') {
  const fallback = () => '视频_' + new Date().toISOString().slice(0, 19).replace(/[:T-]/g, '');
  let name = title
    .replace(/\b(?:(?:https?|ftp):\/\/|www\.)[^\s<>"'）】》]+/gi, ' ')
    .replace(/\b(?:[a-z\d-]+\.)+[a-z]{2,}(?:[/:?#][^\s<>"'）】》]*)?/gi, ' ')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[ ._–—-]+|[ ._–—-]+$/g, '')
    .replace(/\.(?:mp4|ts|m3u8|mkv|mov|flv|webm)$/i, '')
    .slice(0, 120)
    .replace(/[ ._–—-]+$/g, '');
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = '';
  return (name || fallback()) + '.mp4';
}

ipcMain.handle('download-m3u8', async (event, { url, type, referrer, title }) => {
  const isM3u8 = type !== 'file';
  let defaultPath = fileNameFor(title);
  let filePath;
  for (;;) {
    const selection = await dialog.showSaveDialog(mainWindow, {
      title: '选择 MP4 视频保存位置',
      defaultPath,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }]
    });
    if (selection.canceled || !selection.filePath) return { started: false };
    filePath = selection.filePath;
    if (/\.mp4$/i.test(filePath)) break;
    const parsed = path.parse(filePath);
    defaultPath = path.join(parsed.dir, parsed.name + '.mp4');
  }

  const id = makeId();
  const onProgress = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('download-progress', p);
  };
  const runner = isM3u8
    ? downloadM3u8({ id, url, referrer, savePath: filePath, onProgress })
    : downloadFile({ id, url, referrer, savePath: filePath, onProgress });

  runner
    .then((result) => {
      const finalPath = (result && result.savePath) || filePath;
      recordDownloaded(finalPath);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('download-done', { id, savePath: finalPath });
      }
    })
    .catch((err) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('download-error', { id, message: err.message || String(err) });
      }
    });

  return { started: true, id, savePath: filePath, url };
});

ipcMain.on('cancel-download', (event, id) => cancelDownload(id));

// ============================================================
// 投屏（DLNA + AirPlay 媒体推送投屏，非 Miracast 屏幕镜像）
// ============================================================
let castPsbId = -1;          // powerSaveBlocker id：投屏/搜索期间防休眠中断
let firewallEnsured = false; // 防火墙规则只添加一次

function sendCast(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

function setupCast() {
  cast.init({
    onEvent: (type, data) => {
      if (type === 'devices') sendCast('cast-devices', data.devices);
      else if (type === 'session') sendCast('cast-session', data);
      else if (type === 'log') sendCast('cast-log', data.line);
    }
  });
}

// ---------- 防火墙放行（UDP 1900 / UDP 5353 / 本地 HTTP 端口范围）----------
// 需管理员权限；无权限时静默失败（有手动 IP 直连兜底），并写入日志供排查
function runNetsh(args) {
  return new Promise((resolve) => {
    execFile('netsh', args, { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      resolve({ ok: !err, out: String(stdout || '') });
    });
  });
}

async function ensureFirewallRules() {
  if (process.platform !== 'win32' || firewallEnsured) return;
  firewallEnsured = true;
  const exe = process.execPath;
  const rules = [
    ['VideoSaver Cast SSDP', 'UDP', '1900'],
    ['VideoSaver Cast mDNS', 'UDP', '5353'],
    ['VideoSaver Cast HTTP', 'TCP', '18760-18790']
  ];
  for (const [name, proto, port] of rules) {
    const check = await runNetsh(['advfirewall', 'firewall', 'show', 'rule', `name=${name}`]);
    if (check.ok && /VideoSaver/i.test(check.out)) continue; // 已存在
    const add = await runNetsh(['advfirewall', 'firewall', 'add', 'rule',
      `name=${name}`, 'dir=in', 'action=allow', `protocol=${proto}`, `localport=${port}`,
      `program=${exe}`, 'profile=any']);
    sendCast('cast-log', `[FW] 防火墙规则 ${name}: ${add.ok ? '已添加' : '添加失败(可能需要管理员权限，可用手动IP直连兜底)'}`);
  }
}

// ---------- 网络环境诊断：公用/专用网络、VPN、系统代理 ----------
function runPowershell(script) {
  return new Promise((resolve) => {
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10000 }, (err, stdout) => {
        resolve(err ? '' : String(stdout || '').trim());
      });
  });
}

async function diagnoseNetwork() {
  const result = { publicNetwork: false, networkNames: [], vpn: false, vpnIfaces: [], proxy: false, proxyServer: '', ifaces: cast.listIfaces() };
  if (process.platform === 'win32') {
    // 1) 公用/专用网络
    const cat = await runPowershell('Get-NetConnectionProfile | ForEach-Object { $_.Name + "|" + $_.NetworkCategory }');
    for (const line of cat.split(/\r?\n/)) {
      const [name, category] = line.split('|');
      if (!name) continue;
      result.networkNames.push({ name: name.trim(), category: (category || '').trim() });
      if (/public/i.test(category || '')) result.publicNetwork = true;
    }
    // 2) 系统代理
    const proxy = await runPowershell(
      '$p = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"; "" + $p.ProxyEnable + "|" + $p.ProxyServer');
    const [en, server] = proxy.split('|');
    if (en && en.trim() === '1') { result.proxy = true; result.proxyServer = (server || '').trim(); }
  }
  // 3) VPN / 虚拟网卡（按网卡名启发式识别）
  const sus = cast.suspiciousIfaces();
  if (sus.length) { result.vpn = true; result.vpnIfaces = sus; }
  return result;
}

// ---------- IPC ----------
ipcMain.handle('cast-discover-start', async () => {
  ensureFirewallRules(); // 异步执行，不阻塞搜索
  // 搜索/投屏期间防止系统休眠导致服务中断
  if (castPsbId < 0) castPsbId = powerSaveBlocker.start('prevent-app-suspension');
  cast.startDiscovery();
  return cast.getDevices();
});

ipcMain.handle('cast-discover-stop', () => {
  cast.stopDiscovery();
  if (castPsbId >= 0 && !cast.getSession()) {
    try { powerSaveBlocker.stop(castPsbId); } catch (e) { /* ignore */ }
    castPsbId = -1;
  }
  return true;
});

ipcMain.handle('cast-devices-get', () => cast.getDevices());

ipcMain.handle('cast-connect-ip', async (event, ip) => {
  try {
    const dev = await cast.connectByIp(ip);
    return { ok: true, device: dev };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

ipcMain.handle('cast-start', async (event, { deviceIp, filePath, url, title, referrer }) => {
  try {
    // 投屏时保持系统不休眠
    if (castPsbId < 0) castPsbId = powerSaveBlocker.start('prevent-app-suspension');
    let r;
    if (filePath) {
      r = await cast.castFile(deviceIp, filePath, title);
    } else if (url) {
      // 在线视频：带 Referer 走中转，避免电视被防盗链拦截
      r = await cast.castUrl(deviceIp, url, title, { needProxy: !!referrer, referrer });
    } else {
      throw new Error('缺少投屏内容');
    }
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

ipcMain.handle('cast-control', async (event, { action, value }) => {
  try {
    await cast.control(action, value);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

ipcMain.handle('cast-stop', async () => {
  try { await cast.stopCast(); } catch (e) { /* ignore */ }
  if (castPsbId >= 0) {
    try { powerSaveBlocker.stop(castPsbId); } catch (e) { /* ignore */ }
    castPsbId = -1;
  }
  return { ok: true };
});

ipcMain.handle('cast-diagnose', async () => diagnoseNetwork());
ipcMain.handle('cast-logs', () => cast.getLogs());

// ---------------- 窗口控制（自定义标题栏） ----------------
ipcMain.on('win-min', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.on('win-toggle-max', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win-close', () => { if (mainWindow) mainWindow.close(); });
ipcMain.handle('win-is-max', () => !!(mainWindow && mainWindow.isMaximized()));
