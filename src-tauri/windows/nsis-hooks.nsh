; NovaS3 v3 NSIS Installer Hooks
; Bundle WebView2Loader.dll and gnullvm libunwind.dll (when present) into $INSTDIR
; without colliding with bundle.resources or target/release/libunwind.dll.

!define HOOKS_DIR "${__FILEDIR__}"

!macro NSIS_HOOK_PREINSTALL
  !if /FileExists "..\..\WebView2Loader.dll"
    File /a "/oname=WebView2Loader.dll" "..\..\WebView2Loader.dll"
  !endif
  !if /FileExists "${HOOKS_DIR}\runtime\libunwind.dll"
    File /a "/oname=libunwind.dll" "${HOOKS_DIR}\runtime\libunwind.dll"
  !endif
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\libunwind.dll"
!macroend
