// splash 加载窗口的预加载脚本：仅暴露一个最小通信桥，
// 供独立 splash 窗口与主进程交互（进度推送 + 窗口控制）。
// 与业务主窗口 preload.js 完全分离，保持“splash 逻辑”与“主窗口逻辑”解耦。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('splash', {
  // 主进程通过 ipcRenderer.send('splash-progress', { percent, text }) 推送进度（本窗口不再展示文案）
  onProgress: (cb) => ipcRenderer.on('splash-progress', (event, data) => cb(data)),
  // 最小化 / 关闭窗口（关闭即退出应用，因主窗口尚未创建）
  minimize: () => ipcRenderer.send('splash-min'),
  close: () => ipcRenderer.send('splash-close'),
});
