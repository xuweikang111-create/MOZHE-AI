import { useCallback, useEffect, useState } from "react";
import type { RelayAccountStatus } from "@zcode/services";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { useOptionalServices } from "@/hooks/useServices.js";

function formatAmount(value: number | undefined, symbol = "¥"): string {
  if (value === undefined || !Number.isFinite(value)) return "-";
  return `${symbol} ${value.toFixed(2)}`;
}

function formatQuota(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "-";
  // New API 默认 500000 quota = 1 单位；这里直接展示原始 quota 与折算值。
  return `${value}（约 ${(value / 500000).toFixed(2)}）`;
}

/**
 * 魔改：New API 中转站账号登录卡片。
 *
 * 仅在 Provider 模板为 mozhe-relay-* 时显示；登录成功后由主进程把 sk- Token 写入该 Provider
 * 的 API Key，并展示剩余余额/已用金额/分组。官方账号登录与远程能力不受影响。
 */
export function RelayLoginCard({
  providerId,
  defaultServerUrl = "https://api.mozhe.world",
}: {
  providerId: string;
  defaultServerUrl?: string;
}) {
  const services = useOptionalServices();
  const relayService = services?.providerSettingsService;
  const [serverUrl, setServerUrl] = useState(defaultServerUrl);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [status, setStatus] = useState<RelayAccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [addingModel, setAddingModel] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!relayService?.relayAccountStatus) return;
    try {
      setStatus(await relayService.relayAccountStatus(providerId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [providerId, relayService]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  if (!relayService?.relayLogin) return null;

  const handleLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await relayService.relayLogin({
        providerId,
        serverUrl,
        username,
        password,
      });
      setStatus(result.status);
      setPassword("");
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setError(null);
    try {
      await relayService.relayLogout?.(providerId);
      setStatus({ providerId, loggedIn: false });
      setSyncMessage(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApiKeyLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await relayService.relayLogin({
        providerId,
        serverUrl,
        username: "",
        password: "",
        apiKey: apiKey.trim(),
      });
      setStatus(result.status);
      setApiKey("");
      setSyncMessage(null);
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncModels = async () => {
    if (!relayService?.relaySyncModels) return;
    setSyncing(true);
    setError(null);
    setSyncMessage(null);
    try {
      const result = await relayService.relaySyncModels(providerId);
      setSyncMessage(
        `已从中转站获取 ${result.models.length} 个模型` +
          (result.added.length > 0 ? `，新增 ${result.added.length} 个` : "，无新增模型"),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleAddCustomModel = async () => {
    const modelId = customModelId.trim();
    if (!modelId || !relayService?.addPersonalModel) return;
    setAddingModel(true);
    setError(null);
    setSyncMessage(null);
    try {
      await relayService.addPersonalModel(providerId, modelId, { enabled: true }, true);
      setCustomModelId("");
      setSyncMessage(`已添加自定义模型：${modelId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingModel(false);
    }
  };

  const loggedIn = status?.loggedIn === true;
  const symbol = status?.currencySymbol || "¥";
  const hasBalance = status?.balance !== undefined && Number.isFinite(status.balance);

  return (
    <section className="rounded-lg border border-border p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-ui-base font-medium">中转站账号登录</div>
        {loggedIn ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void refreshStatus()}
            >
              刷新余额
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleLogout}>
              退出登录
            </Button>
          </div>
        ) : null}
      </div>

      {loggedIn ? (
        <div className="space-y-1 text-ui-sm text-muted-foreground">
          <div>
            已登录：{status?.displayName || status?.username || "-"}
            {status?.group ? `（分组：${status.group}）` : ""}
          </div>
          <div className="text-ui-base text-foreground">
            剩余余额：<span className="font-mono font-medium">{hasBalance ? formatAmount(status?.balance, symbol) : formatQuota(status?.quota)}</span>
          </div>
          <div>
            已用金额：{status?.usedAmount !== undefined ? formatAmount(status.usedAmount, symbol) : formatQuota(status?.usedQuota)}
          </div>
          {status?.error ? <div className="text-destructive">刷新余额失败：{status.error}</div> : null}
          <div className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncing || busy}
              onClick={() => void handleSyncModels()}
            >
              {syncing ? "获取模型中…" : "获取模型"}
            </Button>
            {syncMessage ? (
              <span className="text-ui-sm text-muted-foreground">{syncMessage}</span>
            ) : (
              <span className="text-ui-sm text-muted-foreground">
                按需从中转站拉取模型列表，不会一次性预置全部模型。
              </span>
            )}
          </div>
          <div className="border-t border-border pt-2">
            <div className="mb-1 text-ui-sm text-muted-foreground">
              添加第三方/自定义模型（不在 /v1/models 列表中的模型可手动添加）：
            </div>
            <div className="flex items-center gap-2">
              <Input
                size="lg"
                className="flex-1"
                value={customModelId}
                onChange={(event) => setCustomModelId(event.target.value)}
                placeholder="模型 ID，例如 gpt-6.3-astra"
                autoComplete="off"
              />
              <Button
                type="button"
                size="sm"
                disabled={addingModel || !customModelId.trim()}
                onClick={() => void handleAddCustomModel()}
              >
                {addingModel ? "添加中…" : "添加模型"}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-[88px_1fr] items-center gap-2 text-ui-sm">
            <span className="text-muted-foreground">站点地址</span>
            <Input
              size="lg"
              value={serverUrl}
              onChange={(event) => setServerUrl(event.target.value)}
              placeholder="https://api.mozhe.world"
            />
            <span className="text-muted-foreground">用户名</span>
            <Input
              size="lg"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="New API 账号"
              autoComplete="username"
            />
            <span className="text-muted-foreground">密码</span>
            <Input
              size="lg"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="New API 密码"
              autoComplete="current-password"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || !username.trim() || !password}
              onClick={() => void handleLogin()}
            >
              {busy ? "登录中…" : "登录并获取令牌"}
            </Button>
            <span className="text-ui-sm text-muted-foreground">
              登录后会自动把中转站 API 令牌填入下方 API Key。
            </span>
          </div>
          <div className="border-t border-border pt-2">
            <div className="mb-1 text-ui-sm text-muted-foreground">
              若站点开启了人机验证，请改用 API Key 登录（在站点控制台复制 sk- 令牌）：
            </div>
            <div className="flex items-center gap-2">
              <Input
                size="lg"
                type="password"
                className="flex-1"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                autoComplete="off"
              />
              <Button
                type="button"
                size="sm"
                disabled={busy || !apiKey.trim()}
                onClick={() => void handleApiKeyLogin()}
              >
                使用 API Key 登录
              </Button>
            </div>
          </div>
        </div>
      )}

      {error ? <div className="mt-2 text-ui-sm text-destructive">操作失败：{error}</div> : null}
    </section>
  );
}
