import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, totalmem, cpus } from "node:os";
import { recommendedPerformanceMode } from "@zcode/shared";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const preferences = z.object({
  mode: z.enum(["auto", "smooth", "low", "minimal"]).default("auto"),
  gpu: z.enum(["auto", "on", "off"]).default("auto"),
  reduceMotion: z.boolean().default(false),
  pauseHidden: z.boolean().default(true),
  enabled: z.boolean().default(true),
  percent: z.number().int().min(70).max(90).default(85),
  attempts: z.number().int().min(1).max(5).default(3),
  retries: z.number().int().min(0).max(10).default(6),
  timeout: z.number().int().min(15).max(300).default(90),
  protocol: z.enum(["auto", "anthropic-messages", "openai-chat-completions"]),
  summaryModel: z.string().max(512).default(""),
  protocols: z
    .record(z.string(), z.enum(["anthropic-messages", "openai-chat-completions"]))
    .default({}),
});
export type RelayPreferences = z.infer<typeof preferences>;

function settingsPath() {
  return join(
    process.env.ZCODE_HOME?.trim() || join(homedir(), ".zcode"),
    "v2",
    "mod-settings.json",
  );
}

// 仅暴露白名单中的参数，不把本地文件或其他供应商的配置传给渲染层。
export function relayPreferences(providerId: string | null, patch?: Partial<RelayPreferences>) {
  const file = settingsPath();
  const raw = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("扩展设置格式错误");
  const key = `provider:${providerId}`;
  const group = providerId === null ? undefined : raw.relayGroups?.[key];
  const scopedPatch = Object.fromEntries(
    Object.entries(patch ?? {}).filter(([field, value]) =>
      value !== undefined &&
      ["protocol", "summaryModel", "protocols"].includes(field) === (providerId !== null),
    ),
  );
  const result = preferences.parse({
    mode:
      raw.performanceMode ??
      (raw.lowSpecMode === true ? "low" : raw.lowSpecMode === false ? "smooth" : "auto"),
    gpu: raw.gpu,
    reduceMotion: raw.reduceMotion,
    pauseHidden: raw.pauseHidden,
    enabled: raw.compact?.enabled,
    percent: raw.compact?.percent,
    attempts: raw.compact?.attempts,
    retries: raw.retry?.maxRetries,
    timeout: raw.streamTimeoutSeconds,
    protocol: group?.protocol ?? "auto",
    summaryModel: group?.summaryModel,
    protocols: group?.protocols,
    ...scopedPatch,
  });
  if (!Object.keys(scopedPatch).length) return result;
  const {
    mode,
    gpu,
    reduceMotion,
    pauseHidden,
    enabled,
    percent,
    attempts,
    retries,
    timeout,
    protocol,
    summaryModel,
    protocols,
  } = result;
  const next = providerId !== null ? {
    ...raw,
    relayGroups: { ...raw.relayGroups, [key]: { ...group, protocol, summaryModel, protocols } },
  } : {
    ...raw,
    performanceMode: mode,
    gpu,
    reduceMotion,
    pauseHidden,
    lowSpecMode: mode === "auto" ? "auto" : mode !== "smooth",
    retry: { ...raw.retry, maxRetries: retries },
    streamTimeoutSeconds: timeout,
    compact: { ...raw.compact, enabled, percent, attempts },
  };
  if (JSON.stringify(next) === JSON.stringify(raw)) return result;
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(next, null, 2), { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
  return result;
}

export function globalRuntimeSettings(patch?: Partial<RelayPreferences>) {
  const memory = totalmem();
  const logicalCpus = cpus().length;
  return {
    settings: relayPreferences(null, patch),
    memoryGiB: Math.round(memory / 1024 ** 3 * 10) / 10,
    logicalCpus,
    recommended: recommendedPerformanceMode(memory, logicalCpus),
  };
}
