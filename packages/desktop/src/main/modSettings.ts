/**
 * 魔改扩展配置（~/.zcode/v2/mod-settings.json）。
 *
 * 不进入官方 AppSettings schema，避免与上游设置迁移/校验冲突；由桌面主进程在最早阶段读取，
 * 并通过环境变量把结论传给 Agent 与渲染层（preload）。
 */
import { existsSync, readFileSync } from "node:fs";
import { cpus, homedir, totalmem } from "node:os";
import { join } from "node:path";

export interface ModRetrySettings {
  /** 首次失败后的最大重试次数（不含首次请求）。 */
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
  readonly backoffFactor?: number;
  readonly maxDelayMs?: number;
  readonly jitter?: boolean;
}

export interface ModSettings {
  readonly performanceMode?: "auto" | "smooth" | "low" | "minimal";
  readonly gpu?: "auto" | "on" | "off";
  readonly reduceMotion?: boolean;
  readonly pauseHidden?: boolean;
  /** true 强制开启；false 强制关闭；"auto" 或缺失时按物理内存 <= 8GB 自动判断。 */
  readonly lowSpecMode?: boolean | "auto";
  readonly retry?: ModRetrySettings;
}

export function resolveModSettingsFile(homePath: string = homedir()): string {
  const root = homePath === homedir() ? process.env.ZCODE_HOME?.trim() : undefined;
  return join(root || join(homePath, ".zcode"), "v2", "mod-settings.json");
}

export function readModSettings(homePath: string = homedir()): ModSettings {
  const file = resolveModSettingsFile(homePath);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as ModSettings;
  } catch {
    return {};
  }
}

/** 低配置模式判定：环境变量优先，其次 mod-settings.json，最后按物理内存自动判断。 */
export function resolveLowSpecMode(
  env: NodeJS.ProcessEnv = process.env,
  homePath: string = homedir(),
): boolean {
  const envFlag = env.ZCODE_MOD_LOW_SPEC?.trim();
  if (envFlag === "1" || envFlag === "true") return true;
  if (envFlag === "0" || envFlag === "false") return false;

  const setting = readModSettings(homePath).lowSpecMode;
  if (setting === true) return true;
  if (setting === false) return false;

  // auto：物理内存 <= 8GB 或 CPU 核心数 <= 4 时开启低配置模式。
  try {
    return totalmem() <= 8 * 1024 ** 3 || cpus().length <= 4;
  } catch {
    return false;
  }
}
