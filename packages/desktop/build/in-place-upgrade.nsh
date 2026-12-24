; 仅正式版加载。识别目录不运行旧程序，不修改旧注册项。
Var ZCodeCandidate
Var ZCodeVerified
Var ZCodeFound
Var ZCodeAmbiguous

Function ZCodeVerifyTarget
  Push $0
  StrCpy $ZCodeVerified 0
  StrCmp $ZCodeCandidate "" done
  StrCpy $0 $ZCodeCandidate 1 -1
  ${If} $0 == "\"
    StrCpy $ZCodeCandidate $ZCodeCandidate -1
  ${EndIf}
  StrCpy $0 $ZCodeCandidate 2 1
  StrCmp $0 ":\" 0 done
  GetFullPathName $0 "$ZCodeCandidate"
  StrCmp $0 $ZCodeCandidate 0 done
  StrLen $0 $ZCodeCandidate
  IntCmp $0 3 done done
  System::Call 'kernel32::GetFileAttributesW(w "$ZCodeCandidate") i.r0'
  IntOp $0 $0 & 0x400
  StrCmp $0 0 0 done
  IfFileExists "$ZCodeCandidate\ZCode Preview.exe" done
  IfFileExists "$ZCodeCandidate\Uninstall ZCode Preview.exe" done
  IfFileExists "$ZCodeCandidate\ZCode.exe" 0 done
  IfFileExists "$ZCodeCandidate\resources\app.asar" 0 done
  IfFileExists "$ZCodeCandidate\resources\glm\zcode.cjs" 0 done
  IfFileExists "$ZCodeCandidate\Uninstall ZCode.exe" verified
  IfFileExists "$ZCodeCandidate\${ZCODE_INSTALL_MANIFEST_NAME}" 0 done
  verified:
    StrCpy $ZCodeVerified 1
  done:
  Pop $0
FunctionEnd

!macro ZCodeResolveInstallFolder ROOT DEST
  Push $0
  Push $1
  Push $2
  StrCpy $ZCodeCandidate ${DEST}
  Call ZCodeVerifyTarget
  ${If} $ZCodeVerified == 1
    StrCpy ${DEST} $ZCodeCandidate
  ${Else}
    StrCpy ${DEST} ""
    StrCpy $ZCodeFound ""
    StrCpy $ZCodeAmbiguous 0
    StrCpy $0 0
    ${Do}
      EnumRegKey $1 ${ROOT} "Software\Microsoft\Windows\CurrentVersion\Uninstall" $0
      ${If} $1 == ""
        ${ExitDo}
      ${EndIf}
      IntOp $0 $0 + 1
      ReadRegStr $2 ${ROOT} "Software\Microsoft\Windows\CurrentVersion\Uninstall\$1" DisplayName
      ; 只认产品名或带数字版本的条目，不以 ZCode 前缀猜测 Preview、插件等安装位置。
      ${If} $2 != "ZCode"
      ${AndIf} $2 != "MOZHE AI"
        StrCpy $ZCodeCandidate $2 6
        ${If} $ZCodeCandidate != "ZCode "
          ${Continue}
        ${EndIf}
        StrCpy $2 $2 "" 6
        StrLen $ZCodeCandidate $2
        System::Call 'shlwapi::StrSpnW(w r2, w "0123456789.") i.r2'
        ${If} $2 == 0
        ${OrIf} $2 != $ZCodeCandidate
          ${Continue}
        ${EndIf}
      ${EndIf}
      ReadRegStr $ZCodeCandidate ${ROOT} "Software\Microsoft\Windows\CurrentVersion\Uninstall\$1" InstallLocation
      Call ZCodeVerifyTarget
      ${If} $ZCodeVerified == 1
        ${If} $ZCodeFound != ""
        ${AndIf} $ZCodeFound != $ZCodeCandidate
          StrCpy $ZCodeAmbiguous 1
          ${ExitDo}
        ${EndIf}
        StrCpy $ZCodeFound $ZCodeCandidate
      ${EndIf}
    ${Loop}
    ${If} $ZCodeAmbiguous == 0
      StrCpy ${DEST} $ZCodeFound
    ${EndIf}
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
  ClearErrors
!macroend

!macro ZCodeKeepExistingFolder
  StrCpy $ZCodeCandidate $INSTDIR
  Call ZCodeVerifyTarget
  ${If} $ZCodeVerified == 1
    Return
  ${EndIf}
!macroend

; 替代上游按进程名关闭应用的逻辑。最终目录确定后在安装段统一检查，包括提权和静默安装。
!macro customCheckAppRunning
  DetailPrint "ZCode: checking target files before extraction"
!macroend

Var ZCodeBlockedFile
Var ZCodeFileError
Var ZCodeWaitCount

!macro ZCodeCheckReplaceable FILE
  ; OPEN_EXISTING 不创建或截断文件；?e 在插件返回前保存 Win32 错误码。
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${FILE}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0 ?e'
  Pop $ZCodeFileError
  ${If} $0 == -1
    StrCpy $ZCodeBlockedFile "${FILE}"
    Goto zcodeFileBlocked
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r0)'
!macroend

!macro ZCodePrepareInstallTarget
  Push $0
  StrCpy $ZCodeWaitCount 0
  ; 用户退出客户端后目录内容可能变化，每次重试均从目录保护开始。
  zcodeCheckInstallTarget:
  Push "$INSTDIR"
  Call ZCodeFindNestedDataDir
  ${If} $R2 != ""
    !insertmacro ZCodeCleanupErrorMessage "目录包含 .zcode 数据、链接或无法检查的路径，已停止安装：$R2" "Setup stopped: ZCode data, a link or an inaccessible path was found: $R2"
    SetErrorLevel 1
    Quit
  ${EndIf}
  StrCpy $ZCodeCandidate $INSTDIR
  Call ZCodeVerifyTarget
  ${If} $ZCodeVerified == 1
    !insertmacro ZCodeCheckReplaceable "ZCode.exe"
    !insertmacro ZCodeCheckReplaceable "resources\app.asar"
    !insertmacro ZCodeCheckReplaceable "resources\glm\zcode.cjs"
    ${If} ${FileExists} "$INSTDIR\resources\tools\runtime-host\zcode-runtime-host.exe"
      !insertmacro ZCodeCheckReplaceable "resources\tools\runtime-host\zcode-runtime-host.exe"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\Uninstall ZCode.exe"
      !insertmacro ZCodeCheckReplaceable "Uninstall ZCode.exe"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\${ZCODE_INSTALL_MANIFEST_NAME}"
      !insertmacro ZCodeCheckReplaceable "${ZCODE_INSTALL_MANIFEST_NAME}"
    ${EndIf}
    !insertmacro ZCodeReportInstallerStage "in-place-upgrade"
  ${ElseIf} ${FileExists} "$INSTDIR\ZCode.exe"
  ${OrIf} ${FileExists} "$INSTDIR\ZCode Preview.exe"
  ${OrIf} ${FileExists} "$INSTDIR\Uninstall ZCode Preview.exe"
  ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
    !insertmacro ZCodeCleanupErrorMessage "不能确认该目录是 ZCode 正式版。请选择其他安装目录。" "Unrecognized application directory. Choose a different folder."
    SetErrorLevel 2
    Quit
  ${EndIf}
  Goto zcodeTargetReady

  zcodeFileBlocked:
    ; 正在运行的映像也可能返回 ERROR_ACCESS_DENIED，不能据此认定是权限问题。
    ${If} $ZCodeFileError == 32
    ${OrIf} $ZCodeFileError == 33
    ${OrIf} $ZCodeFileError == 1224
      StrCpy $0 "file-in-use"
    ${ElseIf} $ZCodeFileError == 5
      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\$ZCodeBlockedFile") i.r0'
      IntOp $0 $0 & 1
      ${If} $0 == 1
        StrCpy $0 "read-only-or-inaccessible"
      ${Else}
        StrCpy $0 "access-denied"
      ${EndIf}
    ${Else}
      StrCpy $0 "file-error"
    ${EndIf}
    ${If} $ZCodeWaitCount == 0
      !insertmacro ZCodeReportInstallerStage "preflight-blocked reason=$0 file=$ZCodeBlockedFile win32-error=$ZCodeFileError"
    ${EndIf}
    ${If} $0 == "file-in-use"
    ${OrIf} $0 == "access-denied"
      ${If} $ZCodeWaitCount < 4
        IntOp $ZCodeWaitCount $ZCodeWaitCount + 1
        Sleep 500
        Goto zcodeCheckInstallTarget
      ${EndIf}
    ${EndIf}

    ${If} $LANGUAGE == 2052
      ${If} $0 == "file-in-use"
        StrCpy $0 "文件正在使用。请保存工作，从系统托盘完全退出此目录的 ZCode，再点“重试”。"
      ${ElseIf} $0 == "access-denied"
        StrCpy $0 "Windows 拒绝写入。请保存工作并从系统托盘退出此目录的 ZCode；若已退出，请检查写入权限后点“重试”。"
      ${Else}
        StrCpy $0 "无法写入文件。请检查路径、只读属性和写入权限后点“重试”。"
      ${EndIf}
    ${Else}
      ${If} $0 == "file-in-use"
        StrCpy $0 "File in use. Save your work, quit ZCode in this folder from the system tray, then click Retry."
      ${ElseIf} $0 == "access-denied"
        StrCpy $0 "Access denied. Save your work and quit ZCode in this folder from the system tray. If already closed, check write permissions and click Retry."
      ${Else}
        StrCpy $0 "Cannot write the file. Check the path, read-only attribute and permissions, then click Retry."
      ${EndIf}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$0$\r$\n$\r$\n$INSTDIR\$ZCodeBlockedFile$\r$\nWin32: $ZCodeFileError" /SD IDCANCEL IDRETRY zcodeRetryTarget
    !insertmacro ZCodeReportInstallerStage "preflight-cancelled file=$ZCodeBlockedFile win32-error=$ZCodeFileError"
    SetErrorLevel 2
    Quit
  zcodeRetryTarget:
    StrCpy $ZCodeWaitCount 0
    Goto zcodeCheckInstallTarget
  zcodeTargetReady:
    Pop $0
    ClearErrors
!macroend
