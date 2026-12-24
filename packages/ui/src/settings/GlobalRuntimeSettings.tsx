import { useEffect, useState, type ReactNode } from "react";
import type { RelayPreferences } from "@zcode/services";
import { Button } from "@/components/ui/button.js";
import { Switch } from "@/components/ui/switch.js";

const modes = { auto: "自动", minimal: "极简", low: "低内存", smooth: "流畅" };
const selectClass = "rounded-lg border border-border bg-card px-2 py-1.5 text-ui-sm";
const card = "divide-y divide-border rounded-xl border border-border bg-card px-4";
function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        {hint && <p className="mt-1 text-ui-sm text-foreground-subtle">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

type Kind = "setup" | "portable";
type Release = {
  current: string;
  available: boolean;
  tag: string;
  notes: string;
  preferred: Kind;
  assets: { kind: Kind; size: number; name: string; digest: string }[];
};
declare global {
  interface Window {
    mozheLocalSettings: {
      globalRuntimeSettings(patch?: Partial<RelayPreferences>): Promise<{
        settings: RelayPreferences;
        memoryGiB: number;
        logicalCpus: number;
        recommended: "low" | "minimal" | "smooth";
      }>;
    };
    mozheUpdates?: {
      check(): Promise<Release>;
      download(tag: string, kind: Kind): Promise<boolean>;
    };
  }
}
function ReleasePanel() {
  const [release, setRelease] = useState<Release>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const api = window.mozheUpdates;
  if (!api) return null;
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage("");
    try {
      setMessage(await action());
    } catch (e) {
      setMessage(
        String(e).includes("EEXIST")
          ? "该目录已有同名文件，请更换保存目录。"
          : "无法完成更新，请检查网络或稍后重试。未经校验的文件不会安装。",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={card}>
      <Row
        title={`客户端更新 · ${release?.current ?? "v4.2.0-r3"}`}
        hint="来源：GitHub · xuweikang111-create/MOZHE-AI。仅手动检查正式版。"
      >
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setRelease(undefined);
              const result = await api.check();
              setRelease(result);
              return result.available ? `发现新版本 ${result.tag}` : "当前已是最新版本";
            })
          }
        >
          检查更新
        </Button>
      </Row>
      {release?.available && (
        <div className="space-y-3 py-3">
          <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-ui-sm">
            {release.notes}
          </p>
          <div className="flex flex-wrap gap-2">
            {release.assets.map((asset) => (
              <Button
                key={asset.kind}
                disabled={busy}
                variant={asset.kind === release.preferred ? "default" : "outline"}
                size="sm"
                onClick={() =>
                  void run(async () => {
                    const ok = await api.download(release.tag, asset.kind);
                    return !ok
                      ? "已取消"
                      : asset.kind === "setup"
                        ? "SHA-256 校验通过。请先退出客户端，再运行安装包。"
                        : "SHA-256 校验通过。请退出客户端并解压新版本。";
                  })
                }
              >
                {asset.kind === "setup" ? "下载安装版" : "下载免安装版"} ·{" "}
                {(asset.size / 1048576).toFixed(1)} MiB
              </Button>
            ))}
          </div>
          <p className="text-ui-sm text-foreground-subtle">
            下载后核对 GitHub 文件摘要，不会自动运行程序。文件摘要不等同于数字签名。
          </p>
        </div>
      )}
      {(busy || message) && (
        <p className="py-2 text-ui-sm" role="status">
          {busy ? "正在连接 GitHub，请稍候…" : message}
        </p>
      )}
    </div>
  );
}

export function GlobalRuntimeSettings() {
  const service = window.mozheLocalSettings;
  const [device, setDevice] = useState<Awaited<ReturnType<typeof service.globalRuntimeSettings>>>();
  const [prefs, setPrefs] = useState<RelayPreferences>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void service
      .globalRuntimeSettings()
      .then((data) => {
        if (active) {
          setDevice(data);
          setPrefs(data.settings);
        }
      })
      .catch(() => {
        if (active) setMessage("读取全局设置失败，请检查 mod-settings.json");
      });
    return () => {
      active = false;
    };
  }, [service]);
  if (!prefs || !device) return <p role="status">{message || "正在读取本机设置…"}</p>;
  const change = (patch: Partial<RelayPreferences>) => {
    setMessage("");
    setPrefs({ ...prefs, ...patch });
  };
  const toggle = (
    title: string,
    key: "reduceMotion" | "pauseHidden" | "enabled",
    hint?: string,
  ) => (
    <Row title={title} hint={hint}>
      <Switch
        aria-label={title}
        checked={prefs[key]}
        onCheckedChange={(v) => change({ [key]: v })}
      />
    </Row>
  );
  const number = (
    title: string,
    key: "attempts" | "percent" | "timeout" | "retries",
    values: number[],
    unit: string,
    hint?: string,
  ) => (
    <Row title={title} hint={hint}>
      <select
        className={selectClass}
        aria-label={title}
        value={prefs[key]}
        disabled={!prefs.enabled && (key === "attempts" || key === "percent")}
        onChange={(e) => change({ [key]: Number(e.target.value) })}
      >
        {[...new Set([...values, prefs[key]])]
          .sort((a, b) => a - b)
          .map((v) => (
            <option value={v} key={v}>
              {v === 0 ? "关闭" : `${v}${unit}`}
            </option>
          ))}
      </select>
    </Row>
  );
  return (
    <section className="space-y-4 text-ui-base">
      <p className="text-foreground-subtle">
        适用于本机所有供应商，包括第三方模型。API 协议和压缩模型在各供应商中单独设置。
      </p>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <h3 className="font-medium">性能与显示</h3>
        <div className={card}>
          <Row
            title="性能模式"
            hint={`本机 ${device.memoryGiB} GiB 内存 · ${device.logicalCpus} 个逻辑处理器。自动模式将使用「${modes[device.recommended]}」。`}
          >
            <select
              className={selectClass}
              aria-label="性能模式"
              value={prefs.mode}
              onChange={(e) => change({ mode: e.target.value as RelayPreferences["mode"] })}
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Row>
          <Row title="GPU 加速" hint="自动模式下，低内存和极简档关闭硬件加速。">
            <select
              className={selectClass}
              aria-label="GPU 加速"
              value={prefs.gpu}
              onChange={(e) => change({ gpu: e.target.value as RelayPreferences["gpu"] })}
            >
              <option value="auto">自动</option>
              <option value="on">开启</option>
              <option value="off">关闭</option>
            </select>
          </Row>
          {toggle("减少动画", "reduceMotion", "低内存和极简档默认减少动画。")}
          {toggle("暂停不可见对话的状态刷新", "pauseHidden", "不影响正在执行的任务和远程会话。")}
        </div>
        <h3 className="font-medium">上下文压缩</h3>
        <div className={card}>
          {toggle("自动压缩", "enabled")}
          {number(
            "提前压缩上限",
            "percent",
            [70, 80, 85, 90],
            "%",
            "按所选模型窗口计算，若输出空间不足则提前触发。",
          )}
          {number("压缩总尝试次数", "attempts", [1, 2, 3, 4, 5], " 次")}
        </div>
        <h3 className="font-medium">网络与重试</h3>
        <div className={card}>
          {number(
            "网络重试次数",
            "retries",
            Array.from({ length: 11 }, (_, i) => i),
            " 次",
          )}
          {number("流式空闲超时", "timeout", [15, 30, 60, 90, 120, 180, 300], " 秒")}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span role="status" className="text-ui-sm text-foreground-subtle">
            {message || "保存后重启客户端，所有设置生效。"}
          </span>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const saved = await service.globalRuntimeSettings(prefs);
                setDevice(saved);
                setPrefs(saved.settings);
                setMessage("已保存，重启客户端后全部生效。");
              } catch {
                setMessage("保存失败，请检查设置文件与写入权限。");
              } finally {
                setBusy(false);
              }
            }}
          >
            保存设置
          </Button>
        </div>
      </fieldset>
      <ReleasePanel />
    </section>
  );
}
