import { DEFAULT_ZCODE_MODEL_CONTEXT_BUDGET_STRATEGY as DEFAULT_BUDGET_STRATEGY } from "@zcode/shared";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { traceContextToLogContext } from "../deps.js";
import type { AutoCompactPolicyConfig, Model, TraceContext } from "../deps.js";
import type { AgentRuntimeInternal } from "../internal.js";

const DEFAULT_NORMAL_REQUEST_MAX_OUTPUT_TOKENS = 32_000;

let groupSettings: Record<string, { summaryModel?: string }> = {};
let attempts = 3;
export function compactOptions(providerId?: string) {
  readModCompactConfig();
  const summaryModel = groupSettings[`provider:${providerId}`]?.summaryModel;
  return { attempts, summaryModel: typeof summaryModel === "string" ? summaryModel.trim() : "" };
}
let modCompactCache: { at: number; config: Partial<AutoCompactPolicyConfig> } | null = null;

/** 魔改：读取 ~/.zcode/v2/mod-settings.json 的 compact 段，允许用户提前触发自动压缩（如 bufferTokens）。 */
function readModCompactConfig(): Partial<AutoCompactPolicyConfig> {
  const now = Date.now();
  if (modCompactCache && now - modCompactCache.at < 10_000) return modCompactCache.config;
  let config: Partial<AutoCompactPolicyConfig> = { earlyPercent: 85 };
  groupSettings = {};
  attempts = 3;
  try {
    const home = process.env.ZCODE_HOME?.trim();
    const file = home
      ? join(home, "v2", "mod-settings.json")
      : join(homedir(), ".zcode", "v2", "mod-settings.json");
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
        relayGroups?: typeof groupSettings;
        compact?: { bufferTokens?: unknown; maxConsecutiveFailures?: unknown; enabled?: boolean; percent?: number; attempts?: number };
      };
      groupSettings = parsed?.relayGroups ?? {};
      const compact = parsed?.compact;
      if (typeof compact?.enabled === "boolean") config.enabled = compact.enabled;
      if (compact?.percent && compact.percent >= 70 && compact.percent <= 90 && Number.isInteger(compact.percent)) config.earlyPercent = compact.percent;
      if (compact?.attempts && compact.attempts >= 1 && compact.attempts <= 5 && Number.isInteger(compact.attempts)) attempts = compact.attempts;
      if (compact && typeof compact === "object") {
        if (
          typeof compact.bufferTokens === "number" &&
          Number.isFinite(compact.bufferTokens) &&
          compact.bufferTokens >= 0
        ) {
          config.bufferTokens = Math.floor(compact.bufferTokens);
        }
        if (
          typeof compact.maxConsecutiveFailures === "number" &&
          Number.isFinite(compact.maxConsecutiveFailures) &&
          compact.maxConsecutiveFailures >= 1
        ) {
          config.maxConsecutiveFailures = Math.floor(compact.maxConsecutiveFailures);
        }
      }
    }
  } catch {
    config = { earlyPercent: 85 };
  }
  modCompactCache = { at: now, config };
  return config;
}

export function resolveNormalRequestMaxOutputTokens(input: {
  modelMaxOutputTokens: number | undefined;
}): number {
  // 32K 是模型未声明输出预算时的默认值，不是对模型级配置的全局上限。
  // 已解析到模型值时必须原样使用，否则 64K 模型的请求预算会被错误裁剪为 32K。
  return (
    positiveFlooredTokens(input.modelMaxOutputTokens) ?? DEFAULT_NORMAL_REQUEST_MAX_OUTPUT_TOKENS
  );
}

/**
 * Auto Compact、Microcompact 与 Compact summary 共用的策略配置。
 * 修复原因：摘要上限改为 Auto Compact reserve 后，三处必须读同一份窗口与输出上限；
 * 否则 compact 配置覆盖窗口时，触发阈值和摘要上限会按两套数计算。
 */
export function resolveAutoCompactPolicyConfig(
  runtime: Pick<AgentRuntimeInternal, "config">,
  model: Model,
): AutoCompactPolicyConfig {
  return {
    contextWindow: model.properties.contextWindow,
    ...readModCompactConfig(),
    ...runtime.config.compact,
    maxOutputTokens: resolveNormalRequestMaxOutputTokens({
      modelMaxOutputTokens: model.optionSpecs.maxOutputTokens.max,
    }),
    modelContextBudgetStrategy: runtime.config.modelContextBudgetStrategy,
  };
}

export function resolveModelStepMaxOutputTokens(input: {
  baselineMaxOutputTokens: number;
  contextWindow: number | undefined;
  estimatedCurrentUsage: number;
  modelContextBudgetStrategy: "legacy" | "preflight-v1" | undefined;
}): number {
  // legacy 仅为入参兼容；所有请求（含工具续轮）都按剩余窗口计算 preflight cap。
  if (
    input.contextWindow === undefined ||
    !Number.isFinite(input.contextWindow) ||
    input.contextWindow <= 0 ||
    !Number.isFinite(input.estimatedCurrentUsage) ||
    input.estimatedCurrentUsage < 0
  ) {
    return input.baselineMaxOutputTokens;
  }

  const estimatedAvailable = Math.floor(input.contextWindow - input.estimatedCurrentUsage - 1_000);
  if (estimatedAvailable <= 0) {
    // 本地估算不是 provider 权威拒绝；无正数可发送时保留 baseline 走既有错误恢复。
    return input.baselineMaxOutputTokens;
  }
  const candidate = Math.min(input.baselineMaxOutputTokens, estimatedAvailable);
  return candidate;
}

export function modelRequestTokenLimitLogContext(input: {
  contextWindow: number | undefined;
  maxOutputTokens: number | undefined;
  modelContextBudgetStrategy: "legacy" | "preflight-v1" | undefined;
  traceContext: TraceContext;
}) {
  return {
    ...traceContextToLogContext(input.traceContext),
    contextWindow: input.contextWindow,
    event: "model.request.token_limits",
    inputBudgetTokens: inputBudgetTokens(input.contextWindow, input.maxOutputTokens),
    maxOutputTokens: input.maxOutputTokens,
    modelContextBudgetStrategy: DEFAULT_BUDGET_STRATEGY,
    module: "core.runtime",
  };
}

function inputBudgetTokens(
  contextWindow: number | undefined,
  maxOutputTokens: number | undefined,
): number | undefined {
  if (
    contextWindow === undefined ||
    maxOutputTokens === undefined ||
    !Number.isFinite(contextWindow) ||
    !Number.isFinite(maxOutputTokens)
  ) {
    return undefined;
  }

  return Math.max(0, Math.floor(contextWindow) - Math.floor(maxOutputTokens));
}

function positiveFlooredTokens(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}
