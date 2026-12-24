; 仅验证正式版宏展开和插件引用。调用前退出，不枚举本机注册表，不启动进程助手。
Function VerifyFolderPage
  !insertmacro ZCodeKeepExistingFolder
FunctionEnd

!macro CompileInPlaceUpgrade
  Quit
  !insertmacro ZCodeResolveInstallFolder HKCU $INSTDIR
  !insertmacro ZCodeResolveInstallFolder HKLM $INSTDIR
  Call VerifyFolderPage
  !insertmacro ZCodePrepareInstallTarget
!macroend
