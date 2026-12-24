import { useEffect, useMemo, useState } from "react";
import type { AppUsageSnapshot, SessionDebugSnapshot } from "@zcode/shared";
import type { RelayAccountStatus } from "@zcode/services";
import { useServices } from "@/hooks/useServices.js";
import { Button } from "@/components/ui/button.js";

const USAGE_REFRESH_MS = 60_000;
const USAGE_REFRESH_LOW_SPEC_MS = 120_000;
const DEBUG_REFRESH_MS = 2_500;
const DEBUG_REFRESH_LOW_SPEC_MS = 5_000;
const CONVERSATION_USAGE_REFRESH_MS = 5_000;
const CONVERSATION_USAGE_REFRESH_LOW_SPEC_MS = 10_000;
const RELAY_BALANCE_REFRESH_MS = 60_000;
const RELAY_BALANCE_REFRESH_LOW_SPEC_MS = 120_000;

function isLowSpecMode(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.zcodeLowSpec === "1"
  );
}

interface UsageCacheEntry {
  readonly at: number;
  readonly snapshot: AppUsageSnapshot;
}
let usageCache: UsageCacheEntry | null = null;

export function formatYiTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0 亿";
  const yi = tokens / 1e8;
  if (yi >= 100) return `${yi.toFixed(0)} 亿`;
  if (yi >= 1) return `${yi.toFixed(2)} 亿`;
  if (yi >= 0.01) return `${yi.toFixed(3)} 亿`;
  return `${yi.toFixed(4)} 亿`;
}

export function localDateKey(timeZone: string, date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function computeTodayAndMonthTokens(
  snapshot: AppUsageSnapshot | null,
  timeZone: string,
): { todayTokens: number; monthTokens: number } {
  if (!snapshot) return { todayTokens: 0, monthTokens: 0 };
  const today = localDateKey(timeZone);
  const month = today.slice(0, 7);
  let todayTokens = 0;
  let monthTokens = 0;
  for (const week of snapshot.heatmap.weeks) {
    for (const day of week.days) {
      if (!day) continue;
      if (day.date === today) todayTokens += day.totalTokens;
      if (day.date.startsWith(month)) monthTokens += day.totalTokens;
    }
  }
  return { todayTokens, monthTokens };
}

/** 从调试快照计算最近一轮输出速度（tok/s）；仅用于速度展示。 */
export function computeLatestTokensPerSecond(
  snapshot: SessionDebugSnapshot | null,
): number | null {
  if (!snapshot || snapshot.rounds.length === 0) return null;
  for (let index = snapshot.rounds.length - 1; index >= 0; index -= 1) {
    const value = snapshot.rounds[index]?.tokensPerSecond;
    if (value !== null && value !== undefined && Number.isFinite(value)) return value;
  }
  return null;
}

/** 调试快照只有最近 200 轮，仅在会话总用量接口失败时作为兜底。 */
export function sumDebugRoundTokens(snapshot: SessionDebugSnapshot | null): number {
  if (!snapshot) return 0;
  let total = 0;
  for (const round of snapshot.rounds) {
    const usage = round.usage ?? {};
    const value =
      usage.totalTokens ??
      (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.reasoningTokens ?? 0);
    if (Number.isFinite(value)) total += value;
  }
  return total;
}

/**
 * 魔改：对话框下方状态条，显示模型速度、本月用量、今日用量、对话用量（单位：亿 tokens），
 * 并提供手动压缩上下文按钮（自动压缩由 Agent 运行时在上下文接近上限时触发）。
 */
export function ModUsageBar({
  workspacePath,
  workspaceIdentity,
  sessionId,
  providerId,
  onSendCompressionCommand,
  compressionDisabled,
}: {
  workspacePath: string;
  workspaceIdentity?: string;
  sessionId: string | null;
  /** 魔改：当前会话的 Provider ID；用于查询中转站剩余余额。 */
  providerId?: string;
  onSendCompressionCommand?: (command: string) => void;
  compressionDisabled?: boolean;
}) {
  const { usageStatsService, zcodeAgentService, providerSettingsService } = useServices();
  const [usageSnapshot, setUsageSnapshot] = useState<AppUsageSnapshot | null>(
    usageCache?.snapshot ?? null,
  );
  const [debugSnapshot, setDebugSnapshot] = useState<SessionDebugSnapshot | null>(null);
  const [conversationTokens, setConversationTokens] = useState<number | null>(null);
  const [relayStatus, setRelayStatus] = useState<RelayAccountStatus | null>(null);

  useEffect(() => {
    if (!providerId || !providerSettingsService.relayAccountStatus) {
      setRelayStatus(null);
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const intervalMs = isLowSpecMode()
      ? RELAY_BALANCE_REFRESH_LOW_SPEC_MS
      : RELAY_BALANCE_REFRESH_MS;
    const refresh = async () => {
      try {
        if (typeof document !== "undefined" && document.hidden) return;
        const status = await providerSettingsService.relayAccountStatus(providerId);
        if (!disposed) setRelayStatus(status);
      } catch {
        // 非中转站 Provider 或未登录：不显示余额。
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), intervalMs);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [providerId, providerSettingsService]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const intervalMs = isLowSpecMode() ? USAGE_REFRESH_LOW_SPEC_MS : USAGE_REFRESH_MS;
    const refresh = async () => {
      try {
        if (typeof document !== "undefined" && document.hidden) {
          return;
        }
        if (usageCache && Date.now() - usageCache.at < intervalMs) {
          if (!disposed) setUsageSnapshot(usageCache.snapshot);
          return;
        }
        const snapshot = await usageStatsService.getAppUsageSnapshot({ range: "all", timeZone });
        usageCache = { at: Date.now(), snapshot };
        if (!disposed) setUsageSnapshot(snapshot);
      } catch {
        // 用量读取失败不打扰输入，保留上一次快照。
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), intervalMs);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [usageStatsService]);

  useEffect(() => {
    if (!sessionId) {
      setDebugSnapshot(null);
      setConversationTokens(null);
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const intervalMs = isLowSpecMode() ? DEBUG_REFRESH_LOW_SPEC_MS : DEBUG_REFRESH_MS;
    const refresh = async () => {
      try {
        if (typeof document !== "undefined" && document.hidden) {
          return;
        }
        const snapshot = await zcodeAgentService.readSessionDebug({
          workspacePath,
          workspaceIdentity,
          sessionId,
        });
        if (!disposed) setDebugSnapshot(snapshot);
      } catch {
        // 会话尚未就绪或已结束：保留上一次数据。
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), intervalMs);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [sessionId, workspaceIdentity, workspacePath, zcodeAgentService]);

  useEffect(() => {
    if (!sessionId) {
      setConversationTokens(null);
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const intervalMs = isLowSpecMode()
      ? CONVERSATION_USAGE_REFRESH_LOW_SPEC_MS
      : CONVERSATION_USAGE_REFRESH_MS;
    const refresh = async () => {
      try {
        if (typeof document !== "undefined" && document.hidden) {
          return;
        }
        const result = await zcodeAgentService.getTaskTokenUsage({
          workspacePath,
          workspaceIdentity,
          sessionId,
        });
        if (!disposed) setConversationTokens(result.totalTokens);
      } catch {
        // 会话尚未落库/已删除：保留兜底值。
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), intervalMs);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [sessionId, workspaceIdentity, workspacePath, zcodeAgentService]);

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const { todayTokens, monthTokens } = useMemo(
    () => computeTodayAndMonthTokens(usageSnapshot, timeZone),
    [usageSnapshot, timeZone],
  );
  const tokensPerSecond = useMemo(
    () => computeLatestTokensPerSecond(debugSnapshot),
    [debugSnapshot],
  );
  const fallbackConversationTokens = useMemo(
    () => sumDebugRoundTokens(debugSnapshot),
    [debugSnapshot],
  );
  const effectiveConversationTokens = conversationTokens ?? fallbackConversationTokens;

  const speedLabel =
    tokensPerSecond !== null && Number.isFinite(tokensPerSecond)
      ? `${tokensPerSecond.toFixed(1)} tok/s`
      : "—";

  return (
    <div
      data-testid="mod-usage-bar"
      className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1 text-ui-sm text-foreground-subtle"
    >
      <span title="最近一轮模型输出速度">
        速度 <span className="font-mono tabular-nums text-foreground">{speedLabel}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="本月累计 token 用量">
        本月{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatYiTokens(monthTokens)}
        </span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="今日累计 token 用量">
        今日{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatYiTokens(todayTokens)}
        </span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="当前对话累计 token 用量">
        对话{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatYiTokens(effectiveConversationTokens)}
        </span>
      </span>
      {relayStatus?.loggedIn &&
      relayStatus.balance !== undefined &&
      Number.isFinite(relayStatus.balance) ? (
        <>
          <span aria-hidden="true">·</span>
          <span title="中转站剩余余额">
            余额{" "}
            <span className="font-mono tabular-nums text-foreground">
              {`${relayStatus.currencySymbol || "¥"} ${relayStatus.balance.toFixed(2)}`}
            </span>
          </span>
        </>
      ) : null}
      {onSendCompressionCommand ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-5 px-1.5 text-ui-sm"
          disabled={compressionDisabled}
          title="手动压缩当前上下文（自动压缩在上下文接近上限时触发）"
          onClick={() => onSendCompressionCommand("/compact")}
        >
          压缩
        </Button>
      ) : null}
    </div>
  );
}
