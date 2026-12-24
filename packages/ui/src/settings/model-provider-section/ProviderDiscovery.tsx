import { useEffect, useMemo, useRef, useState } from "react";
import { useServices } from "@/hooks/useServices.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import type { ProviderSettingsFormModel } from "@/lib/providerSettingsFormTypes.js";
import { relayFamily, relayPage } from "./relayModelLabels.js";

export function ProviderDiscovery({
  providerId,
  baseUrl,
  type,
  ready,
  auto,
  models,
}: {
  providerId: string;
  baseUrl: string;
  type: string;
  ready: boolean;
  auto: number;
  models: readonly ProviderSettingsFormModel[];
}) {
  const { providerSettingsService: service } = useServices();
  const [request, setRequest] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ids, setIds] = useState<string[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState("");
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState("");
  const started = useRef(0);
  const existing = useMemo(() => new Set(models.map((m) => m.modelId)), [models]);
  const available = selected.filter((id) => !existing.has(id));
  const { items, total } = relayPage(ids ?? [], query, family, page);
  useEffect(() => {
    if (!ready || !auto || started.current === auto) return;
    const timer = setTimeout(() => {
      started.current = auto;
      setRequest((n) => n + 1);
    }, 450);
    return () => clearTimeout(timer);
  }, [ready, auto]);
  useEffect(() => {
    if (!request || !ready) return;
    let active = true;
    setBusy(true);
    setError("");
    setMessage("");
    void service
      .discoverProviderModels(providerId, baseUrl, type)
      .then((list) => {
        if (!active) return;
        setIds(list);
        setPage(0);
        setQuery("");
        setFamily("");
        setSelected((prev) => prev.filter((id) => list.includes(id)));
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "模型获取失败");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [service, request, ready, providerId, baseUrl, type]);
  const add = async () => {
    if (!available.length || saving) return;
    setSaving(true);
    setError("");
    try {
      await service.relayAddModels(providerId, available);
      setMessage(`已添加 ${available.length} 个模型`);
      setSelected([]);
      setIds(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败，请重试");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section
      className="space-y-2 rounded-xl border border-border p-3 text-ui-sm"
      data-testid="provider-discovery"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ui-base">发现模型</span>
        <span className="text-foreground-subtle">
          {ids
            ? `可用 ${ids.length} · 已选 ${available.length}`
            : "保存密钥后自动查询，勾选后才添加"}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          type="button"
          disabled={!ready || busy || saving}
          onClick={() => {
            started.current = auto;
            setRequest((n) => n + 1);
          }}
        >
          {busy ? "获取中…" : ids ? "刷新列表" : "获取模型"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {ids && ids.length === 0 && <p>未找到可用对话模型，仍可手动添加。</p>}
      {ids && ids.length > 0 && (
        <>
          <div className="flex gap-2">
            <Input
              size="sm"
              value={query}
              placeholder="搜索模型 ID"
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
            <select
              aria-label="模型厂商"
              className="max-w-36 rounded-md border border-border bg-card px-2"
              value={family}
              onChange={(e) => {
                setFamily(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部厂商</option>
              {[...new Set(ids.map(relayFamily))].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </div>
          <div className="grid gap-x-3 sm:grid-cols-2">
            {items.map((id) => (
              <label className="flex min-w-0 items-center gap-2 py-1.5" key={id}>
                <input
                  type="checkbox"
                  disabled={saving || busy || existing.has(id)}
                  checked={existing.has(id) || selected.includes(id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, id] : selected.filter((v) => v !== id),
                    )
                  }
                />
                <span title={id} className="truncate">
                  {id}
                </span>
                {existing.has(id) && (
                  <span className="shrink-0 text-foreground-subtle">已添加</span>
                )}
              </label>
            ))}
          </div>
          {!total && <p>没有匹配的模型</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() =>
                setSelected([...new Set([...selected, ...items.filter((id) => !existing.has(id))])])
              }
            >
              选本页
            </button>
            <button type="button" onClick={() => setSelected([])}>
              清空
            </button>
            <button
              type="button"
              disabled={page === 0}
              className="ml-auto"
              onClick={() => setPage(page - 1)}
            >
              上一页
            </button>
            <span>
              {page + 1}/{Math.max(1, Math.ceil(total / 8))}
            </span>
            <button
              type="button"
              disabled={(page + 1) * 8 >= total}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </button>
            <Button
              type="button"
              size="sm"
              disabled={busy || saving || !available.length}
              onClick={() => void add()}
            >
              添加所选 ({available.length})
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
