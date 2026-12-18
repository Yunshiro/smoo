!include "LogicLib.nsh"
!include "WinMessages.nsh"

; Verify the installation directory when leaving the directory page so the
; final path always ends with the app folder name (e.g. D:\app -> D:\app\Smoo).
; electron-builder only normalizes $INSTDIR right before installation, which
; leaves the directory page showing the selected parent folder and can cause
; the app to be installed into the user-selected directory as-is.
!define MUI_DIRECTORYPAGE_VERIFYONLEAVE

Function .onVerifyInstDir
  Push $0
  Push $1
  Push $2
  Push $3

  ${If} $INSTDIR == ""
    Goto done
  ${EndIf}

  ; Strip trailing backslashes, except for drive roots like "D:\".
strip_trailing:
  StrLen $0 $INSTDIR
  ${If} $0 <= 3
    Goto check_suffix
  ${EndIf}
  StrCpy $1 $INSTDIR 1 -1
  ${If} $1 != "\"
    Goto check_suffix
  ${EndIf}
  IntOp $0 $0 - 1
  StrCpy $INSTDIR $INSTDIR $0
  Goto strip_trailing

check_suffix:
  StrLen $0 $INSTDIR
  StrLen $1 "\${APP_FILENAME}"
  ${If} $0 >= $1
    IntOp $2 $0 - $1
    StrCpy $3 $INSTDIR $1 $2
    ${If} $3 == "\${APP_FILENAME}"
      Goto done
    ${EndIf}
  ${EndIf}

  ; Append the app folder when it is not already the final path segment.
  StrCpy $1 $INSTDIR 1 -1
  ${If} $1 == "\"
    StrCpy $INSTDIR "$INSTDIR${APP_FILENAME}"
  ${Else}
    StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
  ${EndIf}

  ; Mirror the normalized path back into the directory page edit box.
  FindWindow $0 "#32770" "" $HWNDPARENT
  ${If} $0 != 0
    GetDlgItem $0 $0 1019
    ${If} $0 != 0
      SendMessage $0 ${WM_SETTEXT} 0 "STR:$INSTDIR"
    ${EndIf}
  ${EndIf}

done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
