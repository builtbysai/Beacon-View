; Beacon NSIS additions (ADR 0083), included by electron-builder.

!macro customInstall
  ; Register beaconsecureview:// for this user so Google sign-in and camera
  ; setup links open Beacon even before its first launch.
  WriteRegStr SHCTX "Software\Classes\beaconsecureview" "" "URL:Beacon"
  WriteRegStr SHCTX "Software\Classes\beaconsecureview" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\beaconsecureview\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\beaconsecureview\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; One-click camera setup: a pre-configured download carries a short-lived
  ; pairing code in its file name. Record the installer's own name; the app
  ; reads it once on first launch, finishes setup, and deletes it. An
  ; ordinary installer's name contains no code and is simply discarded.
  ; An automatic update must not replace an unused setup handoff with the
  ; updater's generic installation filename or recreate a consumed handoff.
  ${ifNot} ${isUpdated}
    CreateDirectory "$APPDATA\Beacon"
    FileOpen $0 "$APPDATA\Beacon\pending-camera-setup.txt" w
    FileWrite $0 "$EXEFILE"
    FileClose $0
  ${endIf}
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller before installing the new version
  ; (ADR 0085); keep the link handler and pending setup through the update.
  ; A real uninstall clears only the installer-owned, short-lived pairing
  ; handoff, not sessions, preferences, camera credentials or other files.
  ${ifNot} ${isUpdated}
    DeleteRegKey SHCTX "Software\Classes\beaconsecureview"
    Delete "$APPDATA\Beacon\pending-camera-setup.txt"
  ${endIf}
!macroend
