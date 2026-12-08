; SPDX-License-Identifier: AGPL-3.0-or-later
; Copyright 2026 Bogdan Shapovalov and the Fury authors
; Copyright 2026 polkovniksyaz
;
; Check the chosen destination before replacing files. Never taskkill by image
; name: another installation and its profile relays may be running.

LangString NoxtrailDirectoryDenied 1033 "Cannot write to the selected folder:$\r$\n$INSTDIR$\r$\n$\r$\nCheck its permissions and run the installer as administrator if required. The selected path is unchanged. Application files have not been replaced."
LangString NoxtrailDirectoryDenied 1049 "Нет доступа для записи в выбранную папку:$\r$\n$INSTDIR$\r$\n$\r$\nПроверьте права доступа. При необходимости запустите установщик от имени администратора. Выбранный путь не изменён. Файлы приложения ещё не заменялись."
LangString NoxtrailFileBusy 1033 "A Noxtrail file is still in use or cannot be replaced:$\r$\n$0$\r$\n$\r$\nClose Noxtrail, its browser profiles and MCP clients, then retry. Application files have not been replaced."
LangString NoxtrailFileBusy 1049 "Файл Noxtrail всё ещё занят или недоступен для замены:$\r$\n$0$\r$\n$\r$\nЗакройте Noxtrail, его браузерные профили и MCP-клиенты, затем повторите установку. Файлы приложения ещё не заменялись."

!macro NoxtrailFunctions PREFIX
Function ${PREFIX}NoxtrailDirectoryWritable
  ClearErrors
  CreateDirectory "$INSTDIR"
  IfErrors directory_denied
  ; Creates a unique empty probe without truncating an existing user file.
  GetTempFileName $0 "$INSTDIR"
  IfErrors directory_denied
  ClearErrors
  Delete "$0"
  IfErrors directory_denied
  Return
  directory_denied:
    DetailPrint "Selected folder is not writable: $INSTDIR"
    MessageBox MB_OK|MB_ICONSTOP "$(NoxtrailDirectoryDenied)" /SD IDOK
    SetErrorLevel 10
    Abort
FunctionEnd

Function ${PREFIX}NoxtrailCloseDesktop
  !insertmacro RestartManager_StartSession $R0
  ${If} $R0 != ""
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR\noxtrail-desktop.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(p R0, *i .r1, *i .r2, p 0, *i .r3) i .r0'
      ${If} $0 = 234
        ; Ask only this installation to close; never use RmForceShutdown.
        System::Call 'RSTRTMGR::RmShutdown(p R0, i 0, p 0) i .r0'
      ${EndIf}
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
  ${EndIf}
FunctionEnd

; Stack input: existing binary path. OPEN_EXISTING + GENERIC_WRITE checks access
; without changing bytes. Wait for closing processes/scanners to release files.
Function ${PREFIX}NoxtrailFileReplaceable
  Pop $0
  IfFileExists "$0" 0 replaceable
  StrCpy $7 0
  check_file:
    System::Call 'kernel32::CreateFileW(w r0, i 0x40000000, i 7, p 0, i 3, i 0x80, p 0) p.r5 ?e'
    Pop $6
    ${If} $5 P<> -1
      System::Call 'kernel32::CloseHandle(p r5)'
      Goto replaceable
    ${EndIf}
    ${If} $6 = 2
      Goto replaceable
    ${EndIf}
    ${If} $6 = 5
      MessageBox MB_OK|MB_ICONSTOP "$(NoxtrailDirectoryDenied)" /SD IDOK
      SetErrorLevel 10
      Abort
    ${EndIf}
    IntOp $7 $7 + 1
    ${If} $7 < 40
      Sleep 250
      Goto check_file
    ${EndIf}
    DetailPrint "File is not ready for replacement: $0 (Windows error $6)"
    MessageBox MB_OK|MB_ICONSTOP "$(NoxtrailFileBusy)" /SD IDOK
    SetErrorLevel 11
    Abort
  replaceable:
FunctionEnd
!macroend

!insertmacro NoxtrailFunctions ""
!insertmacro NoxtrailFunctions "un."

!macro NoxtrailCheckFiles PREFIX
  Call ${PREFIX}NoxtrailCloseDesktop
  Push "$INSTDIR\noxtrail-desktop.exe"
  Call ${PREFIX}NoxtrailFileReplaceable
  Push "$INSTDIR\noxtrail-agent.exe"
  Call ${PREFIX}NoxtrailFileReplaceable
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; MultiUser initialization may reset /D before the directory page. Preserve
  ; an explicit destination for unattended installs, including paths with spaces.
  !ifdef INSTALLMODE
    !if "${INSTALLMODE}" == "both"
      ${If} $UpdateMode = 1
        ReadRegStr $R8 HKCU "${UNINSTKEY}" "InstallLocation"
        ReadRegStr $R9 HKLM "${UNINSTKEY}" "InstallLocation"
        ${If} $R8 != ""
        ${AndIf} $R9 == ""
          ; Migrate the original per-user installer, which had no CurrentUser flag.
          Call MultiUser.InstallMode.CurrentUser
        ${EndIf}
      ${EndIf}
    !endif
  !endif
  ClearErrors
  ; NSIS removes its /D option from $CMDLINE, so read the original OS command line.
  System::Call 'kernel32::GetCommandLineW() w.r8'
  ${GetOptions} $8 "/D=" $R9
  ${IfNot} ${Errors}
  ${AndIf} $R9 != ""
    StrCpy $INSTDIR $R9
    SetOutPath "$INSTDIR"
  ${EndIf}
  Call NoxtrailDirectoryWritable
  !insertmacro NoxtrailCheckFiles ""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  nsExec::Exec '"$INSTDIR\noxtrail-desktop.exe" --register-browser'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro NoxtrailCheckFiles "un."
  ${If} $UpdateMode <> 1
    nsExec::Exec '"$INSTDIR\noxtrail-desktop.exe" --unregister-browser'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
