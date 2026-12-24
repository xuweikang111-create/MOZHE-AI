import { readFile, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";

const PATCH_MARKER = "; zcode-installer-details-v1";

function optionalMacro(name) {
  return [`!ifmacrodef ${name}`, `  !insertmacro ${name}`, "!endif"].join("\n");
}

function replaceRequired(source, needle, replacement, label) {
  const index = source.indexOf(needle);
  if (index === -1) {
    throw new Error(`electron-builder installSection.nsh 缺少预期锚点：${label}`);
  }
  return `${source.slice(0, index)}${replacement}${source.slice(index + needle.length)}`;
}

/**
 * 给 electron-builder 的安装段补上可见阶段，并开启 NSIS 内置逐文件详情。
 *
 * 这里不复制整份上游模板，避免 electron-builder 升级时静默带入旧模板；每次打包
 * 都必须命中下面的结构锚点，模板结构变化会立即失败并提醒维护者重新对齐。
 */
export function patchNsisInstallSectionSource(source) {
  const sourceEol = source.includes("\r\n") ? "\r\n" : "\n";
  let patched = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (patched.includes(PATCH_MARKER)) {
    if (patched.includes("!ifmacrodef ZCodePrepareInstallTarget")) return source;
    // 同时适配上一次构建留下的 v1 阶段补丁。正式版从不调用其他安装包的卸载器。
    const start = optionalMacro("customInstallCleanupStarted");
    const end = optionalMacro("customInstallCleanupCompleted");
    patched = replaceRequired(patched, start,
      `!ifmacrodef ZCodePrepareInstallTarget\n  !insertmacro ZCodePrepareInstallTarget\n!else\n${start}`, "cleanup start");
    patched = replaceRequired(patched, end, `${end}\n!endif`, "cleanup end");
    return sourceEol === "\r\n" ? patched.replaceAll("\n", "\r\n") : patched;
  }

  const detailsAnchor = "${IfNot} ${Silent}\n  SetDetailsPrint none\n${endif}";
  patched = replaceRequired(
    patched,
    detailsAnchor,
    [
      PATCH_MARKER,
      "# 详情区需要同时显示 electron-builder 的 File 条目和项目阶段。",
      "${IfNot} ${Silent}",
      "  SetDetailsPrint listonly",
      "${endif}",
      optionalMacro("customInstallSectionStarted"),
    ].join("\n"),
    "SetDetailsPrint none",
  );

  const cleanupStartAnchor =
    "!insertmacro uninstallOldVersion SHELL_CONTEXT\n!insertmacro handleUninstallResult SHELL_CONTEXT";
  patched = replaceRequired(
    patched,
    cleanupStartAnchor,
    `${optionalMacro("customInstallCleanupStarted")}\n${cleanupStartAnchor}`,
    "SHELL_CONTEXT cleanup",
  );

  const cleanupEndAnchor =
    '${if} $installMode == "all"\n  !insertmacro uninstallOldVersion HKEY_CURRENT_USER\n  !insertmacro handleUninstallResult HKEY_CURRENT_USER\n${endIf}';
  patched = replaceRequired(
    patched,
    cleanupEndAnchor,
    `${cleanupEndAnchor}\n${optionalMacro("customInstallCleanupCompleted")}`,
    "HKEY_CURRENT_USER cleanup",
  );

  const extractAnchor = "!insertmacro installApplicationFiles";
  patched = replaceRequired(
    patched,
    extractAnchor,
    `${optionalMacro("customInstallExtractStarted")}\n${extractAnchor}\n${optionalMacro("customInstallExtractCompleted")}`,
    "application extraction",
  );

  const shortcutsAnchor =
    "!insertmacro addStartMenuLink $keepShortcuts\n!insertmacro addDesktopLink $keepShortcuts";
  patched = replaceRequired(
    patched,
    shortcutsAnchor,
    `${optionalMacro("customInstallShortcutsStarted")}\n${shortcutsAnchor}\n${optionalMacro("customInstallShortcutsCompleted")}`,
    "shortcut installation",
  );

  return patchNsisInstallSectionSource(sourceEol === "\r\n" ? patched.replaceAll("\n", "\r\n") : patched);
}

export function patchUpgradeTemplate(name, source) {
  const marker = "; mozhe-in-place-v1";
  if (source.includes(marker)) return source;
  let text = source.replaceAll("\r\n", "\n");
  if (name === "include/extractAppPackage.nsh") {
    const start = text.indexOf("    # As an absolutely last resort");
    const end = text.indexOf("  RetryExtract7za:", start);
    if (start < 0 || end < 0) throw new Error("无法定位 7z 解压失败处理");
    text = text.slice(0, start) + "    Goto RetryExtract7za\n  AbortExtract7za:\n    SetErrorLevel 2\n    Quit\n\n" + text.slice(end);
    text = replaceRequired(text, "/SD IDRETRY IDCANCEL AbortExtract7za", "/SD IDCANCEL IDCANCEL AbortExtract7za", "silent copy failure");
    text = replaceRequired(text, "    CopyFiles /SILENT", "    ClearErrors\n    CopyFiles /SILENT", "copy files");
    text = replaceRequired(text, "  Pop $R0\n  SetOutPath $R0", `  IfErrors AbortExtract7za
  !ifmacrodef ZCodePrepareInstallTarget
    IfFileExists "$PLUGINSDIR\\7z-out\\ZCode.exe" 0 AbortExtract7za
    IfFileExists "$PLUGINSDIR\\7z-out\\resources\\app.asar" 0 AbortExtract7za
    IfFileExists "$PLUGINSDIR\\7z-out\\resources\\glm\\zcode.cjs" 0 AbortExtract7za
  !endif
  Pop $R0
  ClearErrors
  SetOutPath $R0
  IfErrors AbortExtract7za`, "extract destination");
  } else {
    for (const [root, dest] of [["HKCU", "$perUserInstallationFolder"], ["HKLM", "$perMachineInstallationFolder"]]) {
      const read = `ReadRegStr ${dest} ${root} "\${INSTALL_REGISTRY_KEY}" InstallLocation`;
      text = replaceRequired(text, read, `${read}\n    !ifmacrodef ZCodeResolveInstallFolder\n      !insertmacro ZCodeResolveInstallFolder ${root} ${dest}\n    !endif`, root);
    }
    if (name === "assistedInstaller.nsh") {
      text = replaceRequired(text, "Function instFilesPre", `Function instFilesPre\n${optionalMacro("ZCodeKeepExistingFolder")}`, "directory page");
    }
  }
  text = `${marker}\n${text}`;
  return source.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
}

export async function patchUpgradeTemplateFile(filePath, name) {
  const originalSource = await readFile(filePath, "utf8");
  const patched = patchUpgradeTemplate(name, originalSource);
  if (patched === originalSource) return;
  process.once("exit", () => restoreNsisInstallSectionFileSync({ filePath, originalSource }));
  await writeFile(filePath, patched, "utf8");
}

export async function patchNsisInstallSectionFile(filePath) {
  const source = await readFile(filePath, "utf8");
  const patched = patchNsisInstallSectionSource(source);
  if (patched === source) {
    return { changed: false, originalSource: null };
  }

  await writeFile(filePath, patched, "utf8");
  return { changed: true, originalSource: source };
}

export function restoreNsisInstallSectionFileSync({ filePath, originalSource }) {
  if (originalSource !== null) {
    writeFileSync(filePath, originalSource, "utf8");
  }
}

export { PATCH_MARKER };

const UTIL_PATCH_MARKER = "; zcode-uninstall-recovery-v1";

export function patchNsisInstallUtilSource(source) {
  const sourceEol = source.includes("\r\n") ? "\r\n" : "\n";
  let patched = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  // 第三方覆盖安装不调用旧卸载器；连同其专属函数一起排除，保持 NSIS /WX 严格检查。
  const guard = "!ifmacrondef ZCodePrepareInstallTarget";
  if (!patched.includes(`${guard}\nFunction GetInQuotes`)) {
    patched = replaceRequired(patched, "Function GetInQuotes", `${guard}\nFunction GetInQuotes`, "GetInQuotes");
    patched = replaceRequired(patched, "Var /GLOBAL isTryToKeepShortcuts", "!endif\nVar /GLOBAL isTryToKeepShortcuts", "keep shortcuts");
    patched = replaceRequired(patched, "Function handleUninstallResult", `${guard}\nFunction handleUninstallResult`, "handleUninstallResult");
    const end = "  Call uninstallOldVersion\n!macroend";
    patched = replaceRequired(patched, end, `${end}\n!endif`, "uninstallOldVersion");
  }
  if (patched.includes(UTIL_PATCH_MARKER)) return sourceEol === "\r\n" ? patched.replaceAll("\n", "\r\n") : patched;
  patched = replaceRequired(
    patched,
    "  # Retry counter\n  StrCpy $R5 0",
    `  ${UTIL_PATCH_MARKER}\n${optionalMacro("customOldUninstallPrepare")}\n  # Retry counter\n  StrCpy $R5 0`,
    "old uninstaller preparation",
  );
  const prompt =
    '      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY OneMoreAttempt';
  patched = replaceRequired(
    patched,
    prompt,
    [
      "!ifmacrodef customOldUninstallRetryFailed",
      "      !insertmacro customOldUninstallRetryFailed",
      "!else",
      prompt,
      "!endif",
    ].join("\n"),
    "old uninstaller exhausted retries",
  );
  return sourceEol === "\r\n" ? patched.replaceAll("\n", "\r\n") : patched;
}

export async function patchNsisInstallUtilFile(filePath) {
  const source = await readFile(filePath, "utf8");
  const patched = patchNsisInstallUtilSource(source);
  if (patched === source) return { changed: false, originalSource: null };
  await writeFile(filePath, patched, "utf8");
  return { changed: true, originalSource: source };
}
