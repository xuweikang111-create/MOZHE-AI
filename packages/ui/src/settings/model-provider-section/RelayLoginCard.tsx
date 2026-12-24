import { useEffect, useState } from "react";
import type { RelayAccountStatus, RelayPreferences } from "@zcode/services";
import type { ModelConnectivityResult } from "@zcode/shared";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { useServices } from "@/hooks/useServices.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { encodeCustomModelValue } from "@/lib/zcodeCustomModelValue.js";
import { relayFamily, relayPage, saveRelayLabel, useRelayLabels } from "./relayModelLabels.js";

const site = "https://api.mozhe.world";
const selectClass = "h-8 max-w-full rounded-lg border border-border bg-card px-2 text-ui-sm";
const protocols = ["auto", "anthropic-messages", "openai-chat-completions"] as const;
const protocolNames = ["自动选择", "Anthropic Messages", "OpenAI Chat"];
const amount = (value?: number, symbol = "¥") =>
  value != null && Number.isFinite(value) ? `${symbol} ${value.toFixed(2)}` : "暂不可用";

type Props = {
  providerId: string;
  models: readonly { modelId: string; config: { enabled?: boolean | null } }[];
  onTest: (id: string) => Promise<ModelConnectivityResult>;
};

export function RelayLoginCard({ providerId, models, onTest }: Props) {
  const { providerSettingsService: service } = useServices();
  const platform = usePlatform();
  const [account, setAccount] = useState(false);
  const [group, setGroup] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [tokenId, setTokenId] = useState<number>();
  const [status, setStatus] = useState<RelayAccountStatus>();
  const [prefs, setPrefs] = useState<RelayPreferences>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<string[]>();
  const [browse, setBrowse] = useState(false);
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const labels = useRelayLabels();
  const installed = new Set(models.map((m) => m.modelId));
  const ids = browse ? (catalog ?? []) : [...installed];
  const { items, total } = relayPage(ids, search, family, page);
  const reset = (discover: boolean) => {
    setBrowse(discover);
    setSelected([]);
    setSearch("");
    setFamily("");
    setPage(0);
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    let active = true;
    void service
      .relayPreferences(providerId)
      .then((p) => {
        if (active) setPrefs(p);
      })
      .catch(() => {
        if (active) setError("无法读取扩展设置，请检查 mod-settings.json");
      });
    void service
      .relayAccountStatus(providerId)
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {
        if (active) {
          setStatus({ providerId, loggedIn: false });
          setError("读取登录状态失败");
        }
      });
    return () => {
      active = false;
    };
  }, [providerId, service]);
  const refresh = async () => {
    setStatus(await service.relayAccountStatus(providerId));
  };
  const login = async () => {
    const choice = status?.choices?.find((t) => t.id === tokenId);
    const result = await service.relayLogin({
      providerId,
      serverUrl: site,
      username: account ? username : "",
      password: account ? password : "",
      apiKey: account ? undefined : apiKey.trim(),
      tokenId: account ? tokenId : undefined,
      groupName: group.trim() || choice?.group,
    });
    setStatus(result.status);
    if (!result.status.loggedIn) return;
    setPassword("");
    setApiKey("");
    setTokenId(undefined);
    window.dispatchEvent(new Event("mozhe-account-change"));
    await refresh();
  };
  const add = async (names: string[]) => {
    await service.relayAddModels(providerId, names);
    setMessage(`已添加 ${names.length} 个模型`);
    setCustom("");
    reset(false);
  };
  const batch = async (enabled: boolean | null) => {
    if (enabled === null && !window.confirm(`从当前分组移除选中的 ${selected.length} 个模型？`))
      return;
    for (const id of selected) {
      if (enabled === null) await service.deletePersonalModel(providerId, id);
      else await service.setPersonalModelEnabled(providerId, id, enabled);
    }
    reset(false);
  };
  const switchTab = (next: boolean) => {
    setAccount(next);
    setTokenId(undefined);
    setPassword("");
    setApiKey("");
    setError("");
    setStatus({ providerId, loggedIn: false });
  };
  const keyLink = (
    <button
      type="button"
      className="text-primary hover:underline"
      onClick={() => platform.openExternal(`${site}/console/token`)}
    >
      去官网选分组并生成 Key ↗
    </button>
  );
  return (
    <div data-testid="mozhe-center" className="space-y-4 text-ui-base">
      {!status ? (
        <p>正在读取分组…</p>
      ) : !status.loggedIn ? (
        <form
          className="mx-auto max-w-md space-y-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(login);
          }}
        >
          <div className="flex gap-1 rounded-xl bg-muted p-1">
            {["API Key 登录", "账号登录"].map((name, index) => (
              <button
                type="button"
                key={name}
                disabled={busy}
                aria-pressed={account === !!index}
                className="flex-1 rounded-lg py-2 aria-pressed:bg-card aria-pressed:font-medium aria-pressed:shadow-sm"
                onClick={() => switchTab(!!index)}
              >
                {name}
              </button>
            ))}
          </div>
          <label className="block space-y-1">
            <span>分组备注（可选）</span>
            <Input
              maxLength={36}
              placeholder="例如：日常编程、推理专用"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            />
          </label>
          {account ? (
            <>
              <Input
                required
                autoComplete="username"
                placeholder="用户名 / 邮箱"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setTokenId(undefined);
                }}
              />
              <Input
                required
                type="password"
                autoComplete="current-password"
                placeholder="账号密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {status.choices && (
                <select
                  required
                  className={`${selectClass} w-full`}
                  value={tokenId ?? ""}
                  onChange={(e) => setTokenId(Number(e.target.value))}
                >
                  <option value="">选择令牌所属的 API 分组</option>
                  {status.choices.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.group} · {t.name}
                    </option>
                  ))}
                </select>
              )}
              <p className="text-ui-sm text-foreground-subtle">
                如需人机验证，请在官网完成验证，用生成的 Key 登录。
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap justify-between gap-1">
                <span>API Key</span>
                {keyLink}
              </div>
              <Input
                required
                type="password"
                autoComplete="off"
                placeholder="粘贴 sk- 开头的令牌"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <p className="text-ui-sm text-foreground-subtle">
                一个分组使用一个 Key。备注仅在本地显示，模型权限和计费以网站令牌为准。
              </p>
            </>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "正在验证…" : status.choices ? "使用所选分组" : "验证并登录"}
          </Button>
          <div className="flex justify-between text-ui-sm">
            <button type="button" onClick={() => platform.openExternal(`${site}/register`)}>
              注册账号 ↗
            </button>
            {account ? keyLink : <span>api.mozhe.world</span>}
          </div>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="size-2 rounded-full bg-emerald-500" />
            <strong>{status.displayName || status.username || "已登录"}</strong>
            <span>{status.tokenGroup ?? status.group}</span>
            <button
              className="ml-auto text-foreground-subtle"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await service.relayLogout(providerId);
                  setCatalog(undefined);
                  reset(false);
                  switchTab(false);
                  window.dispatchEvent(new Event("mozhe-account-change"));
                })
              }
            >
              退出登录
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-muted p-3">
              <div className="text-ui-sm text-foreground-subtle">
                {status.mode === "api-key" ? "令牌余额" : "账号余额"}
              </div>
              <strong className="text-lg tabular-nums">
                {status.unlimited ? "令牌不限额" : amount(status.balance, status.currencySymbol)}
              </strong>
            </div>
            <div className="rounded-xl bg-muted p-3">
              <div className="text-ui-sm text-foreground-subtle">
                {status.mode === "api-key" ? "令牌已用" : "账号已用"}
              </div>
              <strong className="text-lg tabular-nums">
                {amount(status.usedAmount, status.currencySymbol)}
              </strong>
            </div>
          </div>
          {status.error && (
            <p role="alert" className="text-destructive">
              刷新失败，显示上次数据：{status.error}
            </p>
          )}
          <div className="flex flex-wrap gap-4 text-ui-sm">
            <button onClick={() => platform.openExternal(`${site}/console/topup`)}>充值 ↗</button>
            <button disabled={busy} onClick={() => void run(refresh)}>
              刷新余额
            </button>
            {keyLink}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <strong>分组模型 · {installed.size}</strong>
            <Button
              size="sm"
              className="ml-auto"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setCatalog(await service.relayListModels(providerId));
                  reset(true);
                })
              }
            >
              {catalog ? "更新模型" : "获取模型"}
            </Button>
            {catalog && (
              <Button size="sm" variant="outline" onClick={() => reset(!browse)}>
                {browse ? "取消选择" : "浏览可用模型"}
              </Button>
            )}
          </div>
          {catalog && (
            <p className="text-ui-sm text-foreground-subtle">
              可用 {catalog.length} · 未添加 {catalog.filter((id) => !installed.has(id)).length} ·
              未在列表中 {Array.from(installed).filter((id) => !catalog.includes(id)).length}
              （不会自动删除）
            </p>
          )}
          {ids.length > 0 && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  placeholder="搜索模型 ID"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
                <select
                  className={selectClass}
                  value={family}
                  onChange={(e) => {
                    setFamily(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">推荐优先</option>
                  {[...new Set(ids.map(relayFamily))].map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </div>
              {items.map((id) => {
                const key = encodeCustomModelValue(providerId, id);
                const meta = labels[key];
                const added = installed.has(id);
                return (
                  <div
                    key={id}
                    className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border py-1.5"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={busy || (browse && added)}
                        checked={selected.includes(id) || (browse && added)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, id] : selected.filter((v) => v !== id),
                          )
                        }
                      />
                      <span className="truncate" title={id}>
                        {meta?.alias || id}
                      </span>
                    </label>
                    {browse ? (
                      added && <span>已添加</span>
                    ) : (
                      <>
                        {models.find((m) => m.modelId === id)?.config.enabled === false && (
                          <span>已停用</span>
                        )}
                        <button
                          title="收藏置顶"
                          onClick={() => saveRelayLabel(key, { favorite: !meta?.favorite })}
                        >
                          {meta?.favorite ? "★" : "☆"}
                        </button>
                        <details className="text-ui-sm">
                          <summary className="cursor-pointer">别名</summary>
                          <Input
                            key={key}
                            defaultValue={meta?.alias}
                            maxLength={50}
                            placeholder={id}
                            onBlur={(e) => saveRelayLabel(key, { alias: e.target.value.trim() })}
                          />
                        </details>
                        <button
                          className="text-ui-sm"
                          title="会发送一次模型请求，可能计费"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              if (!window.confirm("测试会发起一次模型请求，可能计费。继续？"))
                                return;
                              const result = await onTest(id);
                              setMessage(result.success ? `${id} 连接成功` : result.error.message);
                            })
                          }
                        >
                          测试
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center gap-3 text-ui-sm">
                <button
                  onClick={() =>
                    setSelected([
                      ...new Set([
                        ...selected,
                        ...items.filter((id) => !browse || !installed.has(id)),
                      ]),
                    ])
                  }
                >
                  选本页
                </button>
                <button onClick={() => setSelected([])}>清空</button>
                <span className="ml-auto">
                  {total} 项 · {page + 1}/{Math.max(1, Math.ceil(total / 8))}
                </span>
                <button disabled={!page} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <button disabled={(page + 1) * 8 >= total} onClick={() => setPage(page + 1)}>
                  下一页
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span>已选 {selected.length}</span>
                {browse ? (
                  <Button
                    className="ml-auto"
                    size="sm"
                    disabled={!selected.length || busy}
                    onClick={() => void run(() => add(selected))}
                  >
                    确认添加
                  </Button>
                ) : (
                  ([true, false, null] as const).map((v, i) => (
                    <Button
                      key={i}
                      size="sm"
                      variant="outline"
                      disabled={!selected.length || busy}
                      onClick={() => void run(() => batch(v))}
                    >
                      {["启用", "停用", "移除"][i]}
                    </Button>
                  ))
                )}
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <Input
              value={custom}
              placeholder="自定义模型 ID"
              onChange={(e) => setCustom(e.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !custom.trim() || installed.has(custom.trim())}
              onClick={() => void run(() => add([custom.trim()]))}
            >
              添加模型
            </Button>
          </div>
        </>
      )}
      {prefs && (
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer font-medium">高级设置 · 协议、压缩与性能</summary>
          <div className="mt-3 grid gap-3 text-ui-sm">
            <label>
              当前分组协议　
              <select
                className={selectClass}
                value={prefs.protocol}
                onChange={(e) =>
                  setPrefs({ ...prefs, protocol: e.target.value as RelayPreferences["protocol"] })
                }
              >
                {protocols.map((p, i) => (
                  <option key={p} value={p}>
                    {protocolNames[i]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              分组压缩模型　
              <select
                className={selectClass}
                value={prefs.summaryModel}
                onChange={(e) => setPrefs({ ...prefs, summaryModel: e.target.value })}
              >
                <option value="">跟随当前模型</option>
                {models
                  .filter((m) => m.config.enabled !== false)
                  .map((m) => (
                    <option key={m.modelId}>{m.modelId}</option>
                  ))}
              </select>
            </label>
            <strong>全局设置</strong>
            <label>
              <input
                type="checkbox"
                checked={prefs.enabled}
                onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
              />{" "}
              自动压缩
            </label>
            <label>
              提前压缩上限　
              <select
                className={selectClass}
                value={prefs.percent}
                onChange={(e) => setPrefs({ ...prefs, percent: Number(e.target.value) })}
              >
                {[70, 80, 85, 90].map((v) => (
                  <option key={v} value={v}>
                    {v}%{v === 85 ? " · 智能推荐" : ""}
                  </option>
                ))}
              </select>
              　始终为输出预留空间
            </label>
            {(["attempts", "retries", "timeout"] as const).map((k, i) => (
              <label key={k}>
                {["自动压缩总尝试次数", "网络重试次数（0 为关闭）", "流式空闲超时（秒）"][i]}　
                <select
                  className={selectClass}
                  value={prefs[k]}
                  onChange={(e) => setPrefs({ ...prefs, [k]: Number(e.target.value) })}
                >
                  {[
                    [1, 2, 3, 4, 5],
                    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
                    [15, 30, 60, 90, 120, 180, 300],
                  ][i]?.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              性能模式　
              <select
                className={selectClass}
                value={prefs.mode}
                onChange={(e) =>
                  setPrefs({ ...prefs, mode: e.target.value as RelayPreferences["mode"] })
                }
              >
                {["auto", "smooth", "low", "minimal"].map((v, i) => (
                  <option key={v} value={v}>
                    {["自动", "流畅", "低内存", "极简"][i]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              GPU 加速　
              <select
                className={selectClass}
                value={prefs.gpu}
                onChange={(e) =>
                  setPrefs({ ...prefs, gpu: e.target.value as RelayPreferences["gpu"] })
                }
              >
                <option value="auto">自动</option>
                <option value="on">开启</option>
                <option value="off">关闭</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={prefs.reduceMotion}
                onChange={(e) => setPrefs({ ...prefs, reduceMotion: e.target.checked })}
              />{" "}
              减少动画
            </label>
            <label>
              <input
                type="checkbox"
                checked={prefs.pauseHidden}
                onChange={(e) => setPrefs({ ...prefs, pauseHidden: e.target.checked })}
              />{" "}
              暂停不可见对话的状态刷新（不停止任务）
            </label>
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setPrefs(
                    await service.relayPreferences(providerId, {
                      ...prefs,
                      protocols: (await service.relayPreferences(providerId)).protocols,
                    }),
                  );
                  setMessage("设置已保存，重启客户端后全部生效");
                })
              }
            >
              保存设置
            </Button>
          </div>
        </details>
      )}
      {busy && <p role="status">处理中…</p>}
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="break-words">
          {message}
        </p>
      )}
    </div>
  );
}
