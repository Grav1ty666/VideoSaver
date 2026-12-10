# VideoSaver

VideoSaver 是一个面向 Windows x64 的视频下载工具。它内置 Chromium，可在播放网页视频时发现媒体链接，并将支持的视频保存为 MP4。

[![Latest Release](https://img.shields.io/github/v/release/Grav1ty666/VideoSaver?label=release&style=for-the-badge)](https://github.com/Grav1ty666/VideoSaver/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/Grav1ty666/VideoSaver/total?label=downloads&style=for-the-badge)](https://github.com/Grav1ty666/VideoSaver/releases)

[下载 Windows 版](https://github.com/Grav1ty666/VideoSaver/releases/latest) · [下载与运行](#下载与运行) · [使用方法](#使用方法) · [源码与开发](#源码与开发) · [使用范围](#使用范围) · [反馈与贡献](#反馈与贡献)

## 关于本仓库

本仓库维护 Electron 应用源码、Windows 安装包构建配置和更新记录。面向普通用户的已打包版本见 [GitHub Releases](https://github.com/Grav1ty666/VideoSaver/releases)；开发者可从源码运行。

## 下载与运行

- [下载 Windows x64 安装包（4.6.0）](https://github.com/Grav1ty666/VideoSaver/releases/download/v4.6.0/VideoSaver_4.6.0_setup.exe) · [查看最新版说明](https://github.com/Grav1ty666/VideoSaver/releases/latest)
- [查看全部版本](https://github.com/Grav1ty666/VideoSaver/releases)：稳定版与 Beta 历史版本
- 发布说明中提供更新记录；下载后可按 Releases 中的 `SHA256SUMS.txt` 核对文件

> 安装包当前未进行代码签名，Windows SmartScreen 可能显示未知发布者提示。

## 使用方法

1. 在地址栏输入视频网页地址并回车
2. 点击页面中的播放按钮，底部"嗅探结果"面板会出现捕获的链接
3. 点击"一键嗅探下载"（或列表中某条的"下载"按钮）
4. 选择保存位置（默认 .mp4），等待下载、合并、转换完成

## 主要功能

- 内置 Chromium 浏览器：地址栏、前进/后退/刷新，弹窗自动在当前页打开
- 自动嗅探：拦截网络请求，识别 `.m3u8`（含按 Content-Type 识别）及 `.mp4`/`.flv` 等直链
- m3u8 下载器：
  - master playlist 自动选择最高清晰度
  - 支持 AES-128 加密流自动解密（不支持 DRM）
  - 8 线程并发下载分片，失败自动重试
  - 自动合并分片并保存为 MP4，优先无损转封装，必要时转码
- 一键嗅探下载：优先取最新嗅探到的 m3u8，若无则自动刷新页面等待嗅探
- 下载时弹出保存对话框选择位置，默认 MP4 格式；显示实时进度，支持取消
- 「已下载内容 / 浏览历史 / 设置」面板

## 源码与开发

开发和打包需要 Node.js 18+ 与 npm；安装发布版的用户无需另装 Node.js。

### 从源码运行

```powershell
npm install
npm start
```

> 国内网络下 Electron 下载慢，可先设置镜像：
> ```powershell
> $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
> npm install
> ```

### 构建安装包

```powershell
npm run dist
```

产物为 `dist\VideoSaver_<version>_setup.exe`（NSIS 安装包，`perMachine` 安装、需管理员权限，安装时静默安装包内附带的 VC++ 运行库）。

- 默认读取 `package.json` 中的 `build` 字段；`build/eb.config.cjs` 是内容一致的备用配置，可用 `npx electron-builder --config build/eb.config.cjs` 指定。
- 构建不配置代码签名，因此 electron-builder 不会下载 winCodeSign，未签名安装包在目标机器可正常安装使用（仅会触发 SmartScreen 提示）。
- `build/vc_redist.x64.exe` 是打包必需的外部资源（随 `extraResources` 一起进安装包），已入库。

### 项目结构

```
main.js             主进程：窗口、IPC、历史/设置，嗅探与下载调度
preload.js          主窗口 preload（contextBridge API）
cast.js             投屏（DLNA/本地中转代理）实现
downloader.js       m3u8/mp4 下载器（分片并发、AES-128 解密、ffmpeg 转封装）
renderer/           渲染进程：index.html / renderer.js / style.css / app.png
app.ico, app.png    应用图标（app.png 同时被「文件-信息」页引用）
build/
  eb.config.cjs     electron-builder 备用配置
  installer.nsh     NSIS 安装脚本补充（欢迎/完成页文案、安装 VC++ 运行库）
  vc_redist.x64.exe 打包所需的 VC++ 运行库（electron-builder extraResources）
CHANGELOG.md        版本更新日志
```

`node_modules/`、`dist/`、`build/node/`（本地便携 Node 工具链）与构建日志已在 `.gitignore` 中忽略。

## 使用范围

- HLS（m3u8）支持明文流和 AES-128 流；不支持 Widevine 等 DRM 保护内容
- blob: 地址本身不是真实视频地址，软件嗅探的是其背后的 m3u8 网络请求，正常播放即可捕获
- 请仅下载您有权保存的内容，遵守目标网站的服务条款与版权法规

## 反馈与贡献

欢迎在 [GitHub Issues](https://github.com/Grav1ty666/VideoSaver/issues) 提交问题或建议。反馈播放或下载问题时，请说明 VideoSaver 版本、Windows 版本、复现步骤及现象；不要上传含 Cookie、令牌或私人链接的请求日志。

Copyright © 2026 mali040929@gmail.com

## 视觉识别

界面线条图标取自 [Grav1ty666 视觉识别系统](https://github.com/Grav1ty666/visual-identity-system/tree/9e8a4f0490b327792ca62d73d703e5f391122b6c)。应用图标原稿为 [`renderer/app-icon.svg`](renderer/app-icon.svg)，Windows 图标包含 16、24、32、48、64、128 和 256 px。
