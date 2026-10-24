# VideoSaver — M3U8 嗅探浏览器

[![Latest Release](https://img.shields.io/github/v/release/Grav1ty666/VideoSaver?label=release&style=for-the-badge)](https://github.com/Grav1ty666/VideoSaver/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/Grav1ty666/VideoSaver/total?label=downloads&style=for-the-badge)](https://github.com/Grav1ty666/VideoSaver/releases)

内置浏览器的视频嗅探下载工具（Electron）。在内置浏览器中打开视频网页并播放，软件会自动嗅探页面请求中的 m3u8 / mp4 / flv 等视频链接，点击"一键嗅探下载"即可选择保存位置并下载为 MP4。

当前版本：**4.4.2**（更新内容见 `CHANGELOG.md`）

## Releases / 下载

- [下载最新稳定版](https://github.com/Grav1ty666/VideoSaver/releases/latest)：Windows x64 安装包
- [查看全部版本](https://github.com/Grav1ty666/VideoSaver/releases)：稳定版与 Beta 历史版本
- 每个 Release 均包含对应版本的更新日志和 `SHA256SUMS.txt` 校验文件

> 安装包当前未进行代码签名，Windows SmartScreen 可能显示未知发布者提示。

## 功能

- 内置 Chromium 浏览器：地址栏、前进/后退/刷新，弹窗自动在当前页打开
- 自动嗅探：拦截网络请求，识别 `.m3u8`（含按 Content-Type 识别）及 `.mp4`/`.flv` 等直链
- m3u8 下载器：
  - master playlist 自动选择最高清晰度
  - 支持 AES-128 加密流自动解密（不支持 DRM）
  - 8 线程并发下载分片，失败自动重试
  - 自动合并分片并通过 ffmpeg 无损转封装为 MP4
- 一键嗅探下载：优先取最新嗅探到的 m3u8，若无则自动刷新页面等待嗅探
- 下载时弹出保存对话框选择位置，默认 MP4 格式；显示实时进度，支持取消
- 独立启动窗（splash）与「已下载内容 / 浏览历史 / 设置」面板

## 环境要求

- Windows x64（打包目标平台）
- Node.js 18+ 与 npm（仅开发/打包需要，运行时已随 Electron 打包，用户无需安装）

## 安装与运行

```powershell
npm install
npm start
```

> 国内网络下 Electron 下载慢，可先设置镜像：
> ```powershell
> $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
> npm install
> ```

## 打包安装包

```powershell
npm run dist
```

产物为 `dist\VideoSaver_<version>_setup.exe`（NSIS 安装包，`perMachine` 安装、需管理员权限，安装时静默安装包内附带的 VC++ 运行库）。

- 默认读取 `package.json` 中的 `build` 字段；`build/eb.config.cjs` 是内容一致的备用配置，可用 `npx electron-builder --config build/eb.config.cjs` 指定。
- 构建不配置代码签名，因此 electron-builder 不会下载 winCodeSign，未签名安装包在目标机器可正常安装使用（仅会触发 SmartScreen 提示）。
- `build/vc_redist.x64.exe` 是打包必需的外部资源（随 `extraResources` 一起进安装包），已入库。

## 使用方法

1. 在地址栏输入视频网页地址并回车
2. 点击页面中的播放按钮，底部"嗅探结果"面板会出现捕获的链接
3. 点击"一键嗅探下载"（或列表中某条的"下载"按钮）
4. 选择保存位置（默认 .mp4），等待下载、合并、转换完成

## 项目结构

```
main.js             主进程：窗口、splash、IPC、历史/设置，嗅探与下载调度
preload.js          主窗口 preload（contextBridge API）
cast.js             投屏（DLNA/本地中转代理）实现
downloader.js       m3u8/mp4 下载器（分片并发、AES-128 解密、ffmpeg 转封装）
splash.html         启动窗页面
splash-preload.js   启动窗 preload
renderer/           渲染进程：index.html / renderer.js / style.css / app.png
app.ico, app.png    应用图标（app.png 同时被「文件-信息」页引用）
build/
  eb.config.cjs     electron-builder 备用配置
  installer.nsh     NSIS 安装脚本补充（欢迎/完成页文案、安装 VC++ 运行库）
  vc_redist.x64.exe 打包所需的 VC++ 运行库（electron-builder extraResources）
CHANGELOG.md        版本更新日志
```

`node_modules/`、`dist/`、`build/node/`（本地便携 Node 工具链）与构建日志已在 `.gitignore` 中忽略。

## 说明与限制

- 仅支持 HLS（m3u8）明文流与 AES-128 加密流；Widevine 等 DRM 内容无法下载
- blob: 地址本身不是真实视频地址，软件嗅探的是其背后的 m3u8 网络请求，正常播放即可捕获
- 请仅下载您有权保存的内容，遵守目标网站的服务条款与版权法规

---

Copyright © 2026 mali040929@gmail.com
