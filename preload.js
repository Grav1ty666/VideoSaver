const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  browserCreate: (id, url) => ipcRenderer.send('browser-create', id, url),
  browserSelect: (id) => ipcRenderer.send('browser-select', id),
  browserClose: (id) => ipcRenderer.send('browser-close', id),
  browserLayout: (layout) => ipcRenderer.send('browser-layout', layout),
  browserAction: (id, action, url) => ipcRenderer.send('browser-action', id, action, url),
  browserBackdropReady: (id) => ipcRenderer.send('browser-backdrop-ready', id),
  onBrowserBackdrop: (callback) => ipcRenderer.on('browser-backdrop', (_event, image, id) => callback(image, id)),
  onBrowserTabEvent: (callback) => ipcRenderer.on('browser-tab-event', (_event, data) => callback(data)),
  onSnifferPage: (cb) => ipcRenderer.on('sniffer-page', (_event, page) => cb(page)),
  onM3u8Found: (cb) => ipcRenderer.on('m3u8-found', (e, d) => cb(d)),
  onM3u8Info: (cb) => ipcRenderer.on('m3u8-info', (e, d) => cb(d)),
  onOpenUrl: (cb) => ipcRenderer.on('open-url', (e, url) => cb(url)),
  onOpenUrlBg: (cb) => ipcRenderer.on('open-url-bg', (e, url) => cb(url)),
  downloadM3u8: (data) => ipcRenderer.invoke('download-m3u8', data),
  cancelDownload: (id) => ipcRenderer.send('cancel-download', id),
  selectSnifferTab: (id, restart = false) => ipcRenderer.send('select-sniffer-tab', id, restart),
  resetSniffer: (page) => ipcRenderer.send('reset-sniffer', page),
  onProgress: (cb) => ipcRenderer.on('download-progress', (e, d) => cb(d)),
  onDone: (cb) => ipcRenderer.on('download-done', (e, d) => cb(d)),
  onError: (cb) => ipcRenderer.on('download-error', (e, d) => cb(d)),
  // 历史记录
  getHistory: () => ipcRenderer.invoke('history-get'),
  addHistory: (item) => ipcRenderer.send('history-add', item),
  deleteHistory: (url) => ipcRenderer.send('history-delete', url),
  clearHistory: () => ipcRenderer.send('history-clear'),
  // 设置
  getSettings: () => ipcRenderer.invoke('settings-get'),
  getShortcutMetadata: (url) => ipcRenderer.invoke('shortcut-metadata', url),
  saveSettings: (s) => ipcRenderer.invoke('settings-update', s),
  // 缓存
  getCacheInfo: () => ipcRenderer.invoke('cache-info'),
  clearCache: () => ipcRenderer.invoke('cache-clear'),
  // 已下载内容
  getLocalVideo: (filePath) => ipcRenderer.invoke('downloaded-local-video', filePath),
  getDownloaded: () => ipcRenderer.invoke('downloaded-get'),
  deleteDownloaded: (p, deleteFile) => ipcRenderer.invoke('downloaded-delete', { path: p, deleteFile: !!deleteFile }),
  clearDownloaded: () => ipcRenderer.invoke('downloaded-clear'),
  openFolder: (p) => ipcRenderer.send('open-folder', p),
  // 投屏（DLNA + AirPlay 媒体推送）
  castDiscoverStart: () => ipcRenderer.invoke('cast-discover-start'),
  castDiscoverStop: () => ipcRenderer.invoke('cast-discover-stop'),
  castGetDevices: () => ipcRenderer.invoke('cast-devices-get'),
  castConnectIp: (ip) => ipcRenderer.invoke('cast-connect-ip', ip),
  castStart: (data) => ipcRenderer.invoke('cast-start', data),
  castControl: (action, value) => ipcRenderer.invoke('cast-control', { action, value }),
  castStop: () => ipcRenderer.invoke('cast-stop'),
  castDiagnose: () => ipcRenderer.invoke('cast-diagnose'),
  castLogs: () => ipcRenderer.invoke('cast-logs'),
  onCastDevices: (cb) => ipcRenderer.on('cast-devices', (e, d) => cb(d)),
  onCastSession: (cb) => ipcRenderer.on('cast-session', (e, d) => cb(d)),
  onCastLog: (cb) => ipcRenderer.on('cast-log', (e, d) => cb(d)),
  // 退出应用
  quit: () => ipcRenderer.send('app-quit'),
  // 窗口控制（自定义标题栏）
  winMin: () => ipcRenderer.send('win-min'),
  winToggleMax: () => ipcRenderer.send('win-toggle-max'),
  winClose: () => ipcRenderer.send('win-close'),
  winIsMax: () => ipcRenderer.invoke('win-is-max'),
  // 应用版本
  getVersion: () => ipcRenderer.invoke('app-version')
});
