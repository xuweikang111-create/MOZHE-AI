import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface AiSdkModelRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  backoffFactor?: number;
  maxDelayMs?: number;
  jitter?: boolean;
}

export type ResolvedAiSdkModelRetryOptions = Required<AiSdkModelRetryOptions>;

type EnvRecord = Record<string, string | undefined>;

// 魔改：默认重试策略更偏向中转站常见瞬态错误（429/5xx/网络 EOF），6 次重试、1s 起步、2 倍退避、上限 30s。
const DEFAULT_MAX_RETRIES = 6;
const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
const DEFAULT_RETRY_BACKOFF_FACTOR = 2;
const DEFAULT_RETRY_MAX_DELAY_MS = 30_000;

const ENV_MODEL_RETRY_MAX_RETRIES = "ZCODE_MODEL_RETRY_MAX_RETRIES";
const ENV_MODEL_RETRY_BASE_DELAY_MS = "ZCODE_MODEL_RETRY_BASE_DELAY_MS";
const ENV_MODEL_RETRY_BACKOFF_FACTOR = "ZCODE_MODEL_RETRY_BACKOFF_FACTOR";
const ENV_MODEL_RETRY_MAX_DELAY_MS = "ZCODE_MODEL_RETRY_MAX_DELAY_MS";

const DEFAULT_RETRY_OPTIONS: ResolvedAiSdkModelRetryOptions = {
  backoffFactor: DEFAULT_RETRY_BACKOFF_FACTOR,
  baseDelayMs: DEFAULT_RETRY_BASE_DELAY_MS,
  jitter: true,
  // maxAttempts includes the first request; env/config names expose retry count.
  maxAttempts: DEFAULT_MAX_RETRIES + 1,
  maxDelayMs: DEFAULT_RETRY_MAX_DELAY_MS,
};

/** 外部给定的等待（Retry-After、准入冷却）之上追加的正向抖动：最多等待的 20%，且不超过 5 秒。 */
const RETRY_WAIT_JITTER_RATIO = 0.2;
const RETRY_WAIT_MAX_JITTER_MS = 5_000;

/**
 * 一段外部给定的等待（provider 的 Retry-After、准入端口报告的冷却）最多往后加多少抖动。
 *
 * 同一时刻被限流的一批请求拿到的是同一个等待：不加抖动会在同一毫秒一起醒来、再一起撞上限流。
 * runner 与治理器共用这一档：治理器据此认出「按冷却等、再加了抖动」的重试，不让抖动反过来推远冷却。
 */
export function retryWaitJitterSpreadMs(waitMs: number): number {
  if (!Number.isFinite(waitMs) || waitMs <= 0) return 0;
  return Math.min(waitMs * RETRY_WAIT_JITTER_RATIO, RETRY_WAIT_MAX_JITTER_MS);
}

export function resolveAiSdkModelRetryOptions(
  options: AiSdkModelRetryOptions | undefined,
  env: EnvRecord,
): ResolvedAiSdkModelRetryOptions {
  const envOptions = readRetryOptionsFromEnv(env);
  const modOptions = readRetryOptionsFromModSettings(env);
  return {
    backoffFactor: normalizePositiveNumber(
      options?.backoffFactor,
      normalizePositiveNumber(
        envOptions.backoffFactor,
        normalizePositiveNumber(modOptions.backoffFactor, DEFAULT_RETRY_OPTIONS.backoffFactor),
      ),
    ),
    baseDelayMs: normalizeNonNegativeInteger(
      options?.baseDelayMs,
      normalizeNonNegativeInteger(
        envOptions.baseDelayMs,
        normalizeNonNegativeInteger(modOptions.baseDelayMs, DEFAULT_RETRY_OPTIONS.baseDelayMs),
      ),
    ),
    jitter: options?.jitter ?? modOptions.jitter ?? DEFAULT_RETRY_OPTIONS.jitter,
    maxAttempts: normalizePositiveInteger(
      options?.maxAttempts,
      normalizePositiveInteger(
        envOptions.maxAttempts,
        normalizePositiveInteger(modOptions.maxAttempts, DEFAULT_RETRY_OPTIONS.maxAttempts),
      ),
    ),
    maxDelayMs: normalizeNonNegativeInteger(
      options?.maxDelayMs,
      normalizeNonNegativeInteger(
        envOptions.maxDelayMs,
        normalizeNonNegativeInteger(modOptions.maxDelayMs, DEFAULT_RETRY_OPTIONS.maxDelayMs),
      ),
    ),
  };
}

/** 读取 ~/.zcode/v2/mod-settings.json 的 retry 段（可选扩展配置）。 */
function readRetryOptionsFromModSettings(env: EnvRecord): AiSdkModelRetryOptions {
  try {
    const home = env.ZCODE_HOME?.trim();
    const file = home
      ? join(home, "v2", "mod-settings.json")
      : join(homedir(), ".zcode", "v2", "mod-settings.json");
    if (!existsSync(file)) return {};
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
      retry?: Record<string, unknown>;
    };
    const retry = parsed?.retry;
    if (!retry || typeof retry !== "object") return {};
    const maxRetries = parseNonNegativeIntegerValue(retry.maxRetries);
    return {
      maxAttempts: maxRetries === undefined ? undefined : maxRetries + 1,
      baseDelayMs: parseNonNegativeIntegerValue(retry.baseDelayMs),
      backoffFactor: parsePositiveNumberValue(retry.backoffFactor),
      maxDelayMs: parseNonNegativeIntegerValue(retry.maxDelayMs),
      jitter: typeof retry.jitter === "boolean" ? retry.jitter : undefined,
    };
  } catch {
    return {};
  }
}

function readRetryOptionsFromEnv(env: EnvRecord): AiSdkModelRetryOptions {
  const maxRetries = parseNonNegativeInteger(env[ENV_MODEL_RETRY_MAX_RETRIES]);
  return {
    backoffFactor: parsePositiveNumber(env[ENV_MODEL_RETRY_BACKOFF_FACTOR]),
    baseDelayMs: parseNonNegativeInteger(env[ENV_MODEL_RETRY_BASE_DELAY_MS]),
    maxAttempts: maxRetries === undefined ? undefined : maxRetries + 1,
    maxDelayMs: parseNonNegativeInteger(env[ENV_MODEL_RETRY_MAX_DELAY_MS]),
  };
}

function parseNonNegativeIntegerValue(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function parsePositiveNumberValue(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

function parseNonNegativeInteger(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.floor(parsed);
}

function parsePositiveNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}

function normalizePositiveNumber(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return value;
}

function normalizeNonNegativeInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}
