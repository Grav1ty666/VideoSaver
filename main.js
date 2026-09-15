const { app, BrowserWindow, ipcMain, dialog, session, shell, powerSaveBlocker, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { downloadM3u8, downloadFile, cancelDownload, probeM3u8 } = require('./downloader');
const cast = require('./cast');

// 高 DPI 支持：以原生分辨率渲染，避免 1080p 下界面发虚
app.commandLine.appendSwitch('high-dpi-support', '1');
// 注意：不再强制 force-device-scale-factor=1，改由 Electron 自动采用系统真实 DPI / 缩放比例。
// 否则在 1080p 且系统缩放 >100% 的屏幕上会按 1x 渲染再被系统拉伸，导致界面字体发虚。

let mainWindow = null;
const seenUrls = new Set();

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
  homepage: 'https://www.bing.com',
  skipAds: true,
  adThreshold: 120,        // 秒，短于此的视频按广告处理
  fontZh: '',              // 中文字体（空=系统默认）
  fontEn: ''               // 英文字体（空=系统默认）
};
let appSettings = { ...DEFAULT_SETTINGS };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    appSettings = { ...DEFAULT_SETTINGS, ...s };
  } catch (e) { /* ignore */ }
}
function saveSettings() {
  try { fs.writeFileSync(settingsFile(), JSON.stringify(appSettings)); } catch (e) { /* ignore */ }
}

// 把用户输入的首页/地址规范化为可加载的 URL（缺协议补 https，纯词当搜索）
function normalizeHomepage(raw) {
  let url = (raw || '').trim();
  if (!url) return 'https://www.bing.com';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    if (/^[\w.-]+\.[a-zA-Z]{2,}(\/|$|\?)/.test(url)) url = 'https://' + url;
    else url = 'https://www.bing.com/search?q=' + encodeURIComponent(url);
  }
  return url;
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
  // 性能优化：非活动标签（window.__vsActive === false）跳过扫描，大幅降低多开标签时的 CPU 占用
  function loop() {
    if (window.__vsActive === false) {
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

function reportSniffed(url, type, referrer) {
  if (seenUrls.has(url)) return;
  seenUrls.add(url);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('m3u8-found', { url, type, referrer: referrer || '', time: Date.now() });
  }
  // 后台探测 m3u8 的时长/分辨率，供界面区分正片与广告
  if (type === 'm3u8') {
    probeM3u8({ url, referrer })
      .then((info) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('m3u8-info', { url, ...info });
        }
      })
      .catch(() => {});
  }
}

function setupSniffer() {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const type = classifyUrl(details.url);
    if (type) reportSniffed(details.url, type, details.referrer);
    callback({});
  });
  ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const headers = details.responseHeaders || {};
    const ctKey = Object.keys(headers).find(k => k.toLowerCase() === 'content-type');
    const ct = ctKey ? String(headers[ctKey][0] || '') : '';
    if (ct.toLowerCase().includes('mpegurl')) reportSniffed(details.url, 'm3u8', details.referrer);
    callback({});
  });
}

// ============================================================
// 窗口生命周期：两阶段启动
//   Stage 1：先创建“独立”的 splash 加载窗口（小、居中、无标题栏），
//            在它可见期间执行后台初始化任务并推送进度。
//   Stage 2：初始化全部完成后，销毁 splash 窗口，再创建并展示全尺寸主窗口。
// splash 与主窗口是两个完全独立的 BrowserWindow，互不影响、互不缩放切换。
// ============================================================

// ---- Stage 1：Splash 加载窗口（独立、固定小窗、居中、无标题栏）----
function createSplashWindow() {
  const splash = new BrowserWindow({
    width: 420,
    height: 250,
    frame: false,            // 无标题栏，避免多余 UI 元素（满足“no custom title bar clutter”）
    resizable: false,        // 固定大小，不缩放
    movable: true,
    center: true,            // 屏幕居中
    transparent: false,
    alwaysOnTop: true,       // 启动期间始终置顶
    backgroundColor: '#ffffff',
    icon: path.join(__dirname, 'app.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  splash.setMenuBarVisibility(false);
  splash.loadFile(path.join(__dirname, 'splash.html'));
  return splash;
}

// ---- Stage 2：主程序全尺寸窗口 ----
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    title: 'VideoSaver',
    icon: path.join(__dirname, 'app.ico'),
    backgroundColor: '#2b579a',
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // webview 内弹窗一律在当前 webview 中打开
  mainWindow.webContents.on('did-attach-webview', (event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('open-url', url);
      }
      return { action: 'deny' };
    });
    // 向所有 frame（包括广告 iframe）注入跳广告/切画质脚本
    injectHelper(contents);
    // 后台标签节流：隐藏/非活动标签降低计时器与渲染开销，提升多开性能
    try { contents.setBackgroundThrottling(true); } catch (e) { /* ignore */ }
    // 多标签模式下各 webview 由 renderer 动态创建并在创建时指定 src，
    // 主进程不再强制加载首页（否则会覆盖新标签页要打开的目标地址）

    // ---- 右键菜单：支持“在新标签页/后台标签打开链接”等 ----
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
      items.push({ label: '后退', enabled: !!contents.canGoBack(), click: () => { try { contents.goBack(); } catch (e) {} } });
      items.push({ label: '前进', enabled: !!contents.canGoForward(), click: () => { try { contents.goForward(); } catch (e) {} } });
      items.push({ label: '重新加载', click: () => { try { contents.reload(); } catch (e) {} } });
      items.push({ type: 'separator' });
      items.push({ label: '新建标签页', click: () => openNewTab(normalizeHomepage(appSettings.homepage), true) });
      try {
        Menu.buildFromTemplate(items).popup({ window: mainWindow });
      } catch (e) { /* ignore */ }
    });
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.on('app-quit', () => {
  try { cast && cast.shutdown && cast.shutdown(); } catch (e) { /* ignore */ }
  app.quit();
});
ipcMain.handle('app-version', () => app.getVersion());

// splash 窗口控制：最小化 / 关闭（关闭即退出应用，此时主窗口尚未创建）
ipcMain.on('splash-min', (event) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (w && !w.isDestroyed()) w.minimize();
});
ipcMain.on('splash-close', () => {
  // 启动阶段主窗口还未创建，直接退出整个应用
  app.quit();
});

// 工具：让出事件循环一段时间，使 splash 上的进度推进“可见”（模仿 Word 启动的平滑感）
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 在 splash 窗口可见期间，逐步执行后台初始化任务，并通过 IPC 推送进度。
// 每个阶段：先发进度（百分比 + 文案），再执行真实任务，最后短暂让出主线程，
// 保证进度条能被用户看到，且任务确实在 splash 期间完成。
async function runInitialization(splash) {
  const steps = [
    { percent: 15, text: '准备运行环境…', fn: () => { /* 已在 whenReady 前完成渲染进程准备 */ } },
    { percent: 35, text: '加载历史与设置…', fn: () => { loadHistory(); loadSettings(); loadDownloaded(); } },
    { percent: 60, text: '注册网络嗅探…', fn: () => { setupSniffer(); } },
    { percent: 85, text: '初始化投屏模块…', fn: () => { setupCast(); } },
    { percent: 100, text: '即将完成…', fn: () => { /* 收尾 */ } }
  ];
  for (const step of steps) {
    if (splash && !splash.isDestroyed()) {
      splash.webContents.send('splash-progress', { percent: step.percent, text: step.text });
    }
    step.fn();
    await delay(280); // 让进度条平滑推进；总时长约 1.4s，符合启动窗观感
  }
}

app.whenReady().then(async () => {
  // ===== Stage 1：先显示独立的 splash 加载窗口 =====
  const splash = createSplashWindow();
  // 等 splash 页面真正加载完成后再推送进度，避免首条消息在页面就绪前丢失
  await new Promise((resolve) => {
    if (splash.webContents.isLoading()) splash.webContents.once('did-finish-load', resolve);
    else resolve();
  });

  // 在 splash 可见期间执行后台初始化（历史/设置/嗅探/投屏）
  await runInitialization(splash);

  // ===== Stage 2：初始化完成 → 销毁小 splash 窗口 → 创建并显示全尺寸主窗口 =====
  // 注意：destroy 而非 resize，确保 splash 与主窗口是两个独立窗口，不做单窗缩放切换
  if (!splash.isDestroyed()) splash.close();

  createMainWindow();

  app.on('activate', () => {
    // 仅当没有窗口时重建主窗口（不再重建 splash）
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

ipcMain.on('reset-sniffer', () => seenUrls.clear());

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

// ---------------- 系统字体列表（跨平台枚举） ----------------
// Windows：读取注册表已安装字体名；macOS/Linux：返回常用字体回退列表
function listSystemFonts() {
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      // 注册表里字体值形如 "Microsoft YaHei & Microsoft YaHei UI (TrueType)"，
      // 我们提取各级键名（即字体族名）作为可选项
      const ps = [
        'Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts" |',
        'Select-Object -Property * -ExcludeProperty PSPath,PSParentPath,PSChildName,PSDrive,PSProvider |',
        'ForEach-Object { $_.PSObject.Properties.Name }'
      ].join(' ');
      execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 8000 },
        (err, stdout) => {
          if (err) return resolve([]);
          const names = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          // 去重并排序
          const set = new Set();
          names.forEach((n) => {
            // 去掉 "(TrueType)" / "& xxx UI" 等后缀，保留可读字体族名
            const bare = n.replace(/\(.*?\)/g, '').replace(/&.*$/g, '').replace(/TrueType$/i, '').trim();
            if (bare) set.add(bare);
          });
          resolve([...set].sort((a, b) => a.localeCompare(b)));
        });
    });
  }
  // 非 Windows：给出常见字体回退，保证下拉可用
  return Promise.resolve([
    'sans-serif', 'serif', 'monospace',
    'Arial', 'Segoe UI', 'Tahoma', 'Verdana', 'Times New Roman', 'Courier New',
    'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'SimSun', 'SimHei'
  ]);
}

ipcMain.handle('fonts-list', async () => listSystemFonts());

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

function suggestName(url, ext) {
  try {
    const base = path.basename(new URL(url).pathname).split('.')[0];
    if (base && base.length > 1) return base + ext;
  } catch (e) { /* ignore */ }
  return 'video_' + new Date().toISOString().slice(0, 19).replace(/[:T-]/g, '') + ext;
}

// 清理文件名非法字符（Windows 含控制字符），并限制长度
function safeTitle(name) {
  if (!name) return '';
  let s = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length > 120) s = s.slice(0, 120).trim();
  return s;
}

// 优先用页面标题，否则退回 URL 推断的文件名
function fileNameFor(url, ext, title) {
  const t = safeTitle(title);
  if (t) return t + ext;
  return suggestName(url, ext);
}

ipcMain.handle('download-m3u8', async (event, { url, type, referrer, title }) => {
  const isM3u8 = type !== 'file';
  let ext = '.mp4';
  if (!isM3u8) {
    const m = url.split(/[?#]/)[0].match(/\.(mp4|flv|mov|mkv)$/i);
    ext = m ? '.' + m[1].toLowerCase() : '.mp4';
  }
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: '选择视频保存位置',
    defaultPath: fileNameFor(url, ext, title),
    filters: isM3u8
      ? [{ name: 'MP4 视频', extensions: ['mp4'] }, { name: 'TS 视频', extensions: ['ts'] }]
      : [{ name: '视频文件', extensions: [ext.slice(1)] }, { name: '所有文件', extensions: ['*'] }]
  });
  if (canceled || !filePath) return { started: false };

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
