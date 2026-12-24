import { createHash, randomUUID } from "node:crypto";
import { link, open, rm } from "node:fs/promises";
import { join } from "node:path";

export const currentRelease = "v4.2.0-r4";
const repo = "xuweikang111-create/MOZHE-AI";
const api = `https://api.github.com/repos/${repo}/releases`;
const headers = { "User-Agent": "MOZHE-AI-Desktop", Accept: "application/vnd.github+json" };
type Fetcher = (url: string, options: RequestInit) => Promise<Response>;
type Asset = { id: number; name: string; size: number; digest: string; kind: "setup" | "portable" };

function parts(tag: string) {
  const match = tag.match(/^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-r(\d{1,6}))?$/);
  if (!match) throw new Error("仓库版本格式不受支持");
  return match.slice(1).map((part) => Number(part ?? 0));
}
export function newerRelease(tag: string, installed = currentRelease) {
  const next = parts(tag),
    current = parts(installed);
  for (const [index, value] of next.entries()) {
    if (value !== current[index]) return value > current[index]!;
  }
  return false;
}

export async function latestRelease(fetcher: Fetcher) {
  const res = await fetcher(`${api}/latest`, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`检查更新失败（HTTP ${res.status}）`);
  const info = (await res.json()) as {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    body?: string;
    assets: Asset[];
  };
  const tag = info.tag_name;
  if (info.draft !== false || info.prerelease !== false || typeof tag !== "string" || !Array.isArray(info.assets))
    throw new Error("仓库没有可用的正式版本");
  const available = newerRelease(tag);
  const assets: Asset[] = [];
  for (const kind of ["setup", "portable"] as const) {
    const name = `ZCode-MOZHE-${tag.slice(1)}-win-x64-${kind === "setup" ? "setup.exe" : "portable.zip"}`;
    const item = info.assets.find((a) => a.name === name);
    if (
      !item ||
      !Number.isSafeInteger(item.id) ||
      item.id < 1 ||
      !Number.isSafeInteger(item.size) ||
      item.size <= 0 ||
      item.size > 1024 ** 3 ||
      !/^sha256:[0-9a-f]{64}$/i.test(item.digest)
    )
      continue;
    assets.push({ kind, name, size: item.size, digest: item.digest.toLowerCase(), id: item.id });
  }
  if (available && !assets.length) throw new Error("新版本还没有带校验值的 Windows 文件");
  return {
    tag,
    current: currentRelease,
    available,
    notes: typeof info.body === "string" ? info.body.slice(0, 3000) : "",
    assets,
  };
}

// 不接收渲染进程提供的 URL、路径或摘要。只保存经校验的发布文件，不执行它。
export async function saveRelease(fetcher: Fetcher, asset: Asset, directory: string) {
  const signal = AbortSignal.timeout(15 * 60_000);
  let res = await fetcher(`${api}/assets/${asset.id}`, {
    headers: { ...headers, Accept: "application/octet-stream" },
    redirect: "manual",
    signal,
  });
  if (res.status === 302) {
    await res.body?.cancel();
    const url = new URL(res.headers.get("location") ?? "");
    if (
      url.origin !== "https://release-assets.githubusercontent.com" ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/github-production-release-asset/")
    )
      throw new Error("下载来源异常");
    res = await fetcher(url.href, { redirect: "error", signal });
  }
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel();
    throw new Error(`下载失败（HTTP ${res.status}）`);
  }
  const temp = join(directory, `.mozhe-${randomUUID()}.part`);
  const target = join(directory, asset.name);
  const digest = createHash("sha256");
  const reader = res.body.getReader();
  let size = 0;
  const file = await open(temp, "wx", 0o600).catch(async (error) => {
    await reader.cancel().catch(() => undefined);
    throw error;
  });
  try {
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.length;
        if (size > asset.size) throw new Error("下载大小异常");
        digest.update(chunk.value);
        await file.writeFile(chunk.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      await file.close();
    }
    if (size !== asset.size || `sha256:${digest.digest("hex")}` !== asset.digest)
      throw new Error("文件校验失败，请重新下载");
    // 同卷原子创建，绝不替换已有下载。
    await link(temp, target);
    return target;
  } finally {
    await rm(temp, { force: true });
  }
}
