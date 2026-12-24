import { useEffect, useState } from "react";
import type { RelayPreferences } from "@zcode/services";
import { Button } from "@/components/ui/button.js";
import { useServices } from "@/hooks/useServices.js";
import type { ProviderSettingsFormModel } from "@/lib/providerSettingsFormTypes.js";

export function ProviderRuntimeOptions({
  providerId,
  isRelay,
  models,
}: {
  providerId: string;
  isRelay: boolean;
  models: readonly ProviderSettingsFormModel[];
}) {
  const { providerSettingsService: service } = useServices();
  const [prefs, setPrefs] = useState<RelayPreferences>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void service
      .relayPreferences(providerId)
      .then((value) => {
        if (active) setPrefs(value);
      })
      .catch(() => {
        if (active) setStatus("无法读取模型设置");
      });
    return () => {
      active = false;
    };
  }, [providerId, service]);
  const available = models.filter((m) => m.config.enabled !== false);
  const selected = available.some((m) => m.modelId === prefs?.summaryModel)
    ? prefs?.summaryModel
    : "";
  const save = async () => {
    if (!prefs || busy) return;
    setBusy(true);
    try {
      setPrefs(
        await service.relayPreferences(providerId, {
          ...(isRelay ? { protocol: prefs.protocol } : {}),
          summaryModel: selected ?? "",
        }),
      );
      setStatus("已保存。仅在当前供应商内压缩，性能和网络选项请到全局设置调整。");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };
  const select = "max-w-full min-w-0 rounded-md border border-border bg-card px-2 py-1.5";
  return (
    <details className="rounded-lg border border-border px-3 py-2 text-ui-sm">
      <summary className="cursor-pointer font-medium">
        {isRelay ? "分组协议与压缩模型" : "压缩模型"}
      </summary>
      {prefs && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {isRelay && (
            <select
              className={select}
              disabled={busy}
              aria-label="分组协议"
              value={prefs.protocol}
              onChange={(e) => {
                setStatus("");
                setPrefs({ ...prefs, protocol: e.target.value as RelayPreferences["protocol"] });
              }}
            >
              <option value="auto">自动选择协议</option>
              <option value="openai-chat-completions">OpenAI Chat</option>
              <option value="anthropic-messages">Anthropic Messages</option>
            </select>
          )}
          <select
            className={select}
            aria-label="压缩模型"
            disabled={busy}
            value={selected}
            onChange={(e) => {
              setStatus("");
              setPrefs({ ...prefs, summaryModel: e.target.value });
            }}
          >
            <option value="">压缩时跟随当前模型</option>
            {available.map((m) => (
              <option key={m.modelId}>{m.modelId}</option>
            ))}
          </select>
          <Button type="button" size="sm" disabled={busy} onClick={() => void save()}>
            保存
          </Button>
        </div>
      )}
      {status && (
        <p className="mt-2 text-foreground-subtle" role="status">
          {status}
        </p>
      )}
    </details>
  );
}
