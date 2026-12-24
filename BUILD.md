# 构建与运行说明

## 工具链（本机实际使用）

| 工具 | 版本 | 说明 |
|---|---|---|
| Node.js | v26.13.0 | 仓库 `mise.toml` 固定 24.14.0，但本机 Node 24.14.0 的 `fs.cpSync` 会崩溃；Node 26 满足 `engines >=24` |
| pnpm | 10.33.2 | `npm i -g pnpm@10.33.2`（基于 Node 26） |
| tar | Windows bsdtar 3.5.2 | Git Bash 自带 GNU tar 会把 `D:` 当远程主机，需把 `C:\Windows\System32\tar.exe` 放到 PATH 前面 |

## 目录

- 源码仓库：`D:\中专\zcode-src`（git 基线 `da88933d`）
- 构建辅助脚本：`D:\中专\tools`（`patch-builtin-config.mjs`、`stage-runtime-host.mjs`）
- Windows bsdtar 包装：`D:\中专\tools\bin\tar.exe`

## 步骤

```bash
cd /d/中专/zcode-src

# 1) 安装依赖（已执行）
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export npm_config_registry="https://registry.npmmirror.com"
pnpm install --frozen-lockfile

# 2) 准备桌面运行资源（agent bundle / 插件 / runtime-host）
export PATH="/d/中专/tools/bin:$PATH"
pnpm prepare:desktop-runtime

# 3) 构建全部 workspace 包 + 桌面主进程/渲染层
pnpm run build:bootstrap

# 4) 打包 Windows 桌面端（输出到 packages/desktop/dist）
pnpm bundle:desktop --os win --arch x64
```

> 若运行时资源与 workspace 构建已就绪，可跳过准备与编译直接打包：
> `pnpm bundle:desktop --os win --arch x64 --skip-prepare --skip-build`

## 已验证产物

- 安装包：`D:\中专\zcode-src\packages\desktop\dist\ZCode-4.2.0-win-x64.exe`（约 194 MiB）
- 免安装目录：`D:\中专\zcode-src\packages\desktop\dist\win-unpacked\`
- 校验结果：
  - `resources/config/provider/zcode-builtin.json` 含 `mozhe-relay-messages` / `mozhe-relay-chat` 模板与 107 条站点规则
  - `resources/glm/zcode.cjs` 含 `mod-settings.json`、`ZCODE_MOD_TELEMETRY`、`ZCODE_MOD_REMOTE_CONFIG` 等改动
  - `resources/app.asar` 含 `relayLogin` / `relayAccountStatus` / `zcode-low-spec`
  - `resources/tools/runtime-host`、`resources/preinstalled-entry-shim`、`resources/windows-update-signature` 原生产物齐全

> 本机无 cmake / Visual Studio：`prepare:windows-runtime-host` 所需的三个 Windows 原生二进制
> （`zcode-runtime-host.exe`、`zcode-installer-process-helper.exe`、`zcode-update-signature.exe`）已从本机已安装的
> ZCode 4.2.0 官方客户端复制到 `packages/desktop/bundled-tools/win32-x64/runtime-host`，并按当前源码摘要生成了
> `build.json`，`--ensure` 会判定就绪而跳过编译。

## 运行

- 开发态（无需打包）：`pnpm dev:desktop`
- 打包产物：`packages/desktop/dist/` 下的 Windows 安装包/未打包目录（以 `bundle:desktop` 实际输出为准）。

## 扩展配置

- `~/.zcode/v2/mod-settings.json`：`lowSpecMode`、`retry`，见 `MODIFICATIONS.md`。
- 环境变量开关：`ZCODE_MOD_TELEMETRY`、`ZCODE_MOD_AUTO_UPDATE`、`ZCODE_MOD_REMOTE_CONFIG`、`ZCODE_MOD_LOW_SPEC`。
