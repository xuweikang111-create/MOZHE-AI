/**
 * 魔改扩展配置（~/.zcode/v2/mod-settings.json）。
 *
 * 不进入官方 AppSettings schema，避免与上游设置迁移/校验冲突；由桌面主进程在最早阶段读取，
 * 并通过环境变量把结论传给 Agent 与渲染层（preload）。
 */
import { existsSync, readFileSync } from "node:fs";
import { cpus, homedir, totalmem } from "node:os";
import { recommendedPerformanceMode } from "@zcode/shared";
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

export function resolvePerformanceMode(settings: ModSettings, env = process.env) {
  const flag = env.ZCODE_MOD_LOW_SPEC?.trim();
  if (flag === "0" || flag === "false") return "smooth";
  if (flag === "1" || flag === "true") return env.ZCODE_MOD_MINIMAL === "1" ? "minimal" : "low";
  const mode = settings.performanceMode;
  if (mode === "minimal" || mode === "low" || mode === "smooth") return mode;
  if (!mode && typeof settings.lowSpecMode === "boolean") return settings.lowSpecMode ? "low" : "smooth";
  try {
    return recommendedPerformanceMode(totalmem(), cpus().length);
  } catch {
    return "low";
  }
}

export function resolveLowSpecMode(env: NodeJS.ProcessEnv = process.env, homePath = homedir()): boolean {
  return resolvePerformanceMode(readModSettings(homePath), env) !== "smooth";
}
