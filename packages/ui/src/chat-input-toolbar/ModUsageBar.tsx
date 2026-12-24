import { useEffect, useMemo, useState } from "react";
import type { AppUsageSnapshot, SessionDebugSnapshot } from "@zcode/shared";
import { useServices } from "@/hooks/useServices.js";
import { Button } from "@/components/ui/button.js";

const USAGE_REFRESH_MS = 60_000;
const USAGE_REFRESH_LOW_SPEC_MS = 120_000;
const DEBUG_REFRESH_MS = 2_500;
const DEBUG_REFRESH_LOW_SPEC_MS = 5_000;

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

export function computeConversationMetrics(snapshot: SessionDebugSnapshot | null): {
  tokensPerSecond: number | null;
  conversationTokens: number;
} {
  if (!snapshot || snapshot.rounds.length === 0) {
    return { tokensPerSecond: null, conversationTokens: 0 };
  }
  let conversationTokens = 0;
  let tokensPerSecond: number | null = null;
  for (const round of snapshot.rounds) {
    const usage = round.usage ?? {};
    const total =
      usage.totalTokens ??
      (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.reasoningTokens ?? 0);
    if (Number.isFinite(total)) conversationTokens += total;
    if (round.tokensPerSecond !== null && round.tokensPerSecond !== undefined) {
      tokensPerSecond = round.tokensPerSecond;
    }
  }
  return { tokensPerSecond, conversationTokens };
}

/**
 * 魔改：对话框下方状态条，显示模型速度、本月用量、今日用量、对话用量（单位：亿 tokens），
 * 并提供手动压缩上下文按钮（自动压缩由 Agent 运行时在上下文接近上限时触发）。
 */
export function ModUsageBar({
  workspacePath,
  workspaceIdentity,
  sessionId,
  onSendCompressionCommand,
  compressionDisabled,
}: {
  workspacePath: string;
  workspaceIdentity?: string;
  sessionId: string | null;
  onSendCompressionCommand?: (command: string) => void;
  compressionDisabled?: boolean;
}) {
  const { usageStatsService, zcodeAgentService } = useServices();
  const [usageSnapshot, setUsageSnapshot] = useState<AppUsageSnapshot | null>(
    usageCache?.snapshot ?? null,
  );
  const [debugSnapshot, setDebugSnapshot] = useState<SessionDebugSnapshot | null>(null);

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

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const { todayTokens, monthTokens } = useMemo(
    () => computeTodayAndMonthTokens(usageSnapshot, timeZone),
    [usageSnapshot, timeZone],
  );
  const { tokensPerSecond, conversationTokens } = useMemo(
    () => computeConversationMetrics(debugSnapshot),
    [debugSnapshot],
  );

  const speedLabel =
    tokensPerSecond !== null && Number.isFinite(tokensPerSecond)
      ? `${tokensPerSecond.toFixed(1)} tok/s`
      : "—";

  return (
    <span
      data-testid="mod-usage-bar"
      className="inline-flex min-w-0 items-center gap-2 text-ui-sm text-foreground-subtle"
    >
      <span title="最近一轮模型输出速度">
        速度 <span className="font-mono tabular-nums text-foreground">{speedLabel}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="本月累计 token 用量">
        本月 <span className="font-mono tabular-nums text-foreground">{formatYiTokens(monthTokens)}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="今日累计 token 用量">
        今日 <span className="font-mono tabular-nums text-foreground">{formatYiTokens(todayTokens)}</span>
      </span>
      <span aria-hidden="true">·</span>
      <span title="当前对话累计 token 用量">
        对话{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatYiTokens(conversationTokens)}
        </span>
      </span>
      {onSendCompressionCommand ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-5 px-1.5 text-ui-sm"
          disabled={compressionDisabled}
          title="手动压缩当前上下文（自动压缩在上下文接近上限时触发）"
          onClick={() => onSendCompressionCommand("/compact")}
        >
          压缩
        </Button>
      ) : null}
    </span>
  );
}
