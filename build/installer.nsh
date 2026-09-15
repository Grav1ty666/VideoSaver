!define MUI_BRANDINGTEXT "mali040929@gmail.com"
!define MUI_WELCOMEPAGE_TEXT "VideoSaver 视频嗅探下载器$\r$\n$\r$\n本软件属于 mali040929@gmail.com。$\r$\n点击“下一步”开始安装。"
!define MUI_FINISHPAGE_TEXT "安装已完成。$\r$\n$\r$\n本软件属于 mali040929@gmail.com。$\r$\n勾选下方选项可在安装后直接启动软件。"

!macro customInstall
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\resources\vc_redist.x64.exe"
    ExecWait '"$INSTDIR\resources\vc_redist.x64.exe" /install /quiet /norestart'
    Delete "$INSTDIR\resources\vc_redist.x64.exe"
  ${EndIf}
!macroend
