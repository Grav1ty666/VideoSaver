!define MUI_BRANDINGTEXT "mali040929@gmail.com"
!define MUI_WELCOMEPAGE_TEXT "VideoSaver 视频嗅探下载器$\r$\n$\r$\n本软件属于 mali040929@gmail.com。$\r$\n点击“下一步”开始安装。"
!define MUI_FINISHPAGE_TEXT "安装已完成。$\r$\n$\r$\n本软件属于 mali040929@gmail.com。$\r$\n勾选下方选项可在安装后直接启动软件。"

!macro VideoSaverCastFirewall COMMAND ACTION
  nsExec::ExecToLog 'netsh.exe advfirewall firewall ${COMMAND} rule name="VideoSaver Cast SSDP" dir=in ${ACTION} protocol=UDP localport=1900 program="$INSTDIR\VideoSaver.exe" profile=any'
  Pop $0
  nsExec::ExecToLog 'netsh.exe advfirewall firewall ${COMMAND} rule name="VideoSaver Cast mDNS" dir=in ${ACTION} protocol=UDP localport=5353 program="$INSTDIR\VideoSaver.exe" profile=any'
  Pop $0
  nsExec::ExecToLog 'netsh.exe advfirewall firewall ${COMMAND} rule name="VideoSaver Cast HTTP" dir=in ${ACTION} protocol=TCP localport=18760-18790 program="$INSTDIR\VideoSaver.exe" profile=any'
  Pop $0
!macroend

!macro customInstall
  !insertmacro VideoSaverCastFirewall delete ""
  !insertmacro VideoSaverCastFirewall add "action=allow"
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\resources\vc_redist.x64.exe"
    ExecWait '"$INSTDIR\resources\vc_redist.x64.exe" /install /quiet /norestart'
    Delete "$INSTDIR\resources\vc_redist.x64.exe"
  ${EndIf}
!macroend

!macro customUnInstall
  !insertmacro VideoSaverCastFirewall delete ""
!macroend
