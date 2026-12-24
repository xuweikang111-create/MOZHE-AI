# ZCode 魔改变更说明（配合 New API 中转站）

基线：`zai-org/ZCode` main（快照提交 `da88933d`，源码解压自 codeload `main`）。
所有修改均在仓库源码内完成，并重新构建；不修改本机已安装客户端。

## 开关（环境变量 / 配置）

| 开关 | 默认 | 说明 |
|---|---|---|
| `ZCODE_MOD_TELEMETRY=1` | 关闭 | 恢复官方 ARMS / 遥测事件 / CLI OTel 上报 |
| `ZCODE_MOD_AUTO_UPDATE=1` | 关闭 | 恢复自动更新 |
| `ZCODE_MOD_REMOTE_CONFIG=1` | 关闭 | 恢复内置 Provider 配置远端下发 |
| `ZCODE_MOD_LOW_SPEC=1/0` | 自动 | 强制开/关低配置模式（未设置时按物理内存 ≤ 8GB 自动判断） |

扩展配置文件：`~/.zcode/v2/mod-settings.json`

```json
{
  "lowSpecMode": "auto",
  "retry": { "maxRetries": 6, "baseDelayMs": 1000, "backoffFactor": 2, "maxDelayMs": 30000, "jitter": true }
}
```

> 官方账号登录、官方远程（Remote）功能保持原样，未做关闭；仅关闭遥测、自动更新、远程配置下发。

## 1. 中转站 Provider（模型 / 上下文 / 协议）

- `config/provider/zcode-builtin.json`、`config/provider/zcode-builtin.test.json`
  - 新增模板 `mozhe-relay-messages`（`anthropic-messages`）与 `mozhe-relay-chat`（`openai-chat-completions`），
    `baseUrl: https://api.mozhe.world/v1`，`access.type: api-key`，`logo: openrouter`。
  - 新增 107 条 `providerSiteRules`（`baseUrlMatch: https://api\.mozhe\.world/v1/?`），为每个中转站模型配置
    `contextWindow`、`inputFormat`（文本/图片/PDF）、`reasoningLevel`、`maxOutputTokens`、工具调用等能力。
  - `revision` 53 → 54。
- 模型清单来源：`https://api.mozhe.world/api/pricing`（New API 公开定价接口，125 个模型，过滤掉图片/视频/embedding/rerank 后 107 个对话模型）。
- 端点/协议：沿用官方 `api.type` 枚举与 `headers` 能力，baseUrl 指向中转站；协议层无需额外 hack。

## 2. 登录中转站（New API 账号）

新增 `packages/services/src/model-provider/newapiRelayLogin.ts`：

- `POST {base}/api/user/login`（用户名/密码，取 `set-cookie` 会话）
- `GET {base}/api/user/self`（`Cookie` + `New-Api-User` 头）→ 额度/分组/用量
- `GET {base}/api/token/?p=0&size=100` 找可用 Token；没有则 `POST {base}/api/token/` 创建无限额度 Token；
  必要时 `GET {base}/api/token/{id}/key` 取 `sk-...`
- 凭据经 `ICredentialService` 加密存于 key `relay:account:<providerId>`；登录成功后把 `sk-` Token 写入该 Provider
  personal overlay 的 `access.apiKey`，后续请求走现有 api-key 路径（不侵入官方账号体系）。
- **人机验证回退**：本中转站 `/api/status` 返回 `captcha_enabled=true`，密码登录会被拦截（返回「请完成人机验证」）。
  登录卡片同时提供「使用 API Key 登录」：粘贴站点控制台的 `sk-` 令牌，通过 `GET {base}/v1/models` 校验后保存并填入 API Key。
- 入口：
  - `packages/services/src/model-provider/providerFacadeServices.ts`：`IProviderSettingsService` 新增
    `relayLogin` / `relayLogout` / `relayAccountStatus`，`createProviderSettingsService` 增加 `relayLogin` 控制器参数。
  - `packages/services/src/model-provider/providerRuntime.ts`：`ProviderRuntimeOptions/Dependencies` 传递 `relayLogin`。
  - `packages/services/src/node.ts`：`relayLogin: createNewApiRelayLogin({ credentialService })`。
- UI：新增 `packages/ui/src/settings/model-provider-section/RelayLoginCard.tsx`（站点地址/用户名/密码、登录、退出、
  剩余/已用额度与分组展示），在 `InlineEditableProviderCard.tsx` 中对 `templateId` 以 `mozhe-relay` 开头的 Provider 渲染。

## 3. 去掉官方联网/后门行为（保留官方登录与官方远程）

- 遥测：
  - `packages/desktop/src/main/appARMSBootstrap.ts`：ARMS `enable` 默认 false。
  - `packages/desktop/src/shared/armsBrowserInit.ts`：渲染层 ARMS 初始化默认跳过。
  - `packages/services/src/telemetry/telemetryCore.ts`：事件上报 `sendReport` 默认 no-op。
  - `apps/zcode-cli/packages/telemetry/src/bootstrap.ts`：`prepareModelTelemetryEnv` / `createModelTelemetry` 默认关闭 OTel 上报。
- 自动更新：`packages/desktop/src/main/autoUpdater.ts` `initAutoUpdater` 默认强制 `enabled: false`。
- 远程配置下发：`packages/provider-node/src/zcode-builtin-remote-synchronizer.ts` `refresh()` 默认返回 `skipped`，只用包内配置。
- 保留：`packages/services/src/oauth/**`、`packages/desktop/src/main/desktopOAuthDeepLink.ts`、`desktopRemoteSessions.ts`、
  `webRemoteControl*` 等官方登录与远程功能未改。

## 4. 重试增强

`apps/zcode-cli/packages/adapters/src/model/retry-policy.ts`：

- 默认值调整为：`maxRetries=6`（`maxAttempts=7`）、`baseDelayMs=1000`、`backoffFactor=2`、`jitter=true`、`maxDelayMs=30000`。
- 新增读取 `~/.zcode/v2/mod-settings.json` 的 `retry` 段（优先级：调用参数 > 环境变量 `ZCODE_MODEL_RETRY_*` > mod-settings > 默认）。
- 瞬态错误分类、`Retry-After`、退避与预算逻辑沿用官方既有实现（`failure-*`、`retry-budget.ts`、`runner.ts`）。

## 5. 低配置模式
- 新增 `packages/desktop/src/main/modSettings.ts`：读取 `~/.zcode/v2/mod-settings.json`，`resolveLowSpecMode()` 按
  环境变量 > 配置 > 物理内存 ≤ 8GB 自动判断。
- `packages/desktop/src/main/desktopChromiumHardwareAccelerationBootstrap.ts`：低配置模式关闭 Chromium 硬件加速。
- `packages/desktop/src/main/index.ts`：低配置模式设置 `ZCODE_MOD_LOW_SPEC=1`，传递给 Agent / preload 子进程。
- `packages/desktop/src/preload/index.ts`：给 `<html>` 加 `data-zcode-low-spec="1"`。
- `packages/ui/src/styles.css`：低配置模式关闭动画/过渡/平滑滚动。

## 6. 模型按需获取 / 底部状态条 / 压缩 / 卡顿优化

- **模型不再一次性预置**：`mozhe-relay-*` 模板的 `builtinModelIds` 清空为 `[]`。
  登录后点击「获取模型」按钮，`IProviderSettingsService.relaySyncModels` 调用
  `GET {base}/v1/models`（Bearer 令牌）拉取模型，过滤图片/视频/embedding/rerank 后通过
  `addPersonalModel(..., useRecommendedConfig=true)` 逐个加入当前 Provider（已存在的跳过）。
  上下文窗口/能力仍由 `providerSiteRules` 按 `baseUrl` 自动匹配。
- **对话框下方状态条**：新增 `packages/ui/src/chat-input-toolbar/ModUsageBar.tsx`，渲染在
  `V4ComposerToolbar`（发送键左侧）中，显示：
  - 模型速度：最近一轮 `tokensPerSecond`（来自 `readSessionDebug`）
  - 本月用量 / 今日用量：`getAppUsageSnapshot({range:"all"})` 的 heatmap 按本地日期聚合
  - 对话用量：当前会话所有 round 的 `usage.totalTokens` 之和
  - 单位统一为「亿」（`formatYiTokens`），并带「压缩」按钮（发送 `/compact`）
- **自动压缩 / 手动压缩**：沿用官方 `core/src/compact/policy.ts` 的 `shouldAutoCompact`
  （上下文接近上限 `effectiveContextWindow - 13K` 时自动触发，最多连续失败 3 次熔断）与
  `compact.ts` 的 `autoCompactIfNeeded`；手动压缩通过上下文面板或状态条的「压缩」按钮发送 `/compact`。
  中转站模型通过 `providerSiteRules` 获得正确 `contextWindow`，自动压缩阈值按该窗口计算。
- **卡顿优化**：低配置模式除关闭动画/硬件加速外，新增关闭 `backdrop-filter`、`box-shadow`、
  `text-shadow`；`ModUsageBar` 轮询降频（会话 2.5s→低配置 5s，用量 60s→低配置 120s）且页面隐藏时暂停轮询。

## 7. 复查修复（bug / 安全 / 体验）

- **不再自动创建无限额度令牌**：`newapiRelayLogin.resolveUsableToken` 找不到可用令牌时直接报错，提示用户到中转站控制台创建后使用「API Key 登录」。
- **API Key 校验加强**：校验 `sk-` 格式（拒绝带 `*` 的掩码串）并要求 `/v1/models` 返回包含 `data` 数组的 JSON；`listModels` 同样校验响应格式。
- **登录回滚**：`relayLogin` 保存 Provider overlay 失败时回滚已写入的凭据，避免“界面未登录、后台存令牌”。
- **模型同步改为单事务**：新增 `ProviderConfigService.addPersonalModels` / `ProviderSettingsFacade.addPersonalModels`，`relaySyncModels` 一次写入全部新增模型，避免 100+ 模型逐个写盘与重复发布导致卡顿。
- **对话用量改为完整统计**：`ModUsageBar` 的「对话」改用 `zcodeAgentService.getTaskTokenUsage`（`v4/conversation/usage` 全量 `totalTokens`），不再受 `SessionDebugSnapshot` 最近 200 轮限制；调试快照只用于速度与失败兜底。
- **状态条位置调整**：从发送按钮右侧的窄控件组移出，改为 `ChatPromptEditor` 的 `footerContent`，渲染在输入框工具栏下方整行，避免被 `overflow-hidden` 挤压/截断。
- **压缩中断可重试**：`ConversationTimelineMarkerDivider` 在压缩 `failed`/`cancelled` 时显示「重试」按钮，点击发送 `/compact`（由 `SessionPane` 通过 `onRetryCompact` 注入，分享只读页不显示）。
- **自动压缩阈值可调**：`resolveAutoCompactPolicyConfig` 读取 `~/.zcode/v2/mod-settings.json` 的 `compact.bufferTokens` / `compact.maxConsecutiveFailures`（runtime 显式配置优先）。

## 8. 余额显示 / 第三方模型 / 稳定性 / 低配精简

- **余额显示**：
  - `newapiRelayLogin` 新增 `readSiteConfig`（`GET /api/status`，缓存 10 分钟）读取 `quota_per_unit`、`custom_currency_exchange_rate`、`custom_currency_symbol`。
  - 账号模式：`/api/user/self` 的 `quota`/`used_quota` 按站点单位换算为货币金额（`balance`/`usedAmount`/`currencySymbol`）。
  - API Key 模式：`GET /v1/dashboard/billing/subscription`（`hard_limit_usd`）与 `/v1/dashboard/billing/usage`（`total_usage`）换算余额与已用金额。
  - `RelayLoginCard` 显示「剩余余额」「已用金额」与「刷新余额」按钮；`ModUsageBar` 在底部状态条显示「余额 ¥x.xx」（按当前 Provider 轮询，低配置模式 120s，页面隐藏暂停）。
- **添加第三方/自定义模型**：`RelayLoginCard` 新增模型 ID 输入框与「添加模型」按钮，调用 `addPersonalModel(..., useRecommendedConfig=true)` 直接加入当前中转站 Provider。
- **稳定性**：中转站所有 HTTP 请求统一加 15s 超时（`AbortSignal.timeout`）；余额/站点配置查询失败降级为缓存或默认值，不阻断登录与对话。
- **低配精简**：
  - 低配置模式跳过启动时崩溃转储归档扫描（`initializeCrashCapture(..., { skipArchive })`）。
  - 低配置模式把每会话调试记录上限从 200 轮/100 网络条降为 60 轮/30 条（`session-debug.ts`），减少 Agent 内存。
  - 结合既有：关闭硬件加速、动画/过渡/毛玻璃/阴影、遥测、自动更新、远程配置下发；用量轮询降频。

## 构建环境注意（本机）

- 仓库固定 Node 24.14.0，但本机 Node 24.14.0 的 `fs.cpSync` 会崩溃（exit 127），因此构建改用本机 Node v26.13.0（满足 `engines >=24`）。
- Git Bash 的 GNU `tar` 会把 `D:` 当远程主机，构建时把 Windows `C:\Windows\System32\tar.exe`（bsdtar）放到 PATH 前面。
- 本机无 cmake/VS，`prepare:windows-runtime-host` 使用本机已安装客户端的官方预编译 `zcode-runtime-host.exe`、
  `zcode-installer-process-helper.exe`、`zcode-update-signature.exe` 暂存到 `packages/desktop/bundled-tools/win32-x64/runtime-host` 并生成 `build.json`。
- `packages/desktop/package.json` 的 `prepare:preinstalled-entry-shim` 增加 `--ensure`（与 `prepare:windows-runtime-host` 一致），
  使已暂存并通过摘要校验的 `zcode-preinstalled-entry-shim.exe` 可复用，避免本机无 cmake 时每次强制重编。
