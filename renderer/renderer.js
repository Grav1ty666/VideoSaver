// 全局运行时错误兜底：任何未捕获异常/未处理的 Promise 拒绝都打印到控制台，
// 便于排查（记录渲染进程启动错误）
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
const addressInput = document.getElementById('address');
const composingFields = new WeakSet();
let addressEdited = false;

document.addEventListener('compositionstart', (event) => {
  composingFields.add(event.target);
  if (event.target === addressInput) addressEdited = true;
}, true);
document.addEventListener('compositionend', (event) => {
  composingFields.delete(event.target);
}, true);
document.addEventListener('focusout', (event) => {
  composingFields.delete(event.target);
}, true);
addressInput.addEventListener('input', () => { addressEdited = true; });

function isImeKey(event) {
  return event.isComposing || event.keyCode === 229 || composingFields.has(event.target);
}

const sniffList = document.getElementById('sniff-list');
const taskList = document.getElementById('task-list');
const historyList = document.getElementById('history-list');
let historyTarget = historyList; // 当前渲染目标：浮层列表或 Backstage 内联容器
const sniffBadge = document.getElementById('sniff-badge');

const AD_MAX_SECONDS = 120; // 时长低于此值且存在更长视频 → 判定为广告

const DEFAULT_SETTINGS = {
  theme: 'light',
  lang: 'zh',
  homepage: 'about:blank',
  skipAds: true,
  adThreshold: 120,
};
let settings = { ...DEFAULT_SETTINGS };

// ---------------- 多语言 ----------------
const I18N = {
  zh: {
    shortcutAdd: '添加网站', shortcutUrl: '网站地址', shortcutInvalid: '请输入有效的网站地址。', shortcutRemove: '移除快捷方式',
    localVideoMissing: "找不到本地视频文件。", localVideoFailed: "无法播放此本地视频。",
    sniffEmptyHint: '播放网页上的视频后，检测到的链接会显示在这里。',
    taskEmptyHint: '使用「一键嗅探下载」或从嗅探结果中添加视频。',
    historyEmptyHint: '访问的网页会显示在这里。',
    libraryEmptyHint: '下载完成的视频会显示在这里。',
    castNoDeviceHint: '确认设备与电脑连接同一网络，或输入设备 IP 直连。',
    back: '后退', forward: '前进', reload: '刷新', addressPh: '输入网址或搜索内容',
    addressSubmit: '打开网址或搜索', sniffDownload: '一键嗅探下载', settings: '设置',
    sniffTitle: '嗅探结果', clear: '清空', sniffEmpty: '暂无嗅探结果',
    taskCompleted: '已完成', taskTitle: '下载任务', taskEmpty: '暂无下载任务',
    downloadIdle: '暂无进行中的下载', downloadSpeed: '速度', downloadSize: '大小', downloadTime: '剩余', downloadPhase: '状态',
    historyTitle: '浏览历史', historyClear: '清空历史', historyEmpty: '暂无浏览记录',
    taskClear: '清空', panelExpand: '展开面板', panelCollapse: '收起面板',
    settingsTitle: '设置', close: '关闭', theme: '夜间模式', appearance: '外观', themeLabel: '主题', themeLight: '浅色', themeDark: '深色', themeSystem: '跟随系统', lang: '语言',
    langZh: '中文', langEn: 'English', homepage: '浏览器首页',
    skipAds: '自动跳过广告', adThreshold: '广告判定时长(秒)', reset: '恢复默认',
    save: '保存', saved: '已保存', newTab: '新标签页',
    copy: '复制', download: '下载', cancel: '取消', delete: '删除',
    tagM3u8: 'M3U8', tagFile: '视频文件', tagMain: '正片', tagAd: '疑似广告', live: '直播流',
    phaseParsing: '解析播放列表...', phaseDownloading: '下载中', phaseMerging: '合并分片...', phaseConverting: '转换为 MP4...',
    tipSniffAnalyzing: '已嗅探到链接，正在分析时长与画质...',
    tipAnalyzing: '正在分析各链接时长与画质...',
    tipOnlyAds: '嗅探到的均为广告链接，请等待正片开始播放后重试。',
    tipRefreshing: '正在后台尝试静音加载视频，以检测下载链接…',
    tipNoSniff: '尚未检测到视频链接。如果网站要求手动播放，请点一次网页播放器。',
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
    loading: '正在加载…', grpNav: '导航', grpAct: '操作', grpView: '显示', grpTool: '工具', grpDl: '下载', grpMedia: '媒体', grpContent: '内容', grpCast: '投屏', quit: '退出', castPick: '请先在「已下载内容」中选择要投屏的视频', grpPanel: '面板', bsInfo: '信息', appTag: '视频嗅探下载器', version: '版本', bsInfoHint: '在左侧选择「已下载内容」「浏览历史」「设置」等，可管理你的视频与偏好。', tasks: '下载任务', sniff: '嗅探结果', fullscreen: '全屏', help: '帮助'
  },
  en: {
    shortcutAdd: 'Add site', shortcutUrl: 'Website address', shortcutInvalid: 'Enter a valid website address.', shortcutRemove: 'Remove shortcut',
    localVideoMissing: "The local video file was not found.", localVideoFailed: "Could not play this local video.",
    sniffEmptyHint: 'Play a video on the current page to detect downloadable links.',
    taskEmptyHint: 'Use One-click Sniff & Download or add a video from the detection results.',
    historyEmptyHint: 'Pages you visit will appear here.',
    libraryEmptyHint: 'Completed video downloads will appear here.',
    castNoDeviceHint: 'Connect your computer and device to the same network, or enter the device IP.',
    back: 'Back', forward: 'Forward', reload: 'Reload', addressPh: 'Enter URL or search',
    addressSubmit: 'Open URL or search', sniffDownload: 'One-click Sniff & Download', settings: 'Settings',
    sniffTitle: 'Sniffed', clear: 'Clear', sniffEmpty: 'No media detected yet',
    taskCompleted: 'Completed', taskTitle: 'Downloads', taskEmpty: 'No downloads yet',
    downloadIdle: 'No active downloads', downloadSpeed: 'Speed', downloadSize: 'Size', downloadTime: 'Time left', downloadPhase: 'Status',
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
    tipRefreshing: 'Trying to load the video muted to detect download links…',
    tipNoSniff: 'No video link detected yet. Press Play if the website requires it.',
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
    loading: 'Loading…', grpNav: 'Navigation', grpAct: 'Actions', grpView: 'View', grpTool: 'Tools', grpDl: 'Download', grpMedia: 'Media', grpContent: 'Content', grpCast: 'Cast', quit: 'Quit', castPick: 'Pick a video from Downloads first', grpPanel: 'Panel', bsInfo: 'Info', appTag: 'Video sniffer & downloader', version: 'Version', bsInfoHint: 'Choose Downloads, History or Settings on the left to manage your videos and preferences.', tasks: 'Downloads', sniff: 'Sniffed', fullscreen: 'Full Screen', help: 'Help'
  }
};

// 个人联系邮箱（用于“文件 - 信息”展示，可改为实际邮箱）
const APP_EMAIL = 'mali040929@gmail.com';

function t(key) {
  const dict = I18N[settings.lang] || I18N.zh;
  return dict[key] != null ? dict[key] : (I18N.zh[key] != null ? I18N.zh[key] : key);
}

function emptyState(icon, title, hint) {
  return `<div class="empty-state">
    <span class="empty-state-icon"><svg width="26" height="26" aria-hidden="true"><use href="#vi-${icon}"/></svg></span>
    <strong data-i18n="${title}">${t(title)}</strong>
    <p data-i18n="${hint}">${t(hint)}</p>
  </div>`;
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
  setHomepageEl.value = settings.homepage === 'about:blank' ? '' : settings.homepage;
  setSkipEl.checked = !!settings.skipAds;
  setThresholdEl.value = settings.adThreshold;
  applyI18n();
  renderShortcuts();
  refreshDownloadStatus();
}

function persist() { window.api.saveSettings(settings); }

// ---------------- 标签页 ----------------

let tabSeq = 0;
const tabList = []; 
let activeTab = null;

function updateBrowserLayout() {
  const rect = webviewsEl.getBoundingClientRect();
  const castBar = document.getElementById('cast-bar');
  const castTop = castBar && !castBar.classList.contains('hidden')
    ? castBar.getBoundingClientRect().top - 8
    : rect.bottom;
  const covered = !!document.querySelector('.overlay:not(.hidden), .backstage.open, .backstage.closing');
  window.api.browserLayout({
    covered,
    blank: activeTab?.url === 'about:blank',
    bounds: {
      x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width),
      height: Math.max(0, Math.round(Math.min(rect.bottom, castTop) - rect.top))
    }
  });
}

let backdropRequest = 0;
window.api.onBrowserBackdrop(async (image, id) => {
  const request = ++backdropRequest;
  if (!image) {
    webviewsEl.style.backgroundImage = '';
    return;
  }
  const preview = new Image();
  preview.src = image;
  try {
    await preview.decode();
    if (request !== backdropRequest) return;
    webviewsEl.style.backgroundImage = `url("${image}")`;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  } finally {
    window.api.browserBackdropReady(id);
  }
});

const newTabPage = document.getElementById('new-tab-page');
const shortcutList = document.getElementById('site-shortcuts');
const shortcutForm = document.getElementById('shortcut-form');
const shortcutInput = document.getElementById('shortcut-url');
const shortcutError = document.getElementById('shortcut-error');

function refreshNewTab() {
  newTabPage.hidden = activeTab?.url !== 'about:blank';
  updateBrowserLayout();
}

function renderShortcuts() {
  shortcutList.replaceChildren();
  for (const site of settings.shortcuts || []) {
    const tile = document.createElement('div');
    tile.className = 'site-tile';
    const open = document.createElement('button');
    open.type = 'button';
    open.title = site.title;
    const icon = document.createElement('span');
    icon.className = 'site-tile-icon';
    const initial = site.title.slice(0, 1).toUpperCase();
    icon.textContent = initial;
    if (site.icon) {
      const img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('load', () => icon.replaceChildren(img));
      img.src = site.icon;
    }
    const name = document.createElement('span');
    name.className = 'site-tile-title';
    name.textContent = site.title;
    const domain = document.createElement('span');
    domain.className = 'site-tile-domain';
    domain.textContent = new URL(site.url).hostname;
    open.append(icon, name, domain);
    if (site.description) {
      const description = document.createElement('span');
      description.className = 'site-tile-description';
      description.textContent = site.description;
      open.append(description);
    }
    open.addEventListener('click', () => navigate(site.url));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'site-tile-remove';
    remove.title = t('shortcutRemove');
    remove.setAttribute('aria-label', remove.title);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      settings.shortcuts = settings.shortcuts.filter((item) => item.url !== site.url);
      persist();
      renderShortcuts();
    });
    tile.append(open, remove);
    shortcutList.append(tile);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'site-add';
  add.innerHTML = '<span aria-hidden="true">＋</span>';
  add.append(document.createTextNode(t('shortcutAdd')));
  add.addEventListener('click', () => {
    shortcutForm.hidden = false;
    shortcutError.textContent = '';
    shortcutInput.focus();
  });
  shortcutList.append(add);
}

document.getElementById('shortcut-cancel').addEventListener('click', () => {
  shortcutForm.hidden = true;
  shortcutForm.reset();
});

shortcutForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  let url;
  try {
    const raw = shortcutInput.value.trim();
    url = new URL(raw.includes('://') ? raw : 'https://' + raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    shortcutError.textContent = t('shortcutInvalid');
    return;
  }
  const site = { url: url.href, title: url.hostname, icon: '' };
  if ((settings.shortcuts || []).some((item) => item.url === site.url)) return;
  settings.shortcuts = [...(settings.shortcuts || []), site];
  shortcutForm.hidden = true;
  shortcutForm.reset();
  persist();
  renderShortcuts();
  await enrichShortcut(site);
});

async function enrichShortcut(site) {
  const meta = await window.api.getShortcutMetadata(site.url).catch(() => null);
  if (!settings.shortcuts?.includes(site)) return;
  if (!meta) return;
  const parsed = document.createElement('template');
  parsed.innerHTML = meta.html;
  site.title = parsed.content.querySelector('title')?.textContent.trim() || site.title;
  const description = parsed.content.querySelector('meta[name="description" i], meta[property="og:description" i]');
  site.description = description?.getAttribute('content')?.replace(/\s+/g, ' ').trim() || '';
  const icon = parsed.content.querySelector('link[rel~="icon" i], link[rel="apple-touch-icon" i]');
  try {
    const iconUrl = new URL(icon?.getAttribute('href') || '/favicon.ico', meta.url);
    if (['http:', 'https:'].includes(iconUrl.protocol)) site.icon = iconUrl.href;
  } catch {}
  persist();
  renderShortcuts();
}
new ResizeObserver(updateBrowserLayout).observe(webviewsEl);
window.addEventListener('resize', updateBrowserLayout);
const overlayObserver = new MutationObserver(updateBrowserLayout);
document.querySelectorAll('.overlay, .backstage, #cast-bar').forEach((element) => {
  overlayObserver.observe(element, { attributes: true, attributeFilter: ['class'] });
});

function normalizeUrl(raw) {
  let url = (raw || '').trim();
  if (!url) return DEFAULT_SETTINGS.homepage;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    if (/^[\w.-]+\.[a-zA-Z]{2,}(\/|$|\?)/.test(url)) url = 'https://' + url;
    else url = 'https://www.bing.com/search?q=' + encodeURIComponent(url);
  }
  return url;
}

function startProgress(tab) {
  tab.loading = true;
  tab.tabEl.classList.add('loading');
  tab.tabEl.setAttribute('aria-busy', 'true');
}

function finishProgress(tab) {
  tab.loading = false;
  tab.tabEl.classList.remove('loading');
  tab.tabEl.removeAttribute('aria-busy');
}

window.api.onBrowserTabEvent((event) => {
  const tab = tabList.find((item) => item.id === event.id);
  if (!tab) return;
  if (event.name === 'loading') startProgress(tab);
  else if (event.name === 'loaded') finishProgress(tab);
  else if (event.name === 'navigating') cancelOneClick(tab);
  else if (event.name === 'navigated' || event.name === 'navigated-in-page') {
    tab.url = event.url;
    tab.canGoBack = event.canGoBack;
    tab.canGoForward = event.canGoForward;
    if (tab === activeTab) {
      refreshNavigationControls();
      refreshNewTab();
    }
    if (tab === activeTab && !addressEdited) addressInput.value = event.url === 'about:blank' ? '' : event.url;
    if (event.name === 'navigated') recordHistory(tab.url, tab.title);
  } else if (event.name === 'title') {
    tab.title = (event.title || '').trim();
    tab.titleEl.textContent = tab.title || t('newTab');
    tab.tabEl.title = tab.title || tab.url || '';
    recordHistory(tab.url, tab.title);
  }
});

function createTab(url, activate = true) {
  const target = normalizeUrl(url || DEFAULT_SETTINGS.homepage);
  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  const titleEl = document.createElement('span');
  titleEl.className = 'tab-title';
  titleEl.textContent = t('newTab');
  const closeEl = document.createElement('button');
  closeEl.className = 'tab-close';
  closeEl.title = t('close');
  closeEl.innerHTML = '<svg width="14" height="14" aria-hidden="true"><use href="#vi-close"/></svg>';
  tabEl.append(titleEl, closeEl);

  const tab = { id: ++tabSeq, tabEl, titleEl, title: '', url: target, canGoBack: false, canGoForward: false, loading: false, sniffPage: null, oneClick: null };
  tabEl.addEventListener('click', () => activateTab(tab));
  tabEl.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tab); }); // 鼠标中键关闭
  closeEl.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab); });

  tabsEl.appendChild(tabEl);
  tabList.push(tab);
  window.api.browserCreate(tab.id, target);
  if (activate) activateTab(tab);
  return tab;
}

function activateTab(tab) {
  const changed = activeTab !== tab;
  if (activeTab && changed) cancelOneClick(activeTab);
  activeTab = tab;
  refreshNavigationControls();
  refreshNewTab();
  window.api.browserSelect(tab.id);
  window.api.selectSnifferTab(tab.sniffPage?.webContentsId ?? null);
  for (const tb of tabList) tb.tabEl.classList.toggle('active', tb === tab);
  if (changed) {
    addressEdited = false;
    addressInput.value = tab.url === 'about:blank' ? '' : tab.url || '';
  }
  tab.tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
  refreshSniffer();
}

function closeTab(tab) {
  const idx = tabList.indexOf(tab);
  if (idx < 0) return;
  tabList.splice(idx, 1);
  cancelOneClick(tab);
  window.api.browserClose(tab.id);
  tab.tabEl.remove();
  if (!tabList.length) { createTab(); return; }
  if (activeTab === tab) activateTab(tabList[Math.min(idx, tabList.length - 1)]);
}

document.getElementById('btn-new-tab').addEventListener('click', () => createTab());

// ---------------- 导航 ----------------

function navigate(raw) {
  let url = (raw || '').trim();
  if (!url) return;
  url = normalizeUrl(url);
  addressEdited = false;
  if (activeTab) {
    startProgress(activeTab);
    window.api.browserAction(activeTab.id, 'load', url);
  }
  else createTab(url);
}

document.getElementById('btn-back').addEventListener('click', navBack);
document.getElementById('btn-forward').addEventListener('click', navForward);
document.getElementById('btn-reload').addEventListener('click', navReload);
document.getElementById('btn-go').addEventListener('click', () => navigate(addressInput.value));
addressInput.addEventListener('click', (event) => {
  if (event.detail === 1 && !composingFields.has(addressInput) && addressInput.selectionStart === addressInput.selectionEnd) {
    addressInput.select();
  }
});
addressInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !isImeKey(e)) navigate(addressInput.value); });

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
    el.innerHTML = emptyState('clock', 'historyEmpty', 'historyEmptyHint');
    return;
  }
  for (const h of historyItems) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const titleWrap = document.createElement('button');
    titleWrap.type = 'button';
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

    row.addEventListener('click', () => { closePanel(historyOverlay); closeBackstage(); navigate(h.url); });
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

const tasks = new Map();   // id -> {el, nameEl, statusEl, barEl, cancelBtn}
let historyItems = [];
function sniffItems(tab = activeTab) {
  return tab?.sniffPage?.items ?? [];
}

function tabForGuest(webContentsId) {
  return tabList.find((tab) => tab.sniffPage?.webContentsId === webContentsId);
}

function isAd(item, longest) {
  const duration = item.info?.duration;
  return item.type === 'm3u8' && duration > 0 && duration < AD_MAX_SECONDS && longest >= AD_MAX_SECONDS;
}

function maxDuration(items) {
  return items.reduce((longest, item) => Math.max(longest, item.info?.duration || 0), 0);
}

function refreshSniffer() {
  const items = sniffItems();
  const longest = maxDuration(items);
  const visible = items.filter((item) => !isAd(item, longest));
  renderSniffList(visible, longest);
  sniffBadge.textContent = String(visible.length);
  sniffBadge.classList.toggle('hidden', visible.length === 0);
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

window.api.onSnifferPage(({ webContentsId, pageId, url, tabId }) => {
  const tab = tabList.find((item) => item.id === tabId);
  if (!tab) return;
  tab.sniffPage = { webContentsId, pageId, url, items: [] };
  cancelOneClick(tab);
  if (tab === activeTab) {
    window.api.selectSnifferTab(webContentsId);
    refreshSniffer();
  }
});

window.api.onM3u8Found((item) => {
  const tab = tabForGuest(item.webContentsId);
  const page = tab?.sniffPage;
  if (page?.pageId !== item.pageId) return;
  page.items.unshift(item);
  if (tab !== activeTab) return;
  refreshSniffer();
  if (tab.oneClick?.phase === 'waiting' && tab.oneClick.page === page) {
    addTip(t('tipSniffAnalyzing'));
    scheduleDownload(tab, tab.oneClick, 3000);
  }
});

window.api.onM3u8Info((info) => {
  const tab = tabForGuest(info.webContentsId);
  const page = tab?.sniffPage;
  if (page?.pageId !== info.pageId) return;
  const item = page.items.find((candidate) => candidate.url === info.url);
  if (!item) return;
  item.info = info;
  if (tab !== activeTab) return;
  refreshSniffer();
  if (tab.oneClick?.phase === 'analyze' &&
      page.items.every((candidate) => candidate.type !== 'm3u8' || candidate.info)) {
    scheduleDownload(tab, tab.oneClick, 600);
  }
});

function renderSniffList(list, maxDur) {
  sniffList.innerHTML = '';
  if (!list.length) {
    sniffList.innerHTML = emptyState('search', 'sniffEmpty', 'sniffEmptyHint');
    return;
  }
  const tab = activeTab;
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
    dlBtn.addEventListener('click', () => startDownload(tab, item));

    row.append(urlEl, copyBtn, dlBtn);
    sniffList.appendChild(row);
  }
}

document.getElementById('btn-clear').addEventListener('click', () => {
  const tab = activeTab;
  if (!tab?.sniffPage) return;
  const { webContentsId, pageId } = tab.sniffPage;
  cancelOneClick(tab);
  tab.sniffPage = null;
  refreshSniffer();
  window.api.resetSniffer({ webContentsId, pageId });
});

// ---------------- 面板浮层（由顶部工具栏“面板”组打开） ----------------
const sniffOverlay = document.getElementById('sniff-overlay');
const taskOverlay = document.getElementById('task-overlay');
const historyOverlay = document.getElementById('history-overlay');

function openPanel(which) {
  if (which === 'sniff') sniffOverlay.classList.remove('hidden');
  else if (which === 'task') {
    taskOverlay.classList.remove('hidden');
    updateBrowserLayout();
  }
  else if (which === 'history') { historyTarget = historyList; renderHistory(); historyOverlay.classList.remove('hidden'); }
}
function closePanel(el) { el.classList.add('hidden'); }

document.getElementById('btn-sniff-close').addEventListener('click', () => closePanel(sniffOverlay));
sniffOverlay.addEventListener('click', (e) => { if (e.target === sniffOverlay) closePanel(sniffOverlay); });
taskOverlay.addEventListener('click', (event) => {
  if (event.target === taskOverlay) closePanel(taskOverlay);
});
document.getElementById('btn-task-close').addEventListener('click', () => {
  closePanel(taskOverlay);
  updateBrowserLayout();
});
document.getElementById('btn-history-close').addEventListener('click', () => closePanel(historyOverlay));

// ---------------- 下载任务：清空 ----------------
document.getElementById('btn-task-clear').addEventListener('click', () => {
  for (const id of tasks.keys()) window.api.cancelDownload(id);
  tasks.clear();
  refreshDownloadStatus();
  taskList.innerHTML = emptyState('download', 'taskEmpty', 'taskEmptyHint');
});

// ---------------- 智能选择（排除广告，同时长选最高画质） ----------------

function pickBest(items) {
  const longest = maxDuration(items);
  const eligible = items.filter((item) => !isAd(item, longest));
  const candidates = eligible.filter((item) => item.type === 'm3u8');
  if (!candidates.length) return eligible[0] || null;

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

function cancelOneClick(tab) {
  if (!tab.oneClick) return;
  clearTimeout(tab.oneClick.timer);
  tab.oneClick = null;
}

function scheduleDownload(tab, attempt, delay) {
  const deadline = Date.now() + delay;
  if (attempt.deadline <= deadline) return;
  attempt.deadline = deadline;
  clearTimeout(attempt.timer);
  attempt.phase = 'analyze';
  attempt.timer = setTimeout(() => {
    if (tab.oneClick !== attempt) return;
    cancelOneClick(tab);
    if (tab === activeTab && tab.sniffPage === attempt.page) downloadBest(tab);
  }, delay);
}

function downloadBest(tab) {
  const best = pickBest(sniffItems(tab));
  if (best) startDownload(tab, best);
  else addTip(t('tipOnlyAds'));
}

document.getElementById('btn-sniff-download').addEventListener('click', () => {
  const tab = activeTab;
  if (!tab || tab.oneClick) return;
  const items = sniffItems(tab);
  if (items.length) {
    if (items.some((item) => item.type === 'm3u8' && !item.info)) {
      addTip(t('tipAnalyzing'));
      const attempt = { page: tab.sniffPage };
      tab.oneClick = attempt;
      scheduleDownload(tab, attempt, 2500);
    } else {
      downloadBest(tab);
    }
    return;
  }

  if (!tab.sniffPage) return;
  const attempt = { phase: 'waiting', page: tab.sniffPage };
  tab.oneClick = attempt;
  window.api.selectSnifferTab(tab.sniffPage.webContentsId, true);
  addTip(t('tipRefreshing'));
  attempt.timer = setTimeout(() => {
    if (tab.oneClick !== attempt) return;
    cancelOneClick(tab);
    addTip(t('tipNoSniff'));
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

const PHASE_LABELS = {
  parsing: 'phaseParsing',
  downloading: 'phaseDownloading',
  merging: 'phaseMerging',
  converting: 'phaseConverting'
};
const downloadStatus = document.getElementById('download-status');
function toggleToolbarPopup(panel, open) {
  const wasHidden = panel.classList.contains('hidden');
  document.querySelectorAll('.toolbar-popup').forEach((popup) => closePanel(popup));
  if (wasHidden) open();
}

downloadStatus.addEventListener('click', () => toggleToolbarPopup(taskOverlay, () => openPanel('task')));
document.getElementById('toolbar-history').addEventListener('click', () => toggleToolbarPopup(historyOverlay, () => openPanel('history')));
document.getElementById('toolbar-library').addEventListener('click', () => toggleToolbarPopup(libraryOverlay, openLibrary));

document.addEventListener('click', (event) => {
  if (event.target.closest('.ribbon-shortcuts, .toolbar-popup .settings-card')) return;
  document.querySelectorAll('.toolbar-popup:not(.hidden)').forEach(closePanel);
}, true);

function refreshDownloadStatus() {
  const active = [...tasks.values()].filter((task) => !task.finished);
  let known = 0;
  let completion = 0;
  for (const { progress } of active) {
    if (progress.phase === 'merging' || progress.phase === 'converting') {
      known++;
      completion += 1;
    } else if (progress.total > 0) {
      known++;
      completion += Math.min(1, (progress.isFile ? progress.bytes : progress.done) / progress.total);
    }
  }
  downloadStatus.classList.toggle('working', active.length > 0);
  downloadStatus.classList.toggle('indeterminate', active.length > 0 && known === 0);
  downloadStatus.style.setProperty('--download-completion', known ? completion / known : 0);
  downloadStatus.title = active.length ? `${t('taskTitle')} (${active.length})` : t('taskTitle');
}

function downloadMetrics(progress) {
  const { phase, bytes = 0, done = 0, total = 0, speed = 0, isFile } = progress;
  const downloading = phase === 'downloading';
  const estimatedTotal = isFile ? total : (done > 0 && total > 0 ? bytes * total / done : 0);
  const size = bytes || estimatedTotal ? fmtBytes(bytes) : '—';
  const totalSize = estimatedTotal ? ' / ' + (!isFile && done < total ? '≈' : '') + fmtBytes(estimatedTotal) : '';
  const eta = downloading && speed > 0 && estimatedTotal > 0
    ? fmtDur(Math.max(0, Math.ceil((estimatedTotal - bytes) / speed))) || '0:00'
    : '—';
  return { downloading, speedText: downloading && speed > 0 ? fmtBytes(speed) + '/s' : '—', sizeText: size + totalSize, eta };
}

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

async function startDownload(tab, item) {
  if (!sniffItems(tab).includes(item)) return;
  const result = await window.api.downloadM3u8({
    url: item.url,
    type: item.type,
    referrer: item.referrer,
    title: tab.title
  });
  if (!result.started) return;

  taskList.querySelector('.empty-state')?.remove();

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

  const icon = document.createElement('span');
  icon.className = 'task-icon';
  icon.innerHTML = '<svg width="16" height="16" aria-hidden="true"><use href="#vi-download"/></svg>';
  top.append(icon, nameEl, cancelBtn);

  const track = document.createElement('div');
  track.className = 'progress-track';
  const barEl = document.createElement('div');
  barEl.className = 'progress-bar';
  track.appendChild(barEl);

  el.append(top, statusEl, track);
  taskList.prepend(el);
  tasks.set(result.id, { el, nameEl, statusEl, barEl, cancelBtn, progress: { phase: 'parsing' } });
  refreshDownloadStatus();
  document.querySelectorAll('.toolbar-popup:not(#task-overlay)').forEach(closePanel);
  openPanel('task');
}

window.api.onProgress((p) => {
  const tt = tasks.get(p.id);
  if (!tt) return;
  tt.progress = p;
  refreshDownloadStatus();
  if (p.phase === 'downloading') {
    const { speedText, sizeText, eta } = downloadMetrics(p);
    const completed = p.isFile ? p.bytes : p.done;
    const pct = p.total > 0 ? Math.min(100, 100 * completed / p.total) : 0;
    tt.barEl.style.setProperty('--task-progress', pct / 100);
    const details = [speedText, sizeText, eta === '—' ? '' : t('downloadTime') + ' ' + eta];
    tt.statusEl.textContent = details.filter((text) => text && text !== '—').join(' · ') || t('phaseDownloading');
    tt.statusEl.title = tt.statusEl.textContent;
  } else {
    tt.statusEl.textContent = t(PHASE_LABELS[p.phase] || p.phase);
    if (p.phase === 'merging' || p.phase === 'converting') tt.barEl.style.setProperty('--task-progress', '1');
  }
});

window.api.onDone((d) => {
  const tt = tasks.get(d.id);
  if (!tt) return;
  tt.finished = true;
  refreshDownloadStatus();
  tt.barEl.style.setProperty('--task-progress', '1');
  tt.statusEl.textContent = t('taskCompleted');
  tt.statusEl.className = 'task-status ok';
  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'task-name task-play';
  playButton.textContent = d.savePath.split(/[\\/]/).pop();
  playButton.title = t('play') + ' · ' + playButton.textContent;
  playButton.addEventListener('click', () => playLocal({ path: d.savePath, name: playButton.textContent }));
  tt.nameEl.replaceWith(playButton);
  tt.nameEl = playButton;
  const folder = document.createElement('button');
  folder.type = 'button';
  folder.className = 'mini task-folder';
  setActionIcon(folder, 'folder', 'openFolder');
  folder.addEventListener('click', () => window.api.openFolder(d.savePath));
  tt.cancelBtn.replaceWith(folder);
});

window.api.onError((d) => {
  const tt = tasks.get(d.id);
  if (!tt) return;
  tt.finished = true;
  refreshDownloadStatus();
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
// 保存按钮：一次性收集所有设置项并保存，按钮短暂显示"已保存"
document.getElementById('btn-settings-save').addEventListener('click', () => {
  settings.theme = setThemeEl.value;
  settings.lang = setLangEl.value;
  settings.homepage = (setHomepageEl.value || '').trim() || DEFAULT_SETTINGS.homepage;
  settings.skipAds = setSkipEl.checked;
  const n = parseInt(setThresholdEl.value, 10);
  settings.adThreshold = isNaN(n) ? DEFAULT_SETTINGS.adThreshold : n;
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
    libraryTarget.innerHTML = emptyState('folder', 'libraryEmpty', 'libraryEmptyHint');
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

function setActionIcon(button, icon, label) {
  button.classList.add('file-action-icon');
  button.dataset.i18nTitle = label;
  button.title = t(label);
  button.setAttribute('aria-label', t(label));
  button.innerHTML = `<svg width="16" height="16" aria-hidden="true"><use href="#vi-${icon}"/></svg>`;
}

function renderLibraryFrom(items, target) {
  const el = target || libraryTarget;
  el.innerHTML = '';
  if (!items || !items.length) {
    el.innerHTML = emptyState('folder', 'libraryEmpty', 'libraryEmptyHint');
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
    setActionIcon(playBtn, 'play', 'play');
    playBtn.addEventListener('click', () => playLocal(it));
    const castBtn = document.createElement('button');
    castBtn.className = 'mini cast-btn';
    castBtn.textContent = '📺 ' + t('cast');
    castBtn.addEventListener('click', () => openCastPanel(it));
    const folderBtn = document.createElement('button');
    folderBtn.className = 'mini';
    setActionIcon(folderBtn, 'folder', 'openFolder');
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

const playerStatus = document.getElementById('player-status');
let playerRequest = 0;

async function playLocal(it) {
  closePlayer();
  const request = playerRequest;
  playerName.textContent = it.name;
  playerStatus.textContent = t('loading');
  playerStatus.hidden = false;
  playerOverlay.classList.remove('hidden');
  try {
    const source = await window.api.getLocalVideo(it.path);
    if (request !== playerRequest) return;
    if (!source) {
      playerStatus.textContent = t('localVideoMissing');
      return;
    }
    playerVideo.src = source;
    await playerVideo.play();
    if (request === playerRequest) playerStatus.hidden = true;
  } catch {
    if (request === playerRequest) playerStatus.textContent = t('localVideoFailed');
  }
}

function closePlayer() {
  playerRequest++;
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
    castDeviceList.innerHTML = emptyState('computer', 'castNoDevice', 'castNoDeviceHint');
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
castIpInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !isImeKey(e)) connectByIp(); });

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

const browserChrome = document.getElementById('browser-chrome');
const ribbonDownloadGroup = document.querySelector('.download-group');
let activeRibbon = document.querySelector('.ribbon-panel.active');

function highlightRibbon(panel) {
  ribbonTabs.querySelectorAll('.ribbon-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.ribbon === panel?.dataset.panel);
  });
}

function selectRibbon(name) {
  const target = document.querySelector(`.ribbon-panel[data-panel="${name}"]`);
  if (!target) return;
  highlightRibbon(target);
  if (target === activeRibbon) return;

  target.moveBefore(browserChrome, name === 'home' ? ribbonDownloadGroup : null);
  activeRibbon?.classList.remove('active');
  target.classList.add('active');
  activeRibbon = target;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function bsHeading(text, action) {
  const header = document.createElement('header');
  header.className = 'bs-page-header';
  const heading = document.createElement('h2');
  heading.className = 'bs-heading';
  heading.textContent = text;
  header.appendChild(heading);
  if (action) header.appendChild(action);
  return header;
}

function moveSettingsHome() {
  if (settingsCard && settingsCard.parentElement !== overlay) {
    overlay.appendChild(settingsCard);
  }
}

function renderLibraryInline() {
  const wrap = document.createElement('div');
  wrap.className = 'bs-list';
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'mini danger';
  clearBtn.dataset.i18n = 'clearAll';
  clearBtn.textContent = t('clearAll');
  clearBtn.addEventListener('click', clearLibrary);
  bsContent.append(bsHeading(t('libraryTitle'), clearBtn), wrap);
  libraryTarget = wrap;
  window.api.getDownloaded().then((items) => renderLibraryFrom(items)).catch(() => {
    wrap.innerHTML = emptyState('folder', 'libraryEmpty', 'libraryEmptyHint');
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
  bsContent.append(bsHeading(t('settingsTitle')), settingsCard);
  refreshCacheInfo();
}

function renderBackstageContent(view) {
  returnSettingsCard();
  moveSettingsHome();
  bsContent.innerHTML = '';
  bsContent.parentElement.scrollTop = 0;
  if (view === 'info') {
    bsContent.innerHTML =
      '<div class="bs-info">' +
      '<header class="bs-page-header bs-logo"><img class="bs-logo-icon" src="app.png" alt="VideoSaver" onerror="this.style.display=\'none\'" /><span>VideoSaver</span></header>' +
      '<div class="bs-sub">' + t('appTag') + '</div>' +
      '<div class="bs-row"><span class="bs-k">' + t('version') + '</span><span class="bs-v">' + (appVersion || '—') + '</span></div>' +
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
  backstageEl.classList.remove('closing');
  backstageEl.classList.add('open');
  highlightRibbon(null);
  selectBackstageItem('info');
}

async function closeBackstage() {
  if (!backstageEl.classList.contains('open')) return;
  backstageEl.classList.replace('open', 'closing');
  highlightRibbon(activeRibbon);

  const slide = backstageEl.getAnimations().find(
    (animation) => animation.transitionProperty === 'transform'
  );
  const finished = !slide || await slide.finished.then(() => true, () => false);
  if (finished && backstageEl.classList.contains('closing')) {
    backstageEl.classList.remove('closing');
    returnSettingsCard();
    bsContent.innerHTML = '';
  }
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
  if (e.key === 'Escape' && !isImeKey(e) && backstageEl.classList.contains('open')) closeBackstage();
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
document.getElementById('toolbar-reload').addEventListener('click', navReload);
document.getElementById('toolbar-settings').addEventListener('click', () => {
  openBackstage();
  selectBackstageItem('settings');
});
const ribbonHelp = document.querySelector('.ribbon-help');
if (ribbonHelp) ribbonHelp.addEventListener('click', () => { openBackstage(); selectBackstageItem('info'); });

// 导航辅助函数（供 QAT 使用）
function refreshNavigationControls() {
  for (const button of document.querySelectorAll('#btn-back, #qat-back')) {
    button.disabled = !activeTab?.canGoBack;
  }
  for (const button of document.querySelectorAll('#btn-forward, #qat-forward')) {
    button.disabled = !activeTab?.canGoForward;
  }
}

function navBack() { if (activeTab?.canGoBack) window.api.browserAction(activeTab.id, 'back'); }
function navForward() { if (activeTab?.canGoForward) window.api.browserAction(activeTab.id, 'forward'); }
function navReload() { if (activeTab) window.api.browserAction(activeTab.id, 'reload'); }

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
  for (const site of settings.shortcuts || []) {
    if (site.description === undefined) void enrichShortcut(site);
  }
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
