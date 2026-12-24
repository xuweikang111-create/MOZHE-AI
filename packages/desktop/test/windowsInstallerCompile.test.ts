import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { patchUpgradeTemplate } from "../scripts/patch-nsis-install-section.mjs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const desktopDir = resolve(import.meta.dirname, "..");
const builderDir = dirname(require.resolve("app-builder-lib/package.json"));

it("compiles real UAC calls when the plugin directory follows the custom include", async (context) => {
  // NSIS 自带的 mac 编译器是 x86_64；Apple Silicon 缺少 Rosetta 时只跳过此环境不支持的编译测试。
  if (process.platform === "darwin" && process.arch === "arm64") {
    try {
      await execFileAsync("/usr/bin/arch", ["-x86_64", "/usr/bin/true"]);
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr ?? "";
      if (stderr.includes("Bad CPU type in executable")) {
        context.skip("NSIS x86_64 compiler requires Rosetta on Apple Silicon");
        return;
      }
      throw error;
    }
  }
  // 26.17.0 将 NSIS 下载与路径解析收口到 toolset resolver；旧 nsisUtil 私有导出已移除。
  // 测试必须复用正式构建入口，避免用另一套 compiler/include/plugin 路径掩盖兼容问题。
  const { getMakeNsisPath, getNsisPluginsPath } = require(
    resolve(builderDir, "out/toolsets/windows.js"),
  );
  const [makeNsis, pluginsDir] = await Promise.all([
    getMakeNsisPath(undefined),
    getNsisPluginsPath(undefined),
  ]);
  const nsisDir = makeNsis.env?.NSISDIR;
  if (!nsisDir) {
    throw new Error("electron-builder NSIS toolset 缺少 NSISDIR");
  }
  const compiler = makeNsis.path;
  const temp = await mkdtemp(join(tmpdir(), "zcode-nsis-compile-"));
  try {
    for (const uninstaller of [false, true]) {
      const output = join(temp, uninstaller ? "uninstaller.exe" : "installer.exe");
      // 只编译不执行：载荷复用当前文件，所有平台都能验证真实 NSIS 插件解析。
      const args = [
        "-V2",
        "-INPUTCHARSET",
        "UTF8",
        ...(uninstaller ? ["-WX", "-DBUILD_UNINSTALLER"] : ["-DCOMPILE_PRODUCTION_MACROS"]),
        `-DNSIS_INCLUDE_DIR=${join(nsisDir, "Include")}`,
        `-DELECTRON_BUILDER_NSIS_INCLUDE_DIR=${join(builderDir, "templates/nsis/include")}`,
        `-DNSIS_PLUGIN_DIR=${join(pluginsDir, "x86-unicode")}`,
        `-DZCODE_INSTALLER_NSH=${join(desktopDir, "build/installer.nsh")}`,
        `-DZCODE_INSTALLER_PROCESS_HELPER=${import.meta.filename}`,
        `-DFIXTURE_EXE=${import.meta.filename}`,
        `-DOUTPUT_FILE=${output}`,
        `-DDEFAULT_LOG_PATH=${join(temp, "default.log")}`,
        `-DELEVATED_LOG_PATH=${join(temp, "elevated.log")}`,
        join(desktopDir, "test/fixtures/installer-nsh-smoke.nsi"),
      ];
      const result = await execFileAsync(compiler, args, {
        env: { ...process.env, ...makeNsis.env },
      });
      expect(`${result.stdout}${result.stderr}`).not.toContain("warning 6000");
      expect((await stat(output)).size).toBeGreaterThan(0);
    }
    if (process.platform === "win32") {
      const target = join(temp, "旧版本 测试");
      const fixture = join(temp, "check.exe");
      const payload = join(temp, "payload");
      const archive = join(temp, "payload.7z");
      const files = ["ZCode.exe", "resources/app.asar", "resources/glm/zcode.cjs", ".zcode-install-manifest"];
      await writeFile(join(temp, "fixture.marker"), "test");
      for (const dir of [target, payload]) {
        await mkdir(join(dir, "resources/glm"), { recursive: true });
        for (const name of files) await writeFile(join(dir, name), dir === target ? "old" : "new");
      }
      await writeFile(join(target, "Uninstall ZCode.exe"), "not an executable");
      await writeFile(join(target, "preserved.txt"), "keep");
      const { getPath7za } = require(resolve(builderDir, "out/toolsets/7zip.js"));
      const zip = await getPath7za();
      if (!/^([A-Za-z]:\\)[^\r\n\x00"]+\\7za\.exe$/i.test(zip)) throw new Error("Unexpected 7za path");
      await execFileAsync(zip, ["a", "-t7z", archive, "."], { cwd: payload, shell: false });
      const template = "include/extractAppPackage.nsh";
      const extract = join(temp, "extract.nsh");
      const source = await readFile(join(builderDir, "templates/nsis", template), "utf8");
      await writeFile(extract, patchUpgradeTemplate(template, source));
      const args = [
        "-V2", "-INPUTCHARSET", "UTF8", "-DCOMPILE_PRODUCTION_MACROS",
        `-DNSIS_INCLUDE_DIR=${join(nsisDir, "Include")}`,
        `-DELECTRON_BUILDER_NSIS_INCLUDE_DIR=${join(builderDir, "templates/nsis/include")}`,
        `-DNSIS_PLUGIN_DIR=${join(pluginsDir, "x86-unicode")}`,
        `-DZCODE_INSTALLER_NSH=${join(desktopDir, "build/installer.nsh")}`,
        `-DOUTPUT_FILE=${fixture}`, `-DDEFAULT_LOG_PATH=${join(temp, "check.log")}`,
        `-DELEVATED_LOG_PATH=${join(temp, "inner.log")}`,
        `-DISOLATED_EXTRACT_TEMPLATE=${extract}`, `-DISOLATED_UPGRADE_PACKAGE=${archive}`,
        join(desktopDir, "test/fixtures/installer-nsh-smoke.nsi"),
      ];
      await execFileAsync(compiler, args, { shell: false, env: { ...process.env, ...makeNsis.env } });
      const run = () => execFileAsync(fixture, [], { cwd: temp, timeout: 15_000, shell: false });
      for (const [path, code] of [
        [join(target, "resources/glm/.zcode"), 1],
        [join(target, "Uninstall ZCode Preview.exe"), 2],
        [join(temp, "lock.marker"), 2],
      ] as const) {
        await writeFile(path, "stop");
        await expect(run()).rejects.toMatchObject({ code });
        for (const file of files) expect(await readFile(join(target, file), "utf8")).toBe("old");
        await rm(path);
      }
      const log = () => readFile(join(temp, "check.log"), "utf8");
      expect(await log()).toContain("preflight-blocked reason=file-in-use file=resources\\app.asar win32-error=32");
      expect(await log()).toContain("preflight-cancelled file=resources\\app.asar");
      const host = join(target, "resources/tools/runtime-host/zcode-runtime-host.exe");
      await mkdir(dirname(host), { recursive: true });
      await writeFile(host, "old");
      await chmod(host, 0o444);
      try {
        await expect(run()).rejects.toMatchObject({ code: 2 });
        expect(await log()).toContain("reason=read-only-or-inaccessible file=resources\\tools\\runtime-host\\zcode-runtime-host.exe win32-error=5");
        for (const file of files) expect(await readFile(join(target, file), "utf8")).toBe("old");
      } finally {
        await chmod(host, 0o666);
      }

      // 等待期间新出现的用户数据也必须阻断写入。
      const data = join(target, "resources/glm/.zcode");
      const lock = join(temp, "lock.marker");
      await writeFile(lock, "hold");
      const interrupted = run();
      const stopped = interrupted.then(() => 0, (error) => error.code);
      try {
        await expect.poll(log).toContain(`[pid=${interrupted.child.pid}] preflight-blocked`);
        await writeFile(data, "preserve");
        expect(await stopped).toBe(1);
        expect(await readFile(data, "utf8")).toBe("preserve");
        for (const file of files) expect(await readFile(join(target, file), "utf8")).toBe("old");
      } finally {
        await stopped;
        await rm(lock);
        await rm(data, { force: true });
      }

      // 实际运行旧 EXE，检查同一安装进程可在它自行退出后原地覆盖。
      const oldExe = join(target, "ZCode.exe");
      await copyFile(fixture, oldExe);
      const running = execFileAsync(oldExe, [], { cwd: temp, timeout: 15_000, shell: false });
      const upgrade = run();
      const finished = Promise.allSettled([running, upgrade]);
      try {
        await expect.poll(log, { timeout: 5_000 }).toMatch(/preflight-blocked reason=(file-in-use|access-denied) file=ZCode\.exe /);
        expect(await log()).not.toContain("in-place-upgrade");
        expect((await readFile(oldExe)).equals(await readFile(fixture))).toBe(true);
        for (const file of files.slice(1)) expect(await readFile(join(target, file), "utf8")).toBe("old");
      } finally {
        await writeFile(join(temp, "release.marker"), "exit");
        await finished;
      }
      await Promise.all([running, upgrade]);
      for (const file of files) expect(await readFile(join(target, file), "utf8")).toBe("new");
      expect(await readFile(join(target, "preserved.txt"), "utf8")).toBe("keep");
      expect(await log()).toContain(`[pid=${upgrade.child.pid}] in-place-upgrade`);
    }
    // 恢复夹具必须引用新宏，避免 NSIS 裁掉未引用函数后掩盖语法或变量错误。
    for (const failureMode of [undefined, "BACKUP_FAILURE", "RESTORE_FAILURE"]) {
      const recoveryOutput = join(temp, `recovery-${failureMode ?? "normal"}.exe`);
      await execFileAsync(
        compiler,
        [
          "-V2",
          "-INPUTCHARSET",
          "UTF8",
          `-DNSIS_INCLUDE_DIR=${join(nsisDir, "Include")}`,
          `-DELECTRON_BUILDER_NSIS_INCLUDE_DIR=${join(builderDir, "templates/nsis/include")}`,
          `-DNSIS_PLUGIN_DIR=${join(pluginsDir, "x86-unicode")}`,
          `-DZCODE_INSTALLER_NSH=${join(desktopDir, "build/installer.nsh")}`,
          `-DZCODE_INSTALLER_PROCESS_HELPER=${import.meta.filename}`,
          `-DFIXTURE_EXE=${import.meta.filename}`,
          `-DOUTPUT_FILE=${recoveryOutput}`,
          "-DRECOVERY_TEST",
          ...(failureMode ? [`-D${failureMode}`] : []),
          `-DOLD_CLEANUP_EXE=${join(temp, "uninstaller.exe")}`,
          join(desktopDir, "test/fixtures/installer-preserve-files.nsi"),
        ],
        { env: { ...process.env, ...makeNsis.env } },
      );
      expect((await stat(recoveryOutput)).size).toBeGreaterThan(0);
    }

    // CR-01 回归：普通 NSIS 没有 APP_DIR_*；不传测试专用 define 时，必须能从 afterPack
    // 生成的按架构 define 文件解析 helper，缺失时明确失败而不是静默打出无收口的安装包。
    // 模拟实际的相对布局，不能覆盖工作区可能已生成的正式 helper define。
    const stagedInclude = join(temp, "installer.nsh");
    await copyFile(join(desktopDir, "build", "installer.nsh"), stagedInclude);
    const generatedDir = join(temp, "generated");
    const generatedDefine = join(generatedDir, "zcode-process-helper-x64.nsh");
    const officialDefineArgs = [
      "-V2",
      "-INPUTCHARSET",
      "UTF8",
      `-DNSIS_INCLUDE_DIR=${join(nsisDir, "Include")}`,
      `-DELECTRON_BUILDER_NSIS_INCLUDE_DIR=${join(builderDir, "templates/nsis/include")}`,
      `-DNSIS_PLUGIN_DIR=${join(pluginsDir, "x86-unicode")}`,
      `-DZCODE_INSTALLER_NSH=${stagedInclude}`,
      `-DFIXTURE_EXE=${import.meta.filename}`,
      `-DOUTPUT_FILE=${join(temp, "official-define.exe")}`,
      "-DRECOVERY_TEST",
      `-DOLD_CLEANUP_EXE=${join(temp, "uninstaller.exe")}`,
      join(desktopDir, "test/fixtures/installer-preserve-files.nsi"),
    ];
    await mkdir(generatedDir, { recursive: true });
    await writeFile(
      generatedDefine,
      `!define ZCODE_INSTALLER_PROCESS_HELPER "${import.meta.filename.replaceAll("$", "$$")}"\n`,
      "utf8",
    );
    try {
      const official = await execFileAsync(compiler, officialDefineArgs, {
        env: { ...process.env, ...makeNsis.env },
      });
      expect(`${official.stdout}${official.stderr}`).not.toContain("warning 6000");
      expect((await stat(join(temp, "official-define.exe"))).size).toBeGreaterThan(0);
      // 生成文件缺失时必须命中明确 !error，而不是回退到 APP_64 压缩包宏。
      await rm(generatedDefine, { force: true });
      await expect(
        execFileAsync(compiler, officialDefineArgs, {
          env: { ...process.env, ...makeNsis.env },
        }),
      ).rejects.toThrow(/ZCODE_INSTALLER_PROCESS_HELPER or generated define/);
    } finally {
      await rm(generatedDir, { recursive: true, force: true });
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 120_000);
