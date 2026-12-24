import { useSyncExternalStore } from "react";

export type RelayLabel = { alias?: string; favorite?: boolean };
const key = "mozhe.modelLabels.v1";
const event = "mozhe-model-label-change";
function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener("storage", listener);
  };
}
let previous: string | null = null;
let labels: Record<string, RelayLabel> = {};
function snapshot() {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== previous) {
      previous = raw;
      labels = JSON.parse(raw ?? "{}") ?? {};
    }
  } catch {
    /* 隔离窗口可能禁用存储。 */
  }
  return labels;
}
export function useRelayLabels() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
export function saveRelayLabel(id: string, patch: RelayLabel) {
  const current = snapshot();
  localStorage.setItem(key, JSON.stringify({ ...current, [id]: { ...current[id], ...patch } }));
  window.dispatchEvent(new Event(event));
}

export function relayFamily(id: string) {
  const model = (id.split("/").at(-1) ?? id).toUpperCase();
  if (/^(GPT|O[134]|CODEX)/.test(model)) return "GPT";
  return (
    ["CLAUDE", "GEMINI", "DEEPSEEK", "GLM", "KIMI", "QWEN", "GROK", "MINIMAX"].find((name) =>
      model.startsWith(name),
    ) ?? "其他"
  );
}
export function relayPage(ids: string[], query: string, family: string, page: number) {
  const search = query.trim().toLowerCase();
  const hits = ids.filter(
    (id) => (!family || relayFamily(id) === family) && id.toLowerCase().includes(search),
  );
  if (!search && !family) {
    hits.sort(
      (a, b) =>
        Number(/flash|astra|neon|sonnet/i.test(b)) - Number(/flash|astra|neon|sonnet/i.test(a)),
    );
  }
  return { items: hits.slice(page * 8, page * 8 + 8), total: hits.length };
}
