// electron-builder 备用配置（用 --config 加载）：
//   npx electron-builder --config build/eb.config.cjs
// 注意：默认打包命令 `npm run dist` 读取的是 package.json 里的 "build" 字段，
//       两份配置的 files / nsis 等字段需保持一致（此处已与其对齐）。
// 不设置任何 sign / win.sign / 证书，构建将以未签名方式完成，
// electron-builder 不会下载/解压 winCodeSign（其归档含 macOS 符号链接，
// 在 Windows 免提权环境下会解压失败）。同时未签名安装包仍可在目标机器正常运行
// （仅会触发 SmartScreen 提示，不影响安装与使用）。
const config = {
  appId: 'com.mali040929.videosaver',
  productName: 'VideoSaver',
  executableName: 'VideoSaver',
  copyright: 'Copyright © 2026 mali040929@gmail.com',
  directories: {
    output: 'dist',
    buildResources: 'build'
  },
  files: [
    'package.json',
    'main.js',
    'preload.js',
    'splash-preload.js',
    'cast.js',
    'downloader.js',
    'renderer/**/*',
    'splash.html',
    'app.ico',
    'app.png',
    'node_modules/ffmpeg-static/**'
  ],
  extraResources: [
    { from: 'build/vc_redist.x64.exe', to: 'vc_redist.x64.exe' }
  ],
  asarUnpack: [
    'node_modules/ffmpeg-static/**'
  ],
  win: {
    target: [
      { target: 'nsis', arch: 'x64' }
    ],
    icon: 'app.ico',
    requestedExecutionLevel: 'requireAdministrator',
    publisherName: 'mali040929@gmail.com'
  },
  nsis: {
    oneClick: false,
    perMachine: true,
    allowToChangeInstallationDirectory: true,
    runAfterFinish: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'VideoSaver',
    artifactName: 'VideoSaver_${version}_setup.exe',
    include: 'build/installer.nsh'
  }
};
module.exports = config;
