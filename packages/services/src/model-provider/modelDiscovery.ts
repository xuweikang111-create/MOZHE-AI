import { setTimeout as delay } from "node:timers/promises";
import { publicProviderFetch, validateProviderUrl } from "./relayHttp.js";

export interface CatalogConnection {
  providerId: string;
  baseUrl: string;
  type: string;
  apiKey: string;
}

const maxBytes = 2 * 1024 * 1024;
const transient = new Set([408, 429, 500, 502, 503, 504]);

// 重试仅用于只读目录、状态查询；不重放登录、对话或已经开始输出的流。
export async function getWithBackoff(
  send: () => Promise<Response>,
  signal: AbortSignal,
  retries = 2,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let wait = 350 * 2 ** attempt + Math.floor(Math.random() * 250);
    let response: Response;
    try {
      response = await send();
    } catch (error) {
      signal.throwIfAborted();
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (
        attempt >= retries ||
        !code ||
        !/^(ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)$/.test(code)
      )
        throw error;
      await delay(wait, undefined, { signal });
      continue;
    }
    if (!transient.has(response.status) || attempt >= retries) return response;
    const retry = response.headers.get("retry-after");
    if (retry) {
      const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      if (ms > 5000) return response;
      if (Number.isFinite(ms)) wait = Math.max(wait, ms);
    }
    await response.body?.cancel().catch(() => undefined);
    await delay(wait, undefined, { signal });
  }
}

async function catalogJson(response: Response) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const hint =
      response.status === 401 || response.status === 403
        ? "请核对密钥与分组权限"
        : response.status === 404
          ? "未提供模型目录，可手动添加"
          : response.status === 429
            ? "请求过于频繁，稍后再试"
            : "请稍后重试";
    throw new Error(`HTTP ${response.status} · ${hint}`);
  }
  if (!response.body) throw new Error("模型目录为空");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("模型目录超过 2 MiB，请手动添加模型");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      data?: unknown;
      models?: unknown;
      has_more?: boolean;
      nextPageToken?: string;
    };
  } catch {
    throw new Error("供应商未返回 JSON 模型目录，请核对 Base URL 和协议");
  }
}

export function createModelDiscovery(fetcher = publicProviderFetch) {
  const pending = new Map<string, { connection: CatalogConnection; promise: Promise<string[]> }>();
  return async function discover(input: CatalogConnection) {
    const current = pending.get(input.providerId);
    if (
      current &&
      current.connection.apiKey === input.apiKey &&
      current.connection.baseUrl === input.baseUrl &&
      current.connection.type === input.type
    )
      return current.promise;
    const promise = load(input, fetcher);
    pending.set(input.providerId, { connection: input, promise });
    try {
      return await promise;
    } finally {
      if (pending.get(input.providerId)?.promise === promise) pending.delete(input.providerId);
    }
  };
}

async function load(
  input: CatalogConnection,
  fetcher: typeof publicProviderFetch,
): Promise<string[]> {
  const google = input.type === "google-generative-ai" || input.type === "google-interactions";
  const anthropic = input.type === "anthropic-messages";
  if (
    !google &&
    !anthropic &&
    !["openai-chat-completions", "openai-responses"].includes(input.type)
  )
    throw new Error("当前协议不支持发现模型");
  if (!input.apiKey.trim() || input.apiKey.includes("*") || /[\r\n]/.test(input.apiKey))
    throw new Error("请先保存有效的 API Key");
  const url = new URL(input.baseUrl);
  validateProviderUrl(url);
  if (url.protocol !== "https:") throw new Error("为保护 API Key，自动获取需使用 HTTPS");
  const prefix = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/(?:chat\/completions|messages|responses|models|interactions)$/, "");
  url.pathname = `${prefix || (google ? "/v1beta" : "/v1")}/models`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (google) headers["x-goog-api-key"] = input.apiKey;
  else if (anthropic) {
    headers["x-api-key"] = input.apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else headers.Authorization = `Bearer ${input.apiKey}`;
  const signal = AbortSignal.timeout(20_000);
  const ids = new Set<string>();
  for (let page = 0; page < 20; page++) {
    let response: Response;
    try {
      response = await getWithBackoff(
        () => fetcher(url.href, { headers, method: "GET", redirect: "error", signal }),
        signal,
      );
    } catch {
      throw new Error(
        signal.aborted ? "连接超时，请稍后刷新" : "无法连接供应商，请检查网络、地址和证书",
      );
    }
    const body = await catalogJson(response);
    const rows = body?.data ?? body?.models;
    if (!Array.isArray(rows)) throw new Error("未识别到模型目录，可手动添加模型");
    let last = "";
    for (const row of rows) {
      const raw = typeof row === "string" ? row : (row?.id ?? row?.name);
      if (typeof raw !== "string") continue;
      const id = google ? raw.trim().replace(/^models\//, "") : raw.trim();
      if (!id || id.length > 512 || /[\x00-\x1f\x7f]/.test(id) || id.includes(input.apiKey))
        continue;
      last = id;
      if (
        google &&
        Array.isArray(row.supportedGenerationMethods) &&
        !row.supportedGenerationMethods.includes("generateContent")
      )
        continue;
      if (!/(?:^|[-_/])(embedding[s]?|rerank|tts|whisper|dall-e|image)(?:[-_/]|$)/i.test(id))
        ids.add(id);
      if (ids.size > 5000) throw new Error("模型目录过大，请改用手动添加");
    }
    const cursor = google ? body.nextPageToken : anthropic && body.has_more ? last : undefined;
    if (!cursor) return [...ids].sort((a, b) => a.localeCompare(b));
    const param = google ? "pageToken" : "after_id";
    if (
      typeof cursor !== "string" ||
      cursor.length > 2048 ||
      cursor === url.searchParams.get(param)
    )
      break;
    url.searchParams.set(param, cursor);
  }
  throw new Error("供应商目录分页异常，请改用手动添加");
}
