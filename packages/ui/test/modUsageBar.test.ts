// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { v4ConversationUsageResultSchema } from "../../shared/src/zcode-protocol-v4/transport.js";
import { ModUsageBar, formatYiTokens, localDateKey } from "../src/chat-input-toolbar/ModUsageBar.js";

const { useServices } = vi.hoisted(() => ({ useServices: vi.fn() }));
vi.mock("@/hooks/useServices.js", () => ({ useServices }));

it("renders cumulative requests, not the incremental context budget, after compression", async () => {
  const usage = v4ConversationUsageResultSchema.parse({
    sessionId: "usage", totalTokens: 11_100_000, requestTotalTokens: 111_000_000,
    inputTokens: 499_500, outputTokens: 10_600_500, reasoningTokens: 0,
    cacheCreationTokens: 0, cacheReadTokens: 0, modelRequestCount: 201, modelErrorCount: 0,
    inputBaselineBySource: { main_turn: 499_500 },
  });
  const date = localDateKey(Intl.DateTimeFormat().resolvedOptions().timeZone);
  useServices.mockReturnValue({
    usageStatsService: {
      getAppUsageSnapshot: async () => ({ heatmap: { weeks: [{ days: [{ date, totalTokens: 667_000_000 }] }] } }),
    },
    zcodeAgentService: {
      readSessionDebug: async () => ({ rounds: [{ tokensPerSecond: 15.6 }] }),
      getTaskTokenUsage: async () => usage,
    },
    providerSettingsService: {},
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.dataset.zcodeRefreshHidden = "1";
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(createElement(ModUsageBar, {
        workspacePath: "fixture", sessionId: "usage", compactCount: 3, compacting: false,
        context: { usedTokens: 850_000, maxTokens: 1_000_000, autoCompactThresholdTokens: 850_000 },
      }));
    });
    expect(container.textContent).toContain("15.6 tok/s");
    expect(container.textContent).toContain("今日 6.67 亿");
    expect(container.textContent).toContain("对话 1.11 亿");
    expect(container.textContent).not.toContain("对话 0.111 亿");
    expect(container.textContent).toContain("85%");
    expect(formatYiTokens(11_100_000)).toBe("0.111 亿");
    expect(formatYiTokens(4_730_000_000)).toBe("47.3 亿");
  } finally {
    await act(async () => root.unmount());
    delete document.documentElement.dataset.zcodeRefreshHidden;
    vi.unstubAllGlobals();
  }
});
