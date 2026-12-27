; What the Windows installer does beside electron-builder's own steps, which take this file in by its name.

; Uninstalling, but not an update's silent uninstall of the version before: Chrome no longer finds MoPilot's native
; messaging host (electron/capabilities/browser/chromeHostWindows.cjs HOSTS_KEY).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\ai.mopilot.code.chrome"
  ${endIf}
!macroend
