; Tauri의 NSIS 설치기에 더하는 일(#12). https://v2.tauri.app/distribute/windows-installer/#extending-the-installer

; `.txt`를 여는 앱 목록("연결 프로그램")에 쓰는 이름. 바꾸면 앞 버전이 등록한 것이 남는다.
!define TXT_PROGID "MoonPage.txt"

; `.txt`의 기본값은 건드리지 않는다. 기본 앱을 빼앗지 않으려고 목록에만 넣는다(OPEN-05).
; https://learn.microsoft.com/windows/win32/shell/how-to-include-an-application-on-the-open-with-dialog-box
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\${TXT_PROGID}" "" "텍스트 문서"
  WriteRegStr SHCTX "Software\Classes\${TXT_PROGID}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${TXT_PROGID}\shell\open" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\${TXT_PROGID}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\.txt\OpenWithProgids" "${TXT_PROGID}" ""
  !insertmacro UPDATEFILEASSOC
!macroend

; "애플리케이션 데이터 삭제하기"를 고르면 무엇이 지워지는지 알리고 한 번 더 묻는다. 처음에는 꺼져 있다.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "서재 목록, 읽던 곳, 북마크, 설정을 모두 지웁니다. 되돌릴 수 없습니다.$\n원본 파일은 지우지 않습니다.$\n$\n지울까요?" /SD IDYES IDYES +2
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend

; `.txt` 키는 다른 앱도 쓰므로 비어도 남긴다. 등록한 값만 지운다.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\.txt\OpenWithProgids" "${TXT_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\${TXT_PROGID}"
  !insertmacro UPDATEFILEASSOC
!macroend
