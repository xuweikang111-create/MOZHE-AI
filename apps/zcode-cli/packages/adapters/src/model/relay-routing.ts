import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Wire = "anthropic-messages" | "openai-chat-completions";
interface NetworkSettings {
  streamTimeoutSeconds?: number;
  retry?: Record<string, unknown>;
  relayGroups?: Record<string, { protocol?: string; protocols?: Record<string, string> }>;
}
let cache: { file: string; at: number; value: NetworkSettings } | undefined;
export function readNetworkSettings(home = process.env.ZCODE_HOME): NetworkSettings {
  const file = join(home?.trim() || join(homedir(), ".zcode"), "v2", "mod-settings.json");
  const now = Date.now();
  if (cache?.file === file && now - cache.at < 3000) return cache.value;
  let value: NetworkSettings = {};
  try { value = JSON.parse(readFileSync(file, "utf8")) ?? {}; } catch { /* 可选设置 */ }
  cache = { file, at: now, value };
  return value;
}
export function relayWire(baseUrl: string, providerId: string, modelId: string, home?: string): Wire | undefined {
  if (!/^https:\/\/api\.mozhe\.world\/v1\/?$/i.test(baseUrl)) return;
  const group = readNetworkSettings(home).relayGroups?.[`provider:${providerId}`];
  const protocol = group?.protocol;
  if (protocol === "anthropic-messages" || protocol === "openai-chat-completions") return protocol;
  if (protocol !== "auto") return; // 未迁移的分组沿用原协议
  const advertised = group?.protocols?.[modelId];
  if (advertised === "anthropic-messages" || advertised === "openai-chat-completions") return advertised;
  return /(^|\/)claude[-.]/i.test(modelId) ? "anthropic-messages" : "openai-chat-completions";
}
export function streamTimeout(home?: string) {
  const seconds = readNetworkSettings(home).streamTimeoutSeconds;
  return typeof seconds === "number" && seconds >= 15 && seconds <= 300 ? seconds * 1000 : undefined;
}
