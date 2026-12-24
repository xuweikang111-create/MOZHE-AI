import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { AppUsageSnapshot, SessionDebugSnapshot } from "@zcode/shared";
import type { RelayAccountStatus } from "@zcode/services";
import { useServices } from "@/hooks/useServices.js";
import { Button } from "@/components/ui/button.js";

interface Entry<T> {
  until: number;
  data: Promise<T>;
}
const accountCache = new WeakMap<object, Map<string, Entry<RelayAccountStatus>>>();
const usageCache = new WeakMap<object, Map<string, Entry<AppUsageSnapshot>>>();

function shared<T>(
  cache: WeakMap<object, Map<string, Entry<T>>>,
  service: object,
  key: string,
  interval: number,
  load: () => Promise<T>,
) {
  let entries = cache.get(service);
  if (!entries) {
    entries = new Map();
    cache.set(service, entries);
  }
  const existing = entries.get(key);
  if (existing && existing.until > Date.now()) return existing.data;
  if (entries.size >= 32) entries.delete(entries.keys().next().value!);
  const entry = { until: Date.now() + interval, data: load() };
  entries.set(key, entry);
  void entry.data.catch(() => {
    if (entries.get(key) === entry) entries.delete(key);
  });
  return entry.data;
}

export function formatYiTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0 亿";
  const yi = tokens / 1e8;
  if (yi < 0.0001) return "<0.0001 亿";
  return `${Number(yi.toFixed(yi >= 100 ? 0 : yi >= 1 ? 2 : yi >= 0.01 ? 3 : 4))} 亿`;
}

export function localDateKey(timeZone: string, date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    return ["year", "month", "day"].map((k) => parts.find((p) => p.type === k)?.value).join("-");
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function computeTodayAndMonthTokens(snapshot: AppUsageSnapshot | null, timeZone: string) {
  const today = localDateKey(timeZone);
  const month = today.slice(0, 7);
  let todayTokens = 0;
  let monthTokens = 0;
  for (const week of snapshot?.heatmap.weeks ?? []) {
    for (const day of week.days) {
      if (!day) continue;
      if (day.date === today) todayTokens += day.totalTokens;
      if (day.date.startsWith(month)) monthTokens += day.totalTokens;
    }
  }
  return { todayTokens, monthTokens };
}

export function computeLatestTokensPerSecond(snapshot: SessionDebugSnapshot | null) {
  const value = snapshot?.rounds.at(-1)?.tokensPerSecond;
  return value != null && Number.isFinite(value) ? value : null;
}

export function sumDebugRoundTokens(snapshot: SessionDebugSnapshot | null): number {
  let total = 0;
  for (const round of snapshot?.rounds ?? []) {
    const usage = round.usage ?? {};
    const value = usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
    if (Number.isFinite(value)) total += value;
  }
  return total;
}

// 每项在上次请求结束后才排下一次；页面隐藏时停止定时器，回到前台即时更新。
function schedule(refresh: () => Promise<void>, interval: number) {
  let active = true;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function tick() {
    try {
      await refresh();
      failures = 0;
    } catch {
      failures = Math.min(4, failures + 1);
    }
    if (active) timer = setTimeout(() => void tick(), Math.min(240_000, interval * 2 ** failures));
  }
  void tick();
  return () => {
    active = false;
    clearTimeout(timer);
  };
}

type Props = {
  workspacePath: string;
  workspaceIdentity?: string;
  sessionId: string | null;
  providerId?: string;
  context?: {
    usedTokens: number;
    maxTokens: number;
    autoCompactThresholdTokens: number | null;
  } | null;
  compactCount: number;
  compacting: boolean;
  onSendCompressionCommand?: (command: string) => void;
  compressionDisabled?: boolean;
};

export const ModUsageBar = memo(function ModUsageBar({
  workspacePath,
  workspaceIdentity,
  sessionId,
  providerId,
  context,
  compactCount,
  compacting,
  onSendCompressionCommand,
  compressionDisabled,
}: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const { usageStatsService, zcodeAgentService, providerSettingsService } = useServices();
  const [usage, setUsage] = useState<AppUsageSnapshot | null>(null);
  const [speed, setSpeed] = useState<number | null>(null);
  const [tokens, setTokens] = useState<number | null>(null);
  const [account, setAccount] = useState<RelayAccountStatus | null>(null);
  const [visible, setVisible] = useState(false);
  const [online, setOnline] = useState(true);
  const [accountRevision, setAccountRevision] = useState(0);
  const zone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    let inView = true;
    const update = () => {
      setVisible(
        document.documentElement.dataset.zcodeRefreshHidden === "1" || (!document.hidden && inView),
      );
      setOnline(navigator.onLine !== false);
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            inView = entries[0]?.isIntersecting ?? true;
            update();
          });
    observer?.observe(element);
    const invalidate = () => {
      accountCache.delete(providerSettingsService);
      setAccount(null);
      setAccountRevision((v) => v + 1);
      update();
    };
    update();
    window.addEventListener("online", invalidate);
    window.addEventListener("offline", update);
    window.addEventListener("mozhe-account-change", invalidate);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("online", invalidate);
      window.removeEventListener("offline", update);
      window.removeEventListener("mozhe-account-change", invalidate);
      document.removeEventListener("visibilitychange", update);
    };
  }, [providerSettingsService]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const flags = document.documentElement.dataset;
    const scale = flags.zcodeMinimal === "1" ? 4 : flags.zcodeLowSpec === "1" ? 2 : 1;
    const interval = 60_000 * scale;
    const stop = [
      schedule(async () => {
        const result = await shared(usageCache, usageStatsService, zone, interval, () =>
          usageStatsService.getAppUsageSnapshot({ range: "all", timeZone: zone }),
        );
        if (active) setUsage(result);
      }, interval),
    ];
    if (sessionId) {
      const target = { workspacePath, workspaceIdentity, sessionId };
      stop.push(
        schedule(async () => {
          const result = await zcodeAgentService.readSessionDebug(target);
          if (active) setSpeed(computeLatestTokensPerSecond(result));
        }, 3500 * scale),
      );
      stop.push(
        schedule(async () => {
          const result = await zcodeAgentService.getTaskTokenUsage(target);
          // 与今日、本月一样累加每次请求；旧 Agent 只有去重增量，不能冒充累计用量。
          if (active) setTokens(result.requestTotalTokens ?? null);
        }, 12_000 * scale),
      );
    }
    return () => {
      active = false;
      stop.forEach((fn) => fn());
    };
  }, [
    visible,
    sessionId,
    workspacePath,
    workspaceIdentity,
    zone,
    usageStatsService,
    zcodeAgentService,
  ]);
  useEffect(() => {
    if (!visible || !online || !providerId || !providerSettingsService.relayAccountStatus) return;
    let active = true;
    const interval = document.documentElement.dataset.zcodeLowSpec === "1" ? 120_000 : 60_000;
    const stop = schedule(async () => {
      const result = await shared(accountCache, providerSettingsService, providerId, interval, () =>
        providerSettingsService.relayAccountStatus(providerId),
      );
      if (active) setAccount(result);
    }, interval);
    return () => {
      active = false;
      stop();
    };
  }, [visible, online, accountRevision, providerId, providerSettingsService]);

  const { todayTokens, monthTokens } = useMemo(
    () => computeTodayAndMonthTokens(usage, zone),
    [usage, zone],
  );
  const used = context?.usedTokens ?? 0;
  const size = context?.maxTokens ?? 0;
  const threshold = context?.autoCompactThresholdTokens;
  const progress = size > 0 ? Math.min(100, Math.max(0, Math.round((used * 100) / size))) : 0;
  const color = compacting
    ? "#3b82f6"
    : used >= (threshold ?? size)
      ? "#ea580c"
      : used >= (threshold ?? size) * 0.85
        ? "#ca8a04"
        : "#16a34a";
  const current = account?.loggedIn && account.providerId === providerId ? account : null;
  const stats = [
    ["今日", usage ? todayTokens : null],
    ["本月", usage ? monthTokens : null],
    ["对话", tokens],
  ] as const;
  return (
    <div
      ref={bar}
      data-testid="mod-usage-bar"
      className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 px-1 pt-1.5 text-ui-sm tabular-nums text-foreground-subtle"
    >
      <span className="whitespace-nowrap" title="最近完成一轮的输出速度（不含首字等待）">
        {!online ? "离线" : speed == null ? "速度待统计" : `${speed.toFixed(1)} tok/s`}
      </span>
      {stats.map(([name, value]) => (
        <span
          className="whitespace-nowrap"
          key={name}
          title={value == null ? "等待统计" : `${value.toLocaleString()} tokens`}
        >
          {name}{" "}
          <span className="text-foreground">{value == null ? "—" : formatYiTokens(value)}</span>
        </span>
      ))}
      {current && (
        <span className="whitespace-nowrap" title={current.error || "中转站额度"}>
          {current.unlimited
            ? "令牌不限额"
            : `余额 ${current.balance == null ? "—" : (current.currencySymbol ?? "¥") + current.balance.toFixed(2)}`}
          {current.error || !online ? "（缓存）" : ""}
        </span>
      )}
      <div className="ml-auto inline-flex min-w-0 items-center gap-2 whitespace-nowrap">
        {size > 0 && (
          <span
            className="inline-flex items-center gap-1.5"
            title={`使用 ${used.toLocaleString()} / ${size.toLocaleString()} tokens · 自动压缩阈值：${threshold?.toLocaleString() ?? "关闭或暂不可用"} · 当前记录已压缩 ${compactCount} 次`}
          >
            上下文{" "}
            <span
              role="progressbar"
              aria-label="上下文占比"
              aria-valuenow={progress}
              className="h-1.5 w-16 overflow-hidden rounded-full bg-foreground/15"
            >
              <span
                className="block h-full rounded-full"
                style={{ width: progress + "%", backgroundColor: color }}
              />
            </span>
            {progress}%
          </span>
        )}
        {onSendCompressionCommand && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-ui-sm"
            disabled={compressionDisabled || compacting || !sessionId}
            title="手动压缩当前上下文"
            onClick={() => onSendCompressionCommand("/compact")}
          >
            {compacting ? "压缩中…" : "压缩"}
          </Button>
        )}
      </div>
    </div>
  );
});
