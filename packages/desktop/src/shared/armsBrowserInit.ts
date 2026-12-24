import type { ZCodeRuntimeEnv } from "@zcode/shared";

// 保持启动入口兼容，不加载浏览器采集 SDK，也不启动重试计时器。
export function initArmsBrowserRumOnce(_runtimeEnv: ZCodeRuntimeEnv): boolean {
  return true;
}

export function scheduleArmsBrowserRumInit(_runtimeEnv: ZCodeRuntimeEnv, _maxAttempts = 0): void {}
