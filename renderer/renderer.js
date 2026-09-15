// 全局运行时错误兜底：任何未捕获异常/未处理的 Promise 拒绝都打印到控制台，
// 便于排查（启动加载页已移除，改为独立的 splash 窗口，故这里仅做日志兜底）
function __showStartupError(msg) {
  console.error('[启动错误] ' + msg);
}
window.addEventListener('error', (e) => {
  console.error('[renderer error]', e.error || e.message);
  __showStartupError((e.error && e.error.message) || e.message || '未知脚本错误');
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[renderer rejection]', e.reason);
  __showStartupError((e.reason && e.reason.message) || String(e.reason) || '未处理的异步错误');
});

const webviewsEl = document.getElementById('webviews');
const tabsEl = document.getElementById('tabs');
const progressBar = document.getElementById('page-progress');
const addressInput = document.getElementById('address');
const sniffList = document.getElementById('sniff-list');
const taskList = document.getElementById('task-list');
const historyList = document.getElementById('history-list');
let historyTarget = historyList; // 当前渲染目标：浮层列表或 Backstage 内联容器
const sniffBadge = document.getElementById('sniff-badge');

const AD_MAX_SECONDS = 120; // 时长低于此值且存在更长视频 → 判定为广告

const DEFAULT_SETTINGS = {
  theme: 'light',
  lang: 'zh',
  homepage: 'https://www.bing.com',
  skipAds: true,
  adThreshold: 120,
  fontZh: '',
  fontEn: ''
};
let settings = { ...DEFAULT_SETTINGS };

// ---------------- 多语言 ----------------
const I18N = {
  zh: {
    back: '后退', forward: '前进', reload: '刷新', addressPh: '输入网址或搜索内容',
    go: '前往', sniffDownload: '一键嗅探下载', settings: '设置',
    sniffTitle: '嗅探结果', clear: '清空', sniffEmpty: '播放页面中的视频后，这里会自动出现嗅探到的链接（广告已自动过滤）',
    taskTitle: '下载任务', taskEmpty: '暂无下载任务',
    historyTitle: '浏览历史', historyClear: '清空历史', historyEmpty: '暂无浏览记录',
    taskClear: '清空', panelExpand: '展开面板', panelCollapse: '收起面板',
    settingsTitle: '设置', close: '关闭', theme: '夜间模式', appearance: '外观', themeLabel: '主题', themeLight: '浅色', themeDark: '深色', themeSystem: '跟随系统', lang: '语言',
    langZh: '中文', langEn: 'English', homepage: '浏览器首页',
    skipAds: '自动跳过广告', adThreshold: '广告判定时长(秒)', reset: '恢复默认',
    setFontZh: '中文字体', setFontZhDesc: '设置全局界面中文字体（默认跟随系统）',
    setFontEn: '英文字体', setFontEnDesc: '设置全局界面英文字体（默认跟随系统）',
    save: '保存', saved: '已保存', newTab: '新标签页',
    copy: '复制', download: '下载', cancel: '取消', delete: '删除',
    tagM3u8: 'M3U8', tagFile: '视频文件', tagMain: '正片', tagAd: '疑似广告', live: '直播流',
    phaseParsing: '解析播放列表...', phaseDownloading: '下载中', phaseMerging: '合并分片...', phaseConverting: '转换为 MP4...',
    tipSniffAnalyzing: '已嗅探到链接，正在分析时长与画质...',
    tipAnalyzing: '正在分析各链接时长与画质...',
    tipOnlyAds: '嗅探到的均为广告链接，请等待正片开始播放后重试。',
    tipRefreshing: '正在刷新页面嗅探视频链接，请确保页面开始播放视频...',
    tipNoSniff: '20 秒内未嗅探到视频链接。请点击页面中的播放按钮后重试。',
    tipHomepageSaved: '首页已保存并立即生效。',
    tipSkipSaved: '自动跳过广告设置已保存，下次导航生效。',
    tipThresholdSaved: '广告判定时长已保存，下次导航生效。',
    cache: '浏览器缓存', clearCache: '清除缓存', cachePath: '缓存目录：', tipCacheCleared: '缓存已清除。',
    library: '已下载内容', libraryTitle: '已下载内容', play: '播放', libraryEmpty: '暂无已下载视频', clearAll: '一键清除', email: '邮箱', openFolder: '打开所在文件夹',
    delTitle: '删除已下载视频', delAsk: '是否同时删除本地视频文件？',
    delWithFile: '删除文件', delRecordOnly: '仅移除记录',
    cast: '投屏', castTitle: '投屏到设备', castScanning: '正在搜索局域网投屏设备（DLNA / AirPlay）...',
    castRescan: '重新搜索', castIpPh: '手动输入电视 IP，如 192.168.1.100', castConnect: '直连',
    castTroubleTitle: '搜索不到设备？请按顺序排查：',
    castT1: '确认电脑与电视处于同一个局域网（同一路由器）',
    castT2: '路由器关闭「AP 隔离」，2.4G / 5G 频段不要互相隔离',
    castT3: '关闭 VPN、系统代理、加速器类软件后重试',
    castT4: 'Windows 网络设置改为「专用网络」（公用网络会拦截发现协议）',
    castT5: '打开电视的「多屏互动 / 投屏 / DLNA」开关，然后在上方手动输入电视 IP 直连',
    castShowLogs: '显示探测日志', castHideLogs: '隐藏探测日志', castStop: '停止投屏',
    castConnecting: '连接中...', castNoDevice: '尚未发现设备',
    castStatePlaying: '播放中', castStatePaused: '已暂停', castStateConnecting: '连接中', castRetrying: '连接中断，正在重试...',
    castWarnPublic: '⚠ 当前 Windows 网络为「公用网络」，可能搜不到设备。请到 设置→网络 改为「专用网络」。',
    castWarnVpn: '⚠ 检测到 VPN/虚拟网卡在运行：', castWarnProxy: '⚠ 检测到系统代理已开启：',
    castWarnSuffix: '可能干扰设备发现，建议关闭后重试。',
    castRemoteStopped: '电视端已停止播放', castDisconnected: '投屏连接已断开', castFinished: '播放完成',
    castConnectFail: '连接失败：', castStartFail: '投屏失败：', castIpOk: '直连成功，已添加设备',
    loading: '正在加载…', grpNav: '导航', grpAddr: '地址', grpAct: '操作', grpView: '显示', grpTool: '工具', grpDl: '下载', grpMedia: '媒体', grpContent: '内容', grpCast: '投屏', quit: '退出', castPick: '请先在「已下载内容」中选择要投屏的视频', grpPanel: '面板', bsInfo: '信息', appTag: '视频嗅探下载器', version: '版本', currentPage: '当前页面', bsInfoHint: '在左侧选择「已下载内容」「浏览历史」「设置」等，可管理你的视频与偏好。', tasks: '下载任务', sniff: '嗅探结果', fullscreen: '全屏', help: '帮助'
  },
  en: {
    back: 'Back', forward: 'Forward', reload: 'Reload', addressPh: 'Enter URL or search',
    go: 'Go', sniffDownload: 'One-click Sniff & Download', settings: 'Settings',
    sniffTitle: 'Sniffed', clear: 'Clear', sniffEmpty: 'Sniffed links appear here after the video plays (ads auto-filtered).',
    taskTitle: 'Downloads', taskEmpty: 'No downloads yet',
    historyTitle: 'History', historyClear: 'Clear History', historyEmpty: 'No browsing history',
    taskClear: 'Clear', panelExpand: 'Expand panel', panelCollapse: 'Collapse panel',
    settingsTitle: 'Settings', close: 'Close', theme: 'Dark Mode', appearance: 'Appearance', themeLabel: 'Theme', themeLight: 'Light', themeDark: 'Dark', themeSystem: 'System', lang: 'Language',
    langZh: '中文', langEn: 'English', homepage: 'Homepage',
    skipAds: 'Auto-skip ads', adThreshold: 'Ad duration threshold (s)', reset: 'Reset',
    save: 'Save', saved: 'Saved', newTab: 'New Tab',
    copy: 'Copy', download: 'Download', cancel: 'Cancel', delete: 'Delete',
    tagM3u8: 'M3U8', tagFile: 'Video File', tagMain: 'Main', tagAd: 'Likely Ad', live: 'Live',
    phaseParsing: 'Parsing playlist...', phaseDownloading: 'Downloading', phaseMerging: 'Merging segments...', phaseConverting: 'Converting to MP4...',
    tipSniffAnalyzing: 'Links sniffed, analyzing duration & quality...',
    tipAnalyzing: 'Analyzing duration & quality of links...',
    tipOnlyAds: 'Only ads detected; please wait for the main video to start and retry.',
    tipRefreshing: 'Refreshing to sniff video; make sure the video starts playing...',
    tipNoSniff: 'No video link sniffed in 20s. Click play on the page and retry.',
    tipHomepageSaved: 'Homepage saved and applied now.',
    tipSkipSaved: 'Auto-skip setting saved; applies on next navigation.',
    tipThresholdSaved: 'Ad threshold saved; applies on next navigation.',
    cache: 'Browser Cache', clearCache: 'Clear Cache', cachePath: 'Cache dir: ', tipCacheCleared: 'Cache cleared.',
    library: 'Downloads', libraryTitle: 'Downloaded', play: 'Play', libraryEmpty: 'No downloaded videos', clearAll: 'Clear all', email: 'Email', openFolder: 'Open Folder',
    delTitle: 'Delete Downloaded Video', delAsk: 'Also delete the local video file?',
    delWithFile: 'Delete File', delRecordOnly: 'Remove Record Only',
    cast: 'Cast', castTitle: 'Cast to Device', castScanning: 'Searching LAN devices (DLNA / AirPlay)...',
    castRescan: 'Rescan', castIpPh: 'Enter TV IP manually, e.g. 192.168.1.100', castConnect: 'Connect',
    castTroubleTitle: 'No device found? Check in order:',
    castT1: 'PC and TV must be on the SAME local network (same router)',
    castT2: 'Disable "AP isolation" on router; do not isolate 2.4G / 5G bands',
    castT3: 'Turn off VPN / system proxy / accelerators, then retry',
    castT4: 'Set Windows network to "Private" (Public blocks discovery)',
    castT5: 'Enable TV\'s "Screen Mirroring / DLNA" switch, then connect by IP above',
    castShowLogs: 'Show probe logs', castHideLogs: 'Hide probe logs', castStop: 'Stop Casting',
    castConnecting: 'Connecting...', castNoDevice: 'No device found yet',
    castStatePlaying: 'Playing', castStatePaused: 'Paused', castStateConnecting: 'Connecting', castRetrying: 'Connection lost, retrying...',
    castWarnPublic: '⚠ Windows network is "Public"; discovery may fail. Switch to "Private" in Settings → Network.',
    castWarnVpn: '⚠ VPN / virtual adapters detected: ', castWarnProxy: '⚠ System proxy is ON: ',
    castWarnSuffix: 'This may block discovery; consider turning it off.',
    castRemoteStopped: 'TV stopped playback', castDisconnected: 'Cast disconnected', castFinished: 'Playback finished',
    castConnectFail: 'Connect failed: ', castStartFail: 'Cast failed: ', castIpOk: 'Connected, device added',
    loading: 'Loading…', grpNav: 'Navigate', grpAddr: 'Address', grpAct: 'Actions', grpView: 'View', grpTool: 'Tools', grpDl: 'Download', grpMedia: 'Media', grpContent: 'Content', grpCast: 'Cast', quit: 'Quit', castPick: 'Pick a video from Downloads first', grpPanel: 'Panel', bsInfo: 'Info', appTag: 'Video sniffer & downloader', version: 'Version', currentPage: 'Current page', bsInfoHint: 'Choose Downloads, History or Settings on the left to manage your videos and preferences.', tasks: 'Downloads', sniff: 'Sniffed', fullscreen: 'Full Screen', help: 'Help'
  }
};

// 个人联系邮箱（用于“文件 - 信息”展示，可改为实际邮箱）
const APP_EMAIL = 'mali040929@gmail.com';

function t(key) {
  const dict = I18N[settings.lang] || I18N.zh;
  return dict[key] != null ? dict[key] : (I18N.zh[key] != null ? I18N.zh[key] : key);
}

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const txt = t(el.dataset.i18nTitle);
    el.title = txt;
    el.setAttribute('aria-label', txt);
  });
}

function resolveTheme() {
  if (settings.theme === 'system') {
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch (e) { return 'light'; }
  }
  return settings.theme;
}

function applySettings() {
  document.body.classList.toggle('dark', resolveTheme() === 'dark');
  document.documentElement.lang = settings.lang === 'zh' ? 'zh-CN' : 'en';
  setThemeEl.value = settings.theme;
  setLangEl.value = settings.lang;
  setHomepageEl.value = settings.homepage;
  setSkipEl.checked = !!settings.skipAds;
  setThresholdEl.value = settings.adThreshold;
  setFontZhEl.value = settings.fontZh || '';
  setFontEnEl.value = settings.fontEn || '';
  ensureFontOptions();
  applyFonts();
  applyI18n();
}

// 将设置的中/英文字体应用到全局界面。
// 未设置时按当前语言应用默认：简体中文→微软雅黑，英文→Segoe UI。
function applyFonts() {
  const root = document.documentElement;
  const zh = settings.fontZh || '';
  const en = settings.fontEn || '';
  if (zh || en) {
    // 中文字体放在英文后面作为 CJK 回退；两者都设时英文优先非 CJK 字符
    const stack = [];
    if (en) stack.push(en);
    if (zh) stack.push(zh);
    stack.push('"Microsoft YaHei"', 'system-ui', 'sans-serif');
    root.style.setProperty('--app-font', stack.join(', '));
    document.body.style.fontFamily = stack.join(', ');
  } else {
    // 未自定义：根据界面语言套用默认字体
    const def = settings.lang === 'en'
      ? '"Segoe UI", system-ui, sans-serif'
      : '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
    root.style.setProperty('--app-font', def);
    document.body.style.fontFamily = def;
  }
}

// 系统字体下拉仅填充一次（列表来自主进程枚举）
let fontsLoaded = false;
function ensureFontOptions() {
  if (fontsLoaded) return;
  fontsLoaded = true;
  window.api.getFonts().then((fonts) => {
    const items = (fonts || []).filter(Boolean);
    if (!items.length) return;
    [setFontZhEl, setFontEnEl].forEach((sel) => {
      const frag = document.createDocumentFragment();
      items.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f;
        opt.textContent = f;
        frag.appendChild(opt);
      });
      // 保留首项“（系统默认）”，其后追加系统字体
      while (frag.firstChild) sel.appendChild(frag.firstChild);
    });
    // 回填当前选中值（填充选项后需重设）
    setFontZhEl.value = settings.fontZh || '';
    setFontEnEl.value = settings.fontEn || '';
  }).catch(() => {});
}

function persist() { window.api.saveSettings(settings); }

// ---------------- 标签页 ----------------

let tabSeq = 0;
const tabList = [];   // {id, view, tabEl, titleEl, url, lastPageUrl, loading, progress, timer}
let activeTab = null;

function activeWebview() { return activeTab ? activeTab.view : null; }

// 切换标签的"活动状态"：仅活动标签播放音频、运行广告脚本，其余标签静音+节流
function setTabActiveState(tab, active) {
  const view = tab.view;
  try {
    if (view.webContents) {
      view.webContents.setAudioMuted(!active);
      view.webContents.setBackgroundThrottling(true);
    }
  } catch (e) { /* ignore */ }
  const flag = active ? 'true' : 'false';
  try {
    if (view.webContents && view.webContents.mainFrame) {
      for (const frame of view.webContents.mainFrame.framesInSubtree) {
        frame.executeJavaScript('window.__vsActive=' + flag).catch(() => {});
      }
    }
  } catch (e) { /* ignore */ }
}

function normalizeUrl(raw) {
  let url = (raw || '').trim();
  if (!url) return DEFAULT_SETTINGS.homepage;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    if (/^[\w.-]+\.[a-zA-Z]{2,}(\/|$|\?)/.test(url)) url = 'https://' + url;
    else url = 'https://www.bing.com/search?q=' + encodeURIComponent(url);
  }
  return url;
}

function getViewUrl(view) { try { return view.getURL() || ''; } catch (e) { return ''; } }
function getViewTitle(view) { try { return view.getTitle() || ''; } catch (e) { return ''; } }

// ---- 加载进度条（webview 不提供细粒度进度，用平滑模拟递增） ----
function renderProgress() {
  if (activeTab && activeTab.loading) {
    progressBar.style.opacity = '1';
    progressBar.style.width = activeTab.progress + '%';
  } else {
    progressBar.style.opacity = '0';
  }
}

function startProgress(tab) {
  tab.loading = true;
  tab.progress = 8;
  if (tab.timer) clearInterval(tab.timer);
  tab.timer = setInterval(() => {
    // 渐进逼近 90%，等待真实加载完成
    tab.progress = Math.min(90, tab.progress + Math.max(0.5, (90 - tab.progress) * 0.06));
    if (tab === activeTab) renderProgress();
  }, 200);
  tab.tabEl.classList.add('loading');
  if (tab === activeTab) renderProgress();
}

function finishProgress(tab) {
  if (tab.timer) { clearInterval(tab.timer); tab.timer = null; }
  tab.tabEl.classList.remove('loading');
  if (!tab.loading) return;
  tab.progress = 100;
  if (tab === activeTab) renderProgress();
  setTimeout(() => {
    tab.loading = false;
    if (tab === activeTab) renderProgress();
  }, 300);
}

function wireWebview(tab) {
  const view = tab.view;
  view.addEventListener('did-start-loading', () => { startProgress(tab); setTabActiveState(tab, activeTab === tab); });
  view.addEventListener('did-stop-loading', () => finishProgress(tab));
  view.addEventListener('did-fail-load', () => finishProgress(tab));
  view.addEventListener('did-navigate', (e) => {
    tab.url = e.url;
    if (tab === activeTab) addressInput.value = e.url;
    recordHistory(e.url, getViewTitle(view));
    // 换网页后自动清空上个网页的嗅探结果
    if (tab.lastPageUrl && tab.lastPageUrl !== e.url) clearSniffed();
    tab.lastPageUrl = e.url;
  });
  view.addEventListener('did-navigate-in-page', (e) => {
    if (!e.isMainFrame) return;
    tab.url = e.url;
    if (tab === activeTab) addressInput.value = e.url;
  });
  view.addEventListener('page-title-updated', (e) => {
    const title = (e.title || '').trim();
    tab.titleEl.textContent = title || t('newTab');
    tab.tabEl.title = title || tab.url || '';
    recordHistory(getViewUrl(view), title);
  });
}

function createTab(url, activate = true) {
  const target = normalizeUrl(url || settings.homepage);
  const view = document.createElement('webview');
  view.setAttribute('allowpopups', 'true');
  view.classList.add('wv-hidden');
  view.setAttribute('src', target);

  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  const titleEl = document.createElement('span');
  titleEl.className = 'tab-title';
  titleEl.textContent = t('newTab');
  const closeEl = document.createElement('button');
  closeEl.className = 'tab-close';
  closeEl.textContent = '×';
  tabEl.append(titleEl, closeEl);

  const tab = { id: ++tabSeq, view, tabEl, titleEl, url: target, lastPageUrl: '', loading: false, progress: 0, timer: null };
  wireWebview(tab);
  tabEl.addEventListener('click', () => activateTab(tab));
  tabEl.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tab); }); // 鼠标中键关闭
  closeEl.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab); });

  tabsEl.appendChild(tabEl);
  webviewsEl.appendChild(view);
  tabList.push(tab);
  if (activate) activateTab(tab);
  else setTabActiveState(tab, false); // 后台新建：立即静音+节流，避免多开卡顿
  return tab;
}

function activateTab(tab) {
  activeTab = tab;
  for (const tb of tabList) {
    tb.tabEl.classList.toggle('active', tb === tab);
    tb.view.classList.toggle('wv-hidden', tb !== tab);
    setTabActiveState(tb, tb === tab);
  }
  addressInput.value = getViewUrl(tab.view) || tab.url || '';
  renderProgress();
}

function closeTab(tab) {
  const idx = tabList.indexOf(tab);
  if (idx < 0) return;
  tabList.splice(idx, 1);
  if (tab.timer) clearInterval(tab.timer);
  tab.view.remove();
  tab.tabEl.remove();
  if (!tabList.length) { createTab(settings.homepage); return; }
  if (activeTab === tab) activateTab(tabList[Math.min(idx, tabList.length - 1)]);
}

document.getElementById('btn-new-tab').addEventListener('click', () => createTab(settings.homepage));

// ---------------- 导航 ----------------

function navigate(raw) {
  let url = (raw || '').trim();
  if (!url) return;
  url = normalizeUrl(url);
  const v = activeWebview();
  if (v) v.setAttribute('src', url);
  else createTab(url);
}

document.getElementById('btn-back').addEventListener('click', () => {
  const v = activeWebview();
  try { if (v && v.canGoBack()) v.goBack(); } catch (e) { /* ignore */ }
});
document.getElementById('btn-forward').addEventListener('click', () => {
  const v = activeWebview();
  try { if (v && v.canGoForward()) v.goForward(); } catch (e) { /* ignore */ }
});
document.getElementById('btn-reload').addEventListener('click', () => {
  const v = activeWebview();
  try { if (v) v.reload(); } catch (e) { /* ignore */ }
});
document.getElementById('btn-go').addEventListener('click', () => navigate(addressInput.value));
addressInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') navigate(addressInput.value); });

// webview 内 window.open / 弹窗 → 在前台新标签页打开
window.api.onOpenUrl((url) => createTab(url, true));
// 右键菜单"在新后台标签页打开" → 后台新标签页打开（不切换）
window.api.onOpenUrlBg((url) => createTab(url, false));

// ---------------- 浏览历史 ----------------

function fmtTime(ts) {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return today ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function renderHistory(target) {
  const el = target || historyTarget;
  el.innerHTML = '';
  if (!historyItems.length) {
    el.innerHTML = '<div class="empty">' + t('historyEmpty') + '</div>';
    return;
  }
  for (const h of historyItems) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const titleWrap = document.createElement('span');
    titleWrap.className = 'history-title';
    const tt = document.createElement('span');
    tt.className = 't';
    tt.textContent = h.title || h.url;
    const u = document.createElement('span');
    u.className = 'u';
    u.textContent = h.url;
    titleWrap.append(tt, u);

    const timeEl = document.createElement('span');
    timeEl.className = 'history-time';
    timeEl.textContent = fmtTime(h.time);

    const delBtn = document.createElement('button');
    delBtn.className = 'mini danger';
    delBtn.textContent = t('delete');
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.api.deleteHistory(h.url);
      historyItems = historyItems.filter((x) => x.url !== h.url);
      renderHistory();
    });

    row.addEventListener('click', () => { navigate(h.url); closeBackstage(); });
    row.title = h.url;
    row.append(titleWrap, timeEl, delBtn);
    el.appendChild(row);
  }
}

document.getElementById('btn-history-clear').addEventListener('click', () => {
  window.api.clearHistory();
  historyItems = [];
  renderHistory();
});

function recordHistory(url, title) {
  if (!url || url === 'about:blank' || url.startsWith('data:')) return;
  window.api.addHistory({ url, title });
  historyItems = historyItems.filter((x) => x.url !== url);
  historyItems.unshift({ url, title: title || url, time: Date.now() });
  renderHistory();
}

// 历史记录写入已在各标签页 webview 的事件（wireWebview）中处理

window.api.getHistory().then((items) => {
  historyItems = items || [];
  renderHistory();
});

// ---------------- 嗅探 ----------------

const sniffed = [];        // {url, type, referrer, time, info?}
const tasks = new Map();   // id -> {el, nameEl, statusEl, barEl, cancelBtn}
let historyItems = [];
let waitingOneClick = false;

function isAd(item) {
  if (item.type !== 'm3u8' || !item.info || !item.info.duration) return false;
  const maxDur = maxDuration();
  return item.info.duration < AD_MAX_SECONDS && maxDur >= AD_MAX_SECONDS;
}

function visibleSniffed() {
  return sniffed.filter((s) => !isAd(s));
}

function maxDuration() {
  return Math.max(0, ...sniffed.filter((s) => s.info).map((s) => s.info.duration || 0));
}

function updateBadge() {
  const n = visibleSniffed().length;
  sniffBadge.textContent = String(n);
  sniffBadge.classList.toggle('hidden', n === 0);
}

function shortUrl(url) {
  return url.length > 120 ? url.slice(0, 117) + '...' : url;
}

function fmtDur(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(s).padStart(2, '0');
}

window.api.onM3u8Found((item) => {
  sniffed.unshift(item);
  renderSniffList();
  updateBadge();
  if (waitingOneClick) {
    waitingOneClick = false;
    addTip(t('tipSniffAnalyzing'));
    setTimeout(() => {
      const best = pickBest();
      if (best) startDownload(best);
    }, 3000);
  }
});

window.api.onM3u8Info((info) => {
  const it = sniffed.find((s) => s.url === info.url);
  if (it) {
    it.info = info;
    renderSniffList();
    updateBadge();
  }
});

function renderSniffList() {
  sniffList.innerHTML = '';
  const list = visibleSniffed();
  if (!list.length) {
    sniffList.innerHTML = '<div class="empty">' + t('sniffEmpty') + '</div>';
    return;
  }
  const maxDur = maxDuration();
  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'sniff-item';

    const tag = document.createElement('span');
    tag.className = 'tag' + (item.type === 'file' ? ' file' : '');
    tag.textContent = item.type === 'file' ? t('tagFile') : t('tagM3u8');
    row.appendChild(tag);

    if (item.info) {
      const meta = document.createElement('span');
      meta.className = 'meta';
      const parts = [];
      if (item.info.duration) parts.push(fmtDur(item.info.duration));
      if (item.info.resolution) parts.push(item.info.resolution);
      if (item.info.live) parts.push(t('live'));
      meta.textContent = parts.join(' · ');
      row.appendChild(meta);

      if (item.info.duration > 0 && item.info.duration === maxDur && maxDur >= AD_MAX_SECONDS) {
        const mark = document.createElement('span');
        mark.className = 'tag main-video';
        mark.textContent = t('tagMain');
        row.appendChild(mark);
      }
    }

    const urlEl = document.createElement('span');
    urlEl.className = 'sniff-url';
    urlEl.textContent = shortUrl(item.url);
    urlEl.title = item.url;

    const copyBtn = document.createElement('button');
    copyBtn.className = 'mini';
    copyBtn.textContent = t('copy');
    copyBtn.addEventListener('click', () => navigator.clipboard.writeText(item.url));

    const dlBtn = document.createElement('button');
    dlBtn.className = 'mini';
    dlBtn.textContent = t('download');
    dlBtn.addEventListener('click', () => startDownload(item));

    row.append(urlEl, copyBtn, dlBtn);
    sniffList.appendChild(row);
  }
}

function clearSniffed() {
  sniffed.length = 0;
  window.api.resetSniffer();
  renderSniffList();
  updateBadge();
}

document.getElementById('btn-clear').addEventListener('click', clearSniffed);

// ---------------- 面板浮层（由顶部工具栏“面板”组打开） ----------------
const sniffOverlay = document.getElementById('sniff-overlay');
const taskOverlay = document.getElementById('task-overlay');
const historyOverlay = document.getElementById('history-overlay');

function openPanel(which) {
  if (which === 'sniff') sniffOverlay.classList.remove('hidden');
  else if (which === 'task') taskOverlay.classList.remove('hidden');
  else if (which === 'history') { historyTarget = historyList; renderHistory(); historyOverlay.classList.remove('hidden'); }
}
function closePanel(el) { el.classList.add('hidden'); }

sniffOverlay.addEventListener('click', (e) => { if (e.target === sniffOverlay) closePanel(sniffOverlay); });
taskOverlay.addEventListener('click', (e) => { if (e.target === taskOverlay) closePanel(taskOverlay); });
historyOverlay.addEventListener('click', (e) => { if (e.target === historyOverlay) closePanel(historyOverlay); });
document.getElementById('btn-sniff-close').addEventListener('click', () => closePanel(sniffOverlay));
document.getElementById('btn-task-close').addEventListener('click', () => closePanel(taskOverlay));
document.getElementById('btn-history-close').addEventListener('click', () => closePanel(historyOverlay));

// ---------------- 下载任务：清空 ----------------
document.getElementById('btn-task-clear').addEventListener('click', () => {
  for (const id of tasks.keys()) window.api.cancelDownload(id);
  tasks.clear();
  taskList.innerHTML = '<div class="empty">' + t('taskEmpty') + '</div>';
});

// ---------------- 智能选择（排除广告，同时长选最高画质） ----------------

function pickBest() {
  const candidates = sniffed.filter((s) => s.type === 'm3u8' && !isAd(s));
  if (!candidates.length) return sniffed.find((s) => !isAd(s)) || null;

  const withDur = candidates.filter((s) => s.info && s.info.duration > 0);
  if (!withDur.length) return candidates[0];

  const maxDur = Math.max(...withDur.map((s) => s.info.duration));
  const group = withDur.filter((s) => Math.abs(s.info.duration - maxDur) <= 10);
  group.sort((a, b) => {
    const bwA = a.info.bandwidth || 0;
    const bwB = b.info.bandwidth || 0;
    if (bwA !== bwB) return bwB - bwA;
    return resPixels(b.info.resolution) - resPixels(a.info.resolution);
  });
  return group[0];
}

function resPixels(res) {
  if (!res) return 0;
  const m = String(res).match(/(\d+)\s*x\s*(\d+)/i);
  return m ? parseInt(m[1], 10) * parseInt(m[2], 10) : 0;
}

// ---------------- 一键嗅探下载 ----------------

document.getElementById('btn-sniff-download').addEventListener('click', () => {
  if (sniffed.length) {
    const pending = sniffed.some((s) => s.type === 'm3u8' && !s.info);
    if (pending) {
      addTip(t('tipAnalyzing'));
      setTimeout(() => {
        const best = pickBest();
        if (best) startDownload(best);
        else addTip(t('tipOnlyAds'));
      }, 2500);
    } else {
      const best = pickBest();
      if (best) startDownload(best);
      else addTip(t('tipOnlyAds'));
    }
    return;
  }
  waitingOneClick = true;
  const v = activeWebview();
  try { if (v) v.reload(); } catch (e) { /* ignore */ }
  addTip(t('tipRefreshing'));
  setTimeout(() => {
    if (waitingOneClick) {
      waitingOneClick = false;
      addTip(t('tipNoSniff'));
    }
  }, 20000);
});

function addTip(msg) {
  const tip = document.createElement('div');
  tip.className = 'empty';
  tip.textContent = msg;
  taskList.prepend(tip);
  setTimeout(() => tip.remove(), 6000);
}

// ---------------- 下载任务 ----------------

const PHASE_TEXT = {
  parsing: t('phaseParsing'),
  downloading: t('phaseDownloading'),
  merging: t('phaseMerging'),
  converting: t('phaseConverting')
};

function fmtBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(i ? 1 : 0) + ' ' + units[i];
}

function refreshCacheInfo() {
  const sizeEl = document.getElementById('cache-size');
  const pathEl = document.getElementById('cache-path');
  if (!sizeEl) return;
  window.api.getCacheInfo().then((info) => {
    sizeEl.textContent = fmtBytes(info.size);
    pathEl.textContent = t('cachePath') + info.cacheDir;
    pathEl.title = info.cacheDir;
  }).catch(() => {
    sizeEl.textContent = '—';
  });
}

async function startDownload(item) {
  if (!item) return;
  const v = activeWebview();
  const result = await window.api.downloadM3u8({
    url: item.url,
    type: item.type,
    referrer: item.referrer || (v ? getViewUrl(v) : ''),
    title: (v ? getViewTitle(v) : '').trim()
  });
  if (!result.started) return;

  const emptyEl = taskList.querySelector('.empty');
  if (emptyEl && emptyEl.textContent === t('taskEmpty')) emptyEl.remove();

  const el = document.createElement('div');
  el.className = 'task-item';

  const top = document.createElement('div');
  top.className = 'task-top';

  const nameEl = document.createElement('span');
  nameEl.className = 'task-name';
  nameEl.textContent = result.savePath.split(/[\\/]/).pop();
  nameEl.title = result.savePath;

  const statusEl = document.createElement('span');
  statusEl.className = 'task-status';
  statusEl.textContent = '...';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'mini danger';
  cancelBtn.textContent = t('cancel');
  cancelBtn.addEventListener('click', () => window.api.cancelDownload(result.id));

  top.append(nameEl, statusEl, cancelBtn);

  const track = document.createElement('div');
  track.className = 'progress-track';
  const barEl = document.createElement('div');
  barEl.className = 'progress-bar';
  track.appendChild(barEl);

  el.append(top, track);
  taskList.prepend(el);
  tasks.set(result.id, { el, nameEl, statusEl, barEl, cancelBtn });
}

window.api.onProgress((p) => {
  const tt = tasks.get(p.id);
  if (!tt) return;
  if (p.phase === 'downloading') {
    const speed = p.speed ? ` · ${fmtBytes(p.speed)}/s` : '';
    if (p.isFile) {
      const pct = p.total ? Math.floor((p.bytes / p.total) * 100) : 0;
      tt.barEl.style.width = (p.total ? pct : 30) + '%';
      tt.statusEl.textContent = `${t('phaseDownloading')} ${fmtBytes(p.bytes)}${p.total ? ' / ' + fmtBytes(p.total) + ` (${pct}%)` : ''}${speed}`;
    } else {
      const pct = p.total ? Math.floor((p.done / p.total) * 100) : 0;
      tt.barEl.style.width = pct + '%';
      tt.statusEl.textContent = `${t('phaseDownloading')} ${p.done}/${p.total} (${pct}%) · ${fmtBytes(p.bytes)}${speed}`;
    }
  } else {
    tt.statusEl.textContent = PHASE_TEXT[p.phase] || p.phase;
    if (p.phase === 'merging' || p.phase === 'converting') tt.barEl.style.width = '100%';
  }
});

window.api.onDone((d) => {
  const tt = tasks.get(d.id);
  if (!tt) return;
  tt.barEl.style.width = '100%';
  tt.statusEl.textContent = 'OK';
  tt.statusEl.className = 'task-status ok';
  tt.nameEl.textContent = d.savePath.split(/[\\/]/).pop();
  tt.nameEl.title = d.savePath;
  tt.cancelBtn.remove();
});

window.api.onError((d) => {
  const tt = tasks.get(d.id);
  if (!tt) return;
  tt.statusEl.textContent = 'ERR: ' + d.message;
  tt.statusEl.className = 'task-status err';
  tt.statusEl.title = d.message;
  tt.cancelBtn.remove();
});

// ---------------- 设置面板 ----------------

const overlay = document.getElementById('settings-overlay');
const settingsCard = overlay.querySelector('.settings-card');
const setThemeEl = document.getElementById('set-theme');
const setLangEl = document.getElementById('set-lang');
const setHomepageEl = document.getElementById('set-homepage');
const setSkipEl = document.getElementById('set-skip');
const setThresholdEl = document.getElementById('set-threshold');
const setFontZhEl = document.getElementById('set-fontzh');
const setFontEnEl = document.getElementById('set-fonten');

function openSettings() { moveSettingsHome(); returnSettingsCard(); overlay.classList.remove('hidden'); refreshCacheInfo(); }
function closeSettings() { overlay.classList.add('hidden'); }

// “开始”功能区“设置”：点击后直接导航到“文件”菜单的“设置”页面（而非打开独立浮层）
document.getElementById('btn-settings').addEventListener('click', () => {
  openBackstage();
  selectBackstageItem('settings');
});
document.getElementById('btn-settings-close').addEventListener('click', closeSettings);
document.getElementById('btn-settings-ok').addEventListener('click', closeSettings);
overlay.addEventListener('click', (e) => { if (e.target === overlay) closeSettings(); });

setThemeEl.addEventListener('change', () => {
  settings.theme = setThemeEl.value;
  persist();
  applySettings();
});
setLangEl.addEventListener('change', () => {
  settings.lang = setLangEl.value;
  persist();
  applySettings();
});
setHomepageEl.addEventListener('change', () => {
  settings.homepage = (setHomepageEl.value || '').trim() || DEFAULT_SETTINGS.homepage;
  persist();
  navigate(settings.homepage);
  addTip(t('tipHomepageSaved'));
});
setSkipEl.addEventListener('change', () => {
  settings.skipAds = setSkipEl.checked;
  persist();
  addTip(t('tipSkipSaved'));
});
setThresholdEl.addEventListener('change', () => {
  const n = parseInt(setThresholdEl.value, 10);
  settings.adThreshold = isNaN(n) ? DEFAULT_SETTINGS.adThreshold : n;
  persist();
  addTip(t('tipThresholdSaved'));
});
setFontZhEl.addEventListener('change', () => {
  settings.fontZh = setFontZhEl.value;
  persist();
  applyFonts();
});
setFontEnEl.addEventListener('change', () => {
  settings.fontEn = setFontEnEl.value;
  persist();
  applyFonts();
});
// 保存按钮：一次性收集所有设置项并保存，按钮短暂显示"已保存"
document.getElementById('btn-settings-save').addEventListener('click', () => {
  settings.theme = setThemeEl.value;
  settings.lang = setLangEl.value;
  settings.homepage = (setHomepageEl.value || '').trim() || DEFAULT_SETTINGS.homepage;
  settings.skipAds = setSkipEl.checked;
  const n = parseInt(setThresholdEl.value, 10);
  settings.adThreshold = isNaN(n) ? DEFAULT_SETTINGS.adThreshold : n;
  settings.fontZh = setFontZhEl.value;
  settings.fontEn = setFontEnEl.value;
  persist();
  applySettings();
  const btn = document.getElementById('btn-settings-save');
  btn.textContent = t('saved') + ' ✓';
  btn.disabled = true;
  setTimeout(() => {
    btn.textContent = t('save');
    btn.disabled = false;
  }, 1500);
});

document.getElementById('btn-settings-reset').addEventListener('click', () => {
  settings = { ...DEFAULT_SETTINGS };
  persist();
  applySettings();
  addTip(t('reset') + ' ✓');
});

document.getElementById('btn-cache-clear').addEventListener('click', () => {
  const btn = document.getElementById('btn-cache-clear');
  btn.disabled = true;
  window.api.clearCache().then((info) => {
    document.getElementById('cache-size').textContent = fmtBytes(info.size);
    document.getElementById('cache-path').textContent = t('cachePath') + info.cacheDir;
    addTip(t('tipCacheCleared') + ' ✓');
  }).catch(() => {
    addTip(t('tipCacheCleared') + ' ✓');
  }).finally(() => { btn.disabled = false; });
});

// ---------------- 已下载内容 / 本地播放 ----------------

const libraryOverlay = document.getElementById('library-overlay');
const libraryList = document.getElementById('library-list');
const playerOverlay = document.getElementById('player-overlay');
const playerVideo = document.getElementById('player-video');
const playerName = document.getElementById('player-name');
let libraryTarget = libraryList; // 当前渲染目标：浮层列表或 Backstage 内联容器

function openLibrary() {
  libraryTarget = libraryList;
  libraryOverlay.classList.remove('hidden');
  renderLibrary();
}
function closeLibrary() { libraryOverlay.classList.add('hidden'); }

function renderLibrary() {
  window.api.getDownloaded().then((items) => {
    renderLibraryFrom(items);
  }).catch(() => {
    libraryTarget.innerHTML = '<div class="empty">' + t('libraryEmpty') + '</div>';
  });
}

// 一键清空“已下载内容”记录（仅清记录，保留本地文件，防止误删）；
// 清空后用返回的列表重渲染当前列表（浮层或 Backstage 内联，取决于 libraryTarget 指向的容器）
function clearLibrary() {
  window.api.clearDownloaded()
    .then((list) => {
      if (libraryTarget) renderLibraryFrom(list);
    })
    .catch((err) => {
      console.error('[一键清除] 失败', err);
    });
}

function renderLibraryFrom(items, target) {
  const el = target || libraryTarget;
  el.innerHTML = '';
  if (!items || !items.length) {
    el.innerHTML = '<div class="empty">' + t('libraryEmpty') + '</div>';
    return;
  }
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'lib-item';
    const info = document.createElement('div');
    info.className = 'lib-info';
    const nm = document.createElement('div');
    nm.className = 'lib-name';
    nm.textContent = it.name;
    nm.title = it.path;
    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    meta.textContent = fmtBytes(it.size || 0) + ' · ' + fmtTime(it.time);
    info.append(nm, meta);
    const actions = document.createElement('div');
    actions.className = 'lib-actions';
    const playBtn = document.createElement('button');
    playBtn.className = 'mini primary';
    playBtn.textContent = t('play');
    playBtn.addEventListener('click', () => playLocal(it));
    const castBtn = document.createElement('button');
    castBtn.className = 'mini cast-btn';
    castBtn.textContent = '📺 ' + t('cast');
    castBtn.addEventListener('click', () => openCastPanel(it));
    const folderBtn = document.createElement('button');
    folderBtn.className = 'mini';
    folderBtn.textContent = t('openFolder');
    folderBtn.addEventListener('click', () => window.api.openFolder(it.path));
    const delBtn = document.createElement('button');
    delBtn.className = 'mini danger';
    delBtn.textContent = t('delete');
    delBtn.addEventListener('click', () => openDeleteConfirm(it));
    actions.append(playBtn, castBtn, folderBtn, delBtn);
    // 右键条目也可唤起投屏菜单
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); openCastPanel(it); });
    row.append(info, actions);
    el.appendChild(row);
  }
}

// ---------- 删除确认弹窗 ----------
const delOverlay = document.getElementById('del-overlay');
const delName = document.getElementById('del-name');
let delTarget = null; // 待删除条目

function openDeleteConfirm(it) {
  delTarget = it;
  delName.textContent = it.name;
  delName.title = it.path;
  delOverlay.classList.remove('hidden');
}

function closeDeleteConfirm() {
  delOverlay.classList.add('hidden');
  delTarget = null;
}

function doDelete(deleteFile) {
  if (!delTarget) return;
  const p = delTarget.path;
  closeDeleteConfirm();
  window.api.deleteDownloaded(p, deleteFile).then((list) => renderLibraryFrom(list));
}

document.getElementById('btn-del-with-file').addEventListener('click', () => doDelete(true));
document.getElementById('btn-del-record-only').addEventListener('click', () => doDelete(false));
document.getElementById('btn-del-cancel').addEventListener('click', closeDeleteConfirm);
document.getElementById('btn-del-close').addEventListener('click', closeDeleteConfirm);
delOverlay.addEventListener('click', (e) => { if (e.target === delOverlay) closeDeleteConfirm(); });

function playLocal(it) {
  playerName.textContent = it.name;
  playerVideo.src = it.fileUrl || ('file:///' + it.path.replace(/\\/g, '/'));
  playerVideo.play().catch(() => {});
  playerOverlay.classList.remove('hidden');
}

function closePlayer() {
  playerOverlay.classList.add('hidden');
  try { playerVideo.pause(); } catch (e) { /* ignore */ }
  playerVideo.removeAttribute('src');
  playerVideo.load();
}

document.getElementById('btn-library-close').addEventListener('click', closeLibrary);
document.getElementById('btn-library-clear').addEventListener('click', clearLibrary);
libraryOverlay.addEventListener('click', (e) => { if (e.target === libraryOverlay) closeLibrary(); });
document.getElementById('btn-player-close').addEventListener('click', closePlayer);
playerOverlay.addEventListener('click', (e) => { if (e.target === playerOverlay) closePlayer(); });

// ---------------- 投屏（DLNA + AirPlay 媒体推送） ----------------

const castOverlay = document.getElementById('cast-overlay');
const castDeviceList = document.getElementById('cast-device-list');
const castMediaName = document.getElementById('cast-media-name');
const castScanText = document.getElementById('cast-scan-text');
const castSpinner = document.getElementById('cast-spinner');
const castNetWarn = document.getElementById('cast-net-warn');
const castTrouble = document.getElementById('cast-trouble');
const castLogView = document.getElementById('cast-log-view');
const castIpInput = document.getElementById('cast-ip-input');
// 控制条
const castBar = document.getElementById('cast-bar');
const castBarDevice = document.getElementById('cast-bar-device');
const castBarTitle = document.getElementById('cast-bar-title');
const castBarState = document.getElementById('cast-bar-state');
const castBarPos = document.getElementById('cast-bar-pos');
const castBarDur = document.getElementById('cast-bar-dur');
const castSeek = document.getElementById('cast-seek');
const castVolume = document.getElementById('cast-volume');

let castMedia = null;        // 当前待投的媒体 {path,name} 或 {url,title,referrer}
let castDevices = [];
let castSessionInfo = null;
let castSeeking = false;     // 用户拖动进度中，暂停 UI 覆盖
let castTroubleTimer = null;
let castLogsVisible = false;

function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(s).padStart(2, '0');
}

// 打开投屏面板（从已下载条目的"投屏"按钮/右键进入）
function openCastPanel(item) {
  if (item) {
    castMedia = { filePath: item.path, title: item.name };
    castMediaName.textContent = ' — ' + item.name;
  } else {
    castMedia = null;
    castMediaName.textContent = '';
  }
  castOverlay.classList.remove('hidden');
  castTrouble.classList.add('hidden');
  castNetWarn.classList.add('hidden');
  if (castTroubleTimer) clearTimeout(castTroubleTimer);
  startCastScan();
  runCastDiagnose();
}

function closeCastPanel() {
  castOverlay.classList.add('hidden');
  if (castTroubleTimer) { clearTimeout(castTroubleTimer); castTroubleTimer = null; }
  window.api.castDiscoverStop();
}

function startCastScan() {
  castSpinner.classList.add('spinning');
  castScanText.textContent = t('castScanning');
  window.api.castDiscoverStart().then((devs) => {
    castDevices = devs || [];
    renderCastDevices();
  });
  // 12 秒后仍无设备 → 展示故障排查指引
  if (castTroubleTimer) clearTimeout(castTroubleTimer);
  castTroubleTimer = setTimeout(() => {
    if (!castDevices.length) castTrouble.classList.remove('hidden');
  }, 12000);
}

function runCastDiagnose() {
  window.api.castDiagnose().then((d) => {
    const warns = [];
    if (d.publicNetwork) warns.push(t('castWarnPublic'));
    if (d.vpn && d.vpnIfaces.length) warns.push(t('castWarnVpn') + d.vpnIfaces.join(', ') + '。' + t('castWarnSuffix'));
    if (d.proxy) warns.push(t('castWarnProxy') + (d.proxyServer || '') + '。' + t('castWarnSuffix'));
    if (warns.length) {
      castNetWarn.textContent = warns.join('\n');
      castNetWarn.classList.remove('hidden');
    } else {
      castNetWarn.classList.add('hidden');
    }
  }).catch(() => {});
}

function protoBadges(protocols) {
  return (protocols || []).map((p) => {
    const label = p === 'dlna' ? 'DLNA' : p === 'airplay' ? 'AirPlay' : p === 'cast' ? 'Cast' : p;
    return '<span class="cast-proto ' + p + '">' + label + '</span>';
  }).join('');
}

function renderCastDevices() {
  castDeviceList.innerHTML = '';
  if (!castDevices.length) {
    castDeviceList.innerHTML = '<div class="empty">' + t('castNoDevice') + '</div>';
    return;
  }
  castTrouble.classList.add('hidden');
  for (const d of castDevices) {
    const row = document.createElement('div');
    row.className = 'cast-device';
    const info = document.createElement('div');
    info.className = 'cast-dev-info';
    const nm = document.createElement('div');
    nm.className = 'cast-dev-name';
    nm.textContent = (d.brand ? '[' + d.brand + '] ' : '') + (d.name || d.ip);
    const meta = document.createElement('div');
    meta.className = 'cast-dev-meta';
    meta.innerHTML = d.ip + ' ' + protoBadges(d.protocols) + (d.manual ? ' <span class="cast-proto manual">手动</span>' : '');
    info.append(nm, meta);
    const btn = document.createElement('button');
    btn.className = 'mini primary';
    btn.textContent = t('cast');
    const castable = d.protocols.includes('dlna') || d.protocols.includes('airplay');
    if (!castable) { btn.disabled = true; btn.title = 'Google Cast 控制适配中'; }
    else if (!castMedia) { btn.disabled = true; btn.title = t('castPick'); }
    btn.addEventListener('click', () => doCast(d, btn));
    row.append(info, btn);
    castDeviceList.appendChild(row);
  }
}

function doCast(device, btn) {
  if (!castMedia) return;
  btn.disabled = true;
  btn.textContent = t('castConnecting');
  window.api.castStart({ deviceIp: device.ip, ...castMedia }).then((r) => {
    if (r.ok) {
      closeCastPanel();
      closePlayer(); // 若本地播放器开着则关闭
    } else {
      btn.disabled = false;
      btn.textContent = t('cast');
      addTip(t('castStartFail') + r.message);
      castTrouble.classList.remove('hidden');
    }
  });
}

document.getElementById('btn-cast-close').addEventListener('click', closeCastPanel);
castOverlay.addEventListener('click', (e) => { if (e.target === castOverlay) closeCastPanel(); });
document.getElementById('btn-cast-rescan').addEventListener('click', startCastScan);

// 手动 IP 直连（兜底）
function connectByIp() {
  const ip = (castIpInput.value || '').trim();
  if (!ip) return;
  const btn = document.getElementById('btn-cast-connect-ip');
  btn.disabled = true;
  btn.textContent = t('castConnecting');
  window.api.castConnectIp(ip).then((r) => {
    btn.disabled = false;
    btn.textContent = t('castConnect');
    if (r.ok) {
      addTip(t('castIpOk'));
      window.api.castGetDevices().then((devs) => { castDevices = devs || []; renderCastDevices(); });
    } else {
      addTip(t('castConnectFail') + r.message);
    }
  });
}
document.getElementById('btn-cast-connect-ip').addEventListener('click', connectByIp);
castIpInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectByIp(); });

// 探测日志
document.getElementById('btn-cast-logs').addEventListener('click', () => {
  castLogsVisible = !castLogsVisible;
  castLogView.classList.toggle('hidden', !castLogsVisible);
  document.getElementById('btn-cast-logs').textContent = castLogsVisible ? t('castHideLogs') : t('castShowLogs');
  if (castLogsVisible) {
    window.api.castLogs().then((lines) => {
      castLogView.textContent = (lines || []).join('\n');
      castLogView.scrollTop = castLogView.scrollHeight;
    });
  }
});

// 事件：设备更新 / 日志 / 会话状态
window.api.onCastDevices((devs) => {
  castDevices = devs || [];
  if (!castOverlay.classList.contains('hidden')) renderCastDevices();
});

window.api.onCastLog((line) => {
  if (castLogsVisible) {
    castLogView.textContent += '\n' + line;
    castLogView.scrollTop = castLogView.scrollHeight;
  }
});

window.api.onCastSession((data) => {
  const prev = castSessionInfo;
  castSessionInfo = data.session;
  if (!castSessionInfo) {
    castBar.classList.add('hidden');
    if (data.reason === 'remote-stopped') addTip(t('castRemoteStopped'));
    else if (data.reason === 'disconnected') addTip(t('castDisconnected'));
    else if (data.reason === 'finished') addTip(t('castFinished'));
    return;
  }
  castBar.classList.remove('hidden');
  castBarDevice.textContent = castSessionInfo.deviceName;
  castBarTitle.textContent = castSessionInfo.title || '';
  const st = castSessionInfo.retrying ? t('castRetrying')
    : castSessionInfo.state === 'PLAYING' ? t('castStatePlaying')
    : castSessionInfo.state === 'PAUSED' ? t('castStatePaused')
    : t('castStateConnecting');
  castBarState.textContent = st;
  castBarState.classList.toggle('warn', !!castSessionInfo.retrying);
  document.getElementById('btn-cast-playpause').textContent = castSessionInfo.state === 'PLAYING' ? '⏸' : '▶';
  if (!castSeeking) {
    castBarPos.textContent = fmtClock(castSessionInfo.position);
    castBarDur.textContent = fmtClock(castSessionInfo.duration);
    castSeek.max = Math.max(1, Math.floor(castSessionInfo.duration || 0));
    castSeek.value = Math.floor(castSessionInfo.position || 0);
  }
  if (castSessionInfo.volume >= 0 && (!prev || prev.volume !== castSessionInfo.volume)) {
    castVolume.value = castSessionInfo.volume;
  }
});

// 控制条：播放/暂停/进度/音量/停止
document.getElementById('btn-cast-playpause').addEventListener('click', () => {
  if (!castSessionInfo) return;
  window.api.castControl(castSessionInfo.state === 'PLAYING' ? 'pause' : 'play');
});
castSeek.addEventListener('input', () => {
  castSeeking = true;
  castBarPos.textContent = fmtClock(parseInt(castSeek.value, 10));
});
castSeek.addEventListener('change', () => {
  const v = parseInt(castSeek.value, 10);
  window.api.castControl('seek', v).finally(() => { castSeeking = false; });
});
castVolume.addEventListener('change', () => {
  window.api.castControl('volume', parseInt(castVolume.value, 10));
});
document.getElementById('btn-cast-stopcast').addEventListener('click', () => {
  window.api.castStop();
  castBar.classList.add('hidden');
});

// ---------------- Office 功能区（ribbon）与菜单栏 ----------------
const ribbonTabs = document.getElementById('ribbon-tabs');
const fileButton = document.getElementById('file-button');
const backstageEl = document.getElementById('backstage');
const bsContent = document.getElementById('bs-content');
let appVersion = '';
window.api.getVersion().then((v) => { appVersion = v || ''; });

let ribbonAnimating = false;
const RIBBON_MS = 150; // 必须与 CSS .ribbon-panel.active/.exiting 的 transform 过渡时长一致

// 顺序式切换动画（Microsoft Office 2016 风格）：
// 阶段1 旧面板向左滑出 -> 阶段2 等其完全离开后，新面板才从右滑入。两段严格顺序、绝不重叠。
function selectRibbon(name) {
  // 选项卡高亮立即反馈（不影响面板动画时序）
  ribbonTabs.querySelectorAll('.ribbon-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.ribbon === name);
  });

  const current = document.querySelector('.ribbon-panel.active');
  const next = document.querySelector(`.ribbon-panel[data-panel="${name}"]`);
  if (!next || current === next) return; // 目标不存在或已是当前面板：仅更新高亮
  if (ribbonAnimating) return;           // 动画进行中：忽略连点，避免顺序错乱
  ribbonAnimating = true;

  // 阶段 1：旧面板向左滑出（.exiting 后定义，覆盖 .active 的 transform -> -100%）
  if (current) current.classList.add('exiting');

  // 阶段 2：等待旧面板完全滑出（RIBBON_MS）后，再切换 active，让新面板从右滑入（100% -> 0）
  setTimeout(() => {
    if (current) current.classList.remove('active', 'exiting'); // 旧面板归位到默认（右侧外、隐藏）
    next.classList.add('active');                               // 新面板从右滑入

    // 阶段 3：新面板滑入完成后释放锁，允许下一次切换
    setTimeout(() => { ribbonAnimating = false; }, RIBBON_MS);
  }, RIBBON_MS);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function bsHeading(text) {
  const h = document.createElement('div');
  h.className = 'bs-heading';
  h.textContent = text;
  return h;
}

function moveSettingsHome() {
  if (settingsCard && settingsCard.parentElement !== overlay) {
    overlay.appendChild(settingsCard);
  }
}

function renderLibraryInline() {
  const wrap = document.createElement('div');
  wrap.className = 'bs-list';
  bsContent.appendChild(bsHeading(t('libraryTitle')));
  // 顶部工具栏：一键清除已下载记录（仅清记录，保留本地文件）
  const head = document.createElement('div');
  head.className = 'bs-lib-head';
  head.innerHTML = '<button id="bs-library-clear" class="mini danger" data-i18n="clearAll">一键清除</button>';
  bsContent.appendChild(head);
  bsContent.appendChild(wrap);
  libraryTarget = wrap;
  const clearBtn = head.querySelector('#bs-library-clear');
  if (clearBtn) clearBtn.addEventListener('click', clearLibrary);
  window.api.getDownloaded().then((items) => renderLibraryFrom(items)).catch(() => {
    wrap.innerHTML = '<div class="empty">' + t('libraryEmpty') + '</div>';
  });
}

function renderHistoryInline() {
  const wrap = document.createElement('div');
  wrap.className = 'bs-list';
  bsContent.appendChild(bsHeading(t('historyTitle')));
  bsContent.appendChild(wrap);
  historyTarget = wrap;
  renderHistory();
}

function renderAppearance() {
  bsContent.appendChild(bsHeading(t('appearance')));
  const wrap = document.createElement('div');
  wrap.className = 'bs-theme';
  const opts = [
    { value: 'light', label: t('themeLight') },
    { value: 'dark', label: t('themeDark') },
    { value: 'system', label: t('themeSystem') }
  ];
  opts.forEach((o) => {
    const row = document.createElement('button');
    row.className = 'bs-theme-opt';
    row.dataset.theme = o.value;
    row.innerHTML = '<span class="bs-theme-dot"></span><span class="bs-theme-name">' + o.label + '</span><span class="bs-theme-check">✓</span>';
    if (settings.theme === o.value) row.classList.add('active');
    row.addEventListener('click', () => {
      settings.theme = o.value;
      persist();
      applySettings();
      wrap.querySelectorAll('.bs-theme-opt').forEach((r) => r.classList.toggle('active', r.dataset.theme === o.value));
    });
    wrap.appendChild(row);
  });
  bsContent.appendChild(wrap);
}

function returnSettingsCard() {
  // 切换 Backstage 视图或关闭时，把设置卡片归还到弹窗容器，避免丢失已绑定的事件监听
  if (settingsCard && settingsCard.parentElement !== overlay) {
    settingsCard.classList.remove('inline');
    overlay.appendChild(settingsCard);
  }
}

function renderSettingsInline() {
  // 在 Backstage 右侧内容区直接内联显示设置（与信息/已下载内容/外观保持一致，不再弹小窗）
  settingsCard.classList.add('inline');
  bsContent.appendChild(settingsCard);
  refreshCacheInfo();
}

function renderBackstageContent(view) {
  returnSettingsCard();
  moveSettingsHome();
  bsContent.innerHTML = '';
  if (view === 'info') {
    const page = activeTab ? (getViewTitle(activeTab.view) || getViewUrl(activeTab.view) || '—') : '—';
    bsContent.innerHTML =
      '<div class="bs-info">' +
      '<div class="bs-logo"><img class="bs-logo-icon" src="app.png" alt="VideoSaver" onerror="this.style.display=\'none\'" /><span>VideoSaver</span></div>' +
      '<div class="bs-sub">' + t('appTag') + '</div>' +
      '<div class="bs-row"><span class="bs-k">' + t('version') + '</span><span class="bs-v">' + (appVersion || '—') + '</span></div>' +
      '<div class="bs-row"><span class="bs-k">' + t('currentPage') + '</span><span class="bs-v">' + escapeHtml(page) + '</span></div>' +
      '<div class="bs-row"><span class="bs-k">' + t('email') + '</span><span class="bs-v">' + APP_EMAIL + '</span></div>' +
      '<div class="bs-hint">' + t('bsInfoHint') + '</div>' +
      '</div>';
  } else if (view === 'library') {
    renderLibraryInline();
  } else if (view === 'history') {
    renderHistoryInline();
  } else if (view === 'appearance') {
    renderAppearance();
  } else if (view === 'settings') {
    renderSettingsInline();
  }
}

function selectBackstageItem(view) {
  backstageEl.querySelectorAll('.bs-nav-item').forEach((it) => {
    it.classList.toggle('active', it.dataset.bs === view);
  });
  renderBackstageContent(view);
}

function openBackstage() {
  backstageEl.classList.remove('hidden');
  void backstageEl.offsetWidth; // 强制 reflow，确保 display 恢复后从关闭态布局开始，再加 .open 触发滑入
  backstageEl.classList.add('open');
  ribbonTabs.querySelectorAll('.ribbon-tab').forEach((t) => t.classList.remove('active'));
  selectBackstageItem('info');
}

function closeBackstage() {
  moveSettingsHome();
  returnSettingsCard();
  backstageEl.classList.remove('open'); // 触发向右滑出（300ms，慢于功能区）
  ribbonTabs.querySelectorAll('.ribbon-tab').forEach((t) => t.classList.remove('active'));
  const home = ribbonTabs.querySelector('[data-ribbon="home"]');
  if (home) home.classList.add('active');
  // 等滑出动画结束（300ms）后再清空内容并彻底隐藏（display:none），避免滑出期间内容闪空
  setTimeout(() => {
    if (!backstageEl.classList.contains('open')) {
      bsContent.innerHTML = '';
      backstageEl.classList.add('hidden');
    }
  }, 300);
}

ribbonTabs.querySelectorAll('.ribbon-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    closeBackstage();
    selectRibbon(tab.dataset.ribbon);
  });
});
fileButton.addEventListener('click', () => {
  if (backstageEl.classList.contains('open')) closeBackstage();
  else openBackstage();
});

// 文件 Backstage 导航动作：信息/已下载内容/历史/设置 均在右侧内联显示，其余为动作
backstageEl.querySelectorAll('.bs-nav-item').forEach((item) => {
  item.addEventListener('click', () => {
    const bs = item.dataset.bs;
    if (bs === 'info') { selectBackstageItem('info'); return; }
    if (bs === 'library') { selectBackstageItem('library'); return; }
    if (bs === 'history') { selectBackstageItem('history'); return; }
    if (bs === 'settings') { selectBackstageItem('settings'); return; }
    if (bs === 'appearance') { selectBackstageItem('appearance'); return; }
    if (bs === 'quit') { window.api.quit(); }
  });
});

document.getElementById('bs-back').addEventListener('click', closeBackstage);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !backstageEl.classList.contains('hidden')) closeBackstage();
});

function toggleTheme() {
  settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
  persist();
  applySettings();
}

// 功能区按钮
document.getElementById('btn-ribbon-theme').addEventListener('click', toggleTheme);
document.getElementById('btn-ribbon-sniff').addEventListener('click', () => openPanel('sniff'));
document.getElementById('btn-ribbon-tasks').addEventListener('click', () => openPanel('task'));
document.getElementById('btn-ribbon-history').addEventListener('click', () => openPanel('history'));
document.getElementById('btn-ribbon-library').addEventListener('click', openLibrary);
document.getElementById('btn-ribbon-cast').addEventListener('click', () => openCastPanel());

// 新增功能区按钮（Office 2016 重构）
document.getElementById('btn-ribbon-fullscreen').addEventListener('click', toggleFullscreen);
document.getElementById('btn-ribbon-appearance').addEventListener('click', () => { openBackstage(); selectBackstageItem('appearance'); });
document.getElementById('btn-ribbon-newtab').addEventListener('click', () => createTab());

// 自定义标题栏：窗口控制按钮
document.getElementById('win-min').addEventListener('click', () => window.api.winMin());
document.getElementById('win-max').addEventListener('click', () => window.api.winToggleMax());
document.getElementById('win-close').addEventListener('click', () => window.api.winClose());
const titlebar = document.getElementById('titlebar');
if (titlebar) titlebar.addEventListener('dblclick', () => window.api.winToggleMax());

// 快速访问工具栏（QAT）
document.getElementById('qat-new').addEventListener('click', () => createTab());
document.getElementById('qat-back').addEventListener('click', navBack);
document.getElementById('qat-forward').addEventListener('click', navForward);
document.getElementById('qat-reload').addEventListener('click', navReload);
document.getElementById('qat-save').addEventListener('click', openLibrary);
const ribbonHelp = document.querySelector('.ribbon-help');
if (ribbonHelp) ribbonHelp.addEventListener('click', () => { openBackstage(); selectBackstageItem('info'); });

// 导航辅助函数（供 QAT 使用）
function navBack() { const v = activeWebview(); try { if (v && v.canGoBack && v.canGoBack()) v.goBack(); } catch (e) {} }
function navForward() { const v = activeWebview(); try { if (v && v.canGoForward && v.canGoForward()) v.goForward(); } catch (e) {} }
function navReload() { const v = activeWebview(); try { if (v) v.reload(); } catch (e) {} }

// 全屏切换（DOM Fullscreen API）
function toggleFullscreen() {
  const el = document.getElementById('webviews');
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (!fsEl) {
    if (el.requestFullscreen) el.requestFullscreen();
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  } else {
    if (document.exitFullscreen) document.exitFullscreen();
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }
}

// 跟随系统主题：系统配色变化时若选择"跟随系统"则实时切换
try {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onSysTheme = () => { if (settings.theme === 'system') applySettings(); };
  if (mq.addEventListener) mq.addEventListener('change', onSysTheme);
  else if (mq.addListener) mq.addListener(onSysTheme);
} catch (e) { /* ignore */ }

// ---------------- 初始化 ----------------
window.api.getSettings().then((s) => {
  settings = { ...settings, ...s };
  applySettings();
  // 创建首个标签页并加载设置的首页
  createTab(settings.homepage, true);
}).catch((err) => {
  console.error('[初始化] getSettings 失败', err);
  if (typeof __showStartupError === 'function') __showStartupError((err && err.message) || String(err));
}).finally(() => {
  // 启用 Ribbon 切换动画（避免首屏播放，之后切换才有遮罩展开效果）
  const rb = document.getElementById('ribbon');
  if (rb) rb.classList.add('ready');
});
