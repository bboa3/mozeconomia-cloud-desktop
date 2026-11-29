; Extra uninstall steps (electron-builder NSIS include).
; The app data folder (%APPDATA%\MozEconomia Cloud) is kept on purpose: it holds the POS offline
; outbox, so a reinstall still sends the sales made without internet.

!macro customUnInstall
	; An update also runs the old uninstaller: only clean up on a real uninstall.
	${ifNot} ${isUpdated}
		; "Abrir quando o Windows inicia" (app.setLoginItemSettings, name in src/main/main.js)
		DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MozEconomia Cloud"
		DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "MozEconomia Cloud"
		; Downloaded updates
		RMDir /r "$LOCALAPPDATA\mozeconomia-cloud-desktop-updater"
	${endIf}
!macroend
