/**
 * New API 中转站账号登录（魔改扩展）。
 *
 * 纯应用内 HTTP 调用，不依赖浏览器 OAuth 深链：
 *   POST {base}/api/user/login      用户名/密码 → session cookie
 *   GET  {base}/api/user/self       cookie + New-Api-User → 额度/分组/用量
 *   GET  {base}/api/token/?p=0&size=100  列出可用 API Token（sk-...）
 *   GET  {base}/api/status          公开站点配置（额度单位/货币符号/汇率）
 *   GET  {base}/v1/dashboard/billing/subscription|usage  API Key 模式余额
 *
 * 凭据通过官方 ICredentialService 加密存储；登录成功后把 sk- Token 写入该 Provider 的
 * personal access.apiKey，使后续模型请求走现有 api-key 路径，不改动官方账号体系。
 */
import type { ICredentialService } from "../credential/credential.js";
import { checkRelayUrl, relayFetch } from "./relayHttp.js";
import { createModelDiscovery, getWithBackoff } from "./modelDiscovery.js";
import { relayPreferences } from "./relayPreferences.js";

export type RelayTokenChoice = { id: number; name: string; group: string };

export interface RelayLoginInput {
  readonly providerId: string;
  readonly serverUrl: string;
  readonly username: string;
  readonly password: string;
  /** 魔改：中转站开启人机验证时，可直接粘贴 API Key（sk-...）登录。 */
  readonly apiKey?: string;
  readonly tokenId?: number;
  readonly groupName?: string;
}

export interface RelayAccountStatus {
  readonly mode?: "account" | "api-key";
  readonly unlimited?: boolean;
  readonly tokenGroup?: string;
  readonly choices?: RelayTokenChoice[];
  readonly providerId: string;
  readonly loggedIn: boolean;
  readonly serverUrl?: string;
  readonly username?: string;
  readonly displayName?: string;
  readonly group?: string;
  /** 剩余额度（New API quota 单位）。 */
  readonly quota?: number;
  readonly usedQuota?: number;
  /** 魔改：按站点货币换算后的剩余余额与已用金额。 */
  readonly balance?: number;
  readonly usedAmount?: number;
  readonly currencySymbol?: string;
  readonly requestCount?: number;
  readonly updatedAt?: number;
  readonly error?: string;
}

export interface RelayLoginResult {
  readonly status: RelayAccountStatus;
  readonly apiKey: string;
}

export interface RelayCredentialRecord {
  readonly mode?: "account" | "api-key";
  readonly serverUrl: string;
  readonly username?: string;
  readonly userId?: number;
  readonly cookie?: string;
  readonly apiKey: string;
  readonly tokenId?: number;
  readonly tokenGroup?: string;
  readonly displayName?: string;
  readonly group?: string;
  readonly quota?: number;
  readonly usedQuota?: number;
  readonly requestCount?: number;
  readonly updatedAt: number;
}

export interface RelayLoginController {
  preferences: typeof relayPreferences;
  discover: ReturnType<typeof createModelDiscovery>;
  login(input: RelayLoginInput): Promise<RelayLoginResult>;
  logout(providerId: string): Promise<void>;
  status(providerId: string): Promise<RelayAccountStatus>;
  /** 魔改：登录后按需拉取中转站模型列表（/v1/models），供「获取模型」按钮使用。 */
  listModels(providerId: string): Promise<string[]>;
}

type FetchLike = typeof fetch;

interface NewApiEnvelope<T> {
  readonly success?: boolean;
  readonly message?: string;
  readonly data?: T;
}

interface NewApiUserSelf {
  readonly id: number;
  readonly username?: string;
  readonly display_name?: string;
  readonly group?: string;
  readonly quota?: number;
  readonly used_quota?: number;
  readonly request_count?: number;
}

interface NewApiTokenItem {
  readonly group?: string;
  readonly id: number;
  readonly name?: string;
  readonly key?: string;
  readonly status?: number;
  readonly remain_quota?: number;
  readonly unlimited_quota?: boolean;
  readonly expired_time?: number;
}

export interface RelaySiteConfig {
  readonly quotaPerUnit: number;
  readonly exchangeRate: number;
  readonly currencySymbol: string;
}

const DEFAULT_SITE_CONFIG: RelaySiteConfig = {
  quotaPerUnit: 500000,
  exchangeRate: 1,
  currencySymbol: "¥",
};

const RELAY_REQUEST_TIMEOUT_MS = 15_000;
const SITE_CONFIG_CACHE_MS = 10 * 60_000;
const siteConfigCache = new Map<string, { at: number; config: RelaySiteConfig }>();

export function relayQuotaToAmount(quota: number, site: RelaySiteConfig): number {
  if (!Number.isFinite(quota)) return 0;
  return (quota / site.quotaPerUnit) * site.exchangeRate;
}

export function relayCredentialKey(providerId: string): string {
  return `relay:account:${providerId}`;
}

/** 规范化中转站地址：允许用户填 https://api.mozhe.world 或 .../v1，统一为 origin(+路径前缀)。 */
export function normalizeRelayServerUrl(input: string): string {
  let value = input.trim();
  if (!value) throw new Error("中转站地址不能为空");
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("中转站地址格式不正确");
  }
  checkRelayUrl(parsed);
  if (parsed.search || !/^\/(?:v1\/?)?$/u.test(parsed.pathname))
    throw new Error("请填写站点根地址");
  let pathname = parsed.pathname.replace(/\/+$/u, "");
  if (pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

function extractCookie(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const rawList =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : headers.get("set-cookie")
        ? [headers.get("set-cookie") as string]
        : [];
  const cookies = rawList
    .map((raw) => raw.split(";")[0]?.trim())
    .filter((part): part is string => Boolean(part));
  if (cookies.length === 0) throw new Error("中转站登录未返回会话 Cookie");
  return cookies.join("; ");
}

async function parseEnvelope<T>(response: Response, action: string): Promise<T> {
  const text = await response.text();
  let json: NewApiEnvelope<T> | undefined;
  try {
    json = JSON.parse(text) as NewApiEnvelope<T>;
  } catch {
    // 非 JSON 响应
  }
  if (!response.ok) {
    throw new Error(json?.message?.trim() || `${action}失败（HTTP ${response.status}）`);
  }
  if (json && json.success === false) {
    throw new Error(json.message?.trim() || `${action}失败`);
  }
  if (!json) throw new Error(`${action}返回了无法解析的内容`);
  return json.data as T;
}

function tokenKeyOf(item: NewApiTokenItem): string {
  const key = item.key?.trim() ?? "";
  if (!key || key.includes("*")) return "";
  return key.startsWith("sk-") ? key : `sk-${key}`;
}

export function createNewApiRelayLogin(deps: {
  readonly credentialService: Pick<ICredentialService, "load" | "save" | "delete">;
  readonly fetchImpl?: FetchLike;
}): RelayLoginController {
  const fetchImpl = deps.fetchImpl ?? relayFetch;
  const credentials = deps.credentialService;

  function request(url: string, init: RequestInit = {}): Promise<Response> {
    checkRelayUrl(new URL(url));
    const signal = init.signal ?? AbortSignal.timeout(RELAY_REQUEST_TIMEOUT_MS);
    const send = () => fetchImpl(url, { ...init, redirect: "error", signal });
    return init.method === "GET" ? getWithBackoff(send, signal, 1) : send();
  }

  async function readSiteConfig(serverUrl: string): Promise<RelaySiteConfig> {
    const cached = siteConfigCache.get(serverUrl);
    if (cached && Date.now() - cached.at < SITE_CONFIG_CACHE_MS) return cached.config;
    try {
      const response = await request(`${serverUrl}/api/status`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = (await response.json()) as {
        data?: {
          quota_per_unit?: number;
          custom_currency_exchange_rate?: number;
          custom_currency_symbol?: string;
        };
      };
      const data = json?.data ?? {};
      const quotaPerUnit =
        typeof data.quota_per_unit === "number" && data.quota_per_unit > 0
          ? data.quota_per_unit
          : DEFAULT_SITE_CONFIG.quotaPerUnit;
      const exchangeRate =
        typeof data.custom_currency_exchange_rate === "number" &&
        data.custom_currency_exchange_rate > 0
          ? data.custom_currency_exchange_rate
          : DEFAULT_SITE_CONFIG.exchangeRate;
      const currencySymbol =
        typeof data.custom_currency_symbol === "string" && data.custom_currency_symbol.trim()
          ? data.custom_currency_symbol.trim()
          : DEFAULT_SITE_CONFIG.currencySymbol;
      const config = { quotaPerUnit, exchangeRate, currencySymbol };
      siteConfigCache.set(serverUrl, { at: Date.now(), config });
      return config;
    } catch {
      return DEFAULT_SITE_CONFIG;
    }
  }

  async function fetchApiKeyBalance(
    serverUrl: string,
    apiKey: string,
  ): Promise<{
    balance?: number;
    usedAmount?: number;
    unlimited?: boolean;
    site: RelaySiteConfig;
  }> {
    const site = await readSiteConfig(serverUrl);
    try {
      const token = await request(`${serverUrl}/api/usage/token/`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      }).catch(() => undefined);
      if (token?.ok) {
        const envelope = (await token.json().catch(() => null)) as NewApiEnvelope<{
          unlimited_quota?: boolean;
          total_available: number;
          total_used: number;
        }> | null;
        const data = envelope?.success === false ? undefined : envelope?.data;
        if (data && (data.unlimited_quota === true || Number.isFinite(data.total_available))) {
          return {
            site,
            unlimited: data.unlimited_quota === true,
            balance: data.unlimited_quota
              ? undefined
              : relayQuotaToAmount(data.total_available, site),
            usedAmount: Number.isFinite(data.total_used)
              ? relayQuotaToAmount(data.total_used, site)
              : undefined,
          };
        }
      }
      const subscription = await request(`${serverUrl}/v1/dashboard/billing/subscription`, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      });
      if (!subscription.ok) return { site };
      const sub = (await subscription.json()) as { hard_limit_usd?: number };
      const limit = typeof sub?.hard_limit_usd === "number" ? sub.hard_limit_usd : undefined;
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
      let usedAmount: number | undefined;
      try {
        const usage = await request(
          `${serverUrl}/v1/dashboard/billing/usage?start_date=${start}&end_date=${end}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
          },
        );
        if (usage.ok) {
          const u = (await usage.json()) as { total_usage?: number };
          if (typeof u?.total_usage === "number") {
            usedAmount = (u.total_usage / 100) * site.exchangeRate;
          }
        }
      } catch {
        // 用量查询失败不影响余额展示。
      }
      return {
        site,
        balance:
          limit !== undefined && usedAmount !== undefined && limit < 100_000_000
            ? Math.max(0, limit * site.exchangeRate - usedAmount)
            : undefined,
        usedAmount,
      };
    } catch {
      return { site };
    }
  }

  async function readRecord(providerId: string): Promise<RelayCredentialRecord | null> {
    const raw = await credentials.load(relayCredentialKey(providerId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as RelayCredentialRecord;
      if (!parsed.serverUrl || !parsed.apiKey) return null;
      if (parsed.mode !== "api-key" && !parsed.cookie) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async function fetchSelf(
    serverUrl: string,
    cookie: string,
    userId: number,
  ): Promise<NewApiUserSelf> {
    const response = await request(`${serverUrl}/api/user/self`, {
      method: "GET",
      headers: {
        Cookie: cookie,
        "New-Api-User": String(userId),
        Accept: "application/json",
      },
    });
    return parseEnvelope<NewApiUserSelf>(response, "获取中转站账号信息");
  }

  async function listTokens(
    serverUrl: string,
    cookie: string,
    userId: number,
  ): Promise<NewApiTokenItem[]> {
    const response = await request(`${serverUrl}/api/token/?p=0&size=100`, {
      method: "GET",
      headers: {
        Cookie: cookie,
        "New-Api-User": String(userId),
        Accept: "application/json",
      },
    });
    const data = await parseEnvelope<{ items?: NewApiTokenItem[] } | NewApiTokenItem[]>(
      response,
      "读取中转站令牌",
    );
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.items) ? data.items : [];
  }

  async function fetchTokenKey(
    serverUrl: string,
    cookie: string,
    userId: number,
    tokenId: number,
  ): Promise<string> {
    const response = await request(`${serverUrl}/api/token/${tokenId}/key`, {
      method: "GET",
      headers: {
        Cookie: cookie,
        "New-Api-User": String(userId),
        Accept: "application/json",
      },
    });
    if (!response.ok) return "";
    try {
      const data = await parseEnvelope<{ key?: string }>(response, "读取令牌密钥");
      const key = data?.key?.trim() ?? "";
      return key ? (key.startsWith("sk-") ? key : `sk-${key}`) : "";
    } catch {
      return "";
    }
  }

  function isUsableToken(item: NewApiTokenItem): boolean {
    if (item.status !== undefined && item.status !== 1) return false;
    if (item.expired_time !== undefined && item.expired_time !== -1) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (item.expired_time > 0 && item.expired_time < nowSec) return false;
    }
    if (item.unlimited_quota) return true;
    return (item.remain_quota ?? 0) > 0;
  }

  return {
    preferences: relayPreferences,
    discover: createModelDiscovery(deps.fetchImpl),
    async login(input) {
      const serverUrl = normalizeRelayServerUrl(input.serverUrl);

      // 魔改：API Key 直登（中转站开启人机验证时的可靠方式）。校验 /v1/models。
      const pastedKey = input.apiKey?.trim();
      if (pastedKey) {
        if (!/^sk-[A-Za-z0-9_-]{8,}$/u.test(pastedKey) || pastedKey.includes("*")) {
          throw new Error("API Key 格式不正确，请从站点控制台复制完整的 sk- 令牌");
        }
        const verify = await request(`${serverUrl}/v1/models`, {
          method: "GET",
          headers: { Authorization: `Bearer ${pastedKey}`, Accept: "application/json" },
        });
        if (!verify.ok) {
          throw new Error(`API Key 校验失败（HTTP ${verify.status}）`);
        }
        let verifyJson: { data?: unknown } | undefined;
        try {
          verifyJson = (await verify.json()) as { data?: unknown };
        } catch {
          throw new Error("API Key 校验失败：/v1/models 返回的不是有效 JSON");
        }
        if (!Array.isArray(verifyJson?.data)) {
          throw new Error("API Key 校验失败：/v1/models 未返回模型列表");
        }
        const record: RelayCredentialRecord = {
          mode: "api-key",
          serverUrl,
          username: "API Key",
          apiKey: pastedKey,
          displayName: "API Key 登录",
          updatedAt: Date.now(),
        };
        await credentials.save(relayCredentialKey(input.providerId), JSON.stringify(record));
        return {
          apiKey: pastedKey,
          status: {
            providerId: input.providerId,
            loggedIn: true,
            serverUrl,
            username: "API Key",
            displayName: "API Key 登录",
            updatedAt: record.updatedAt,
          },
        };
      }

      const username = input.username.trim();
      if (!username) throw new Error("用户名不能为空");
      if (!input.password) throw new Error("密码不能为空");

      const loginResponse = await request(`${serverUrl}/api/user/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username, password: input.password }),
      });
      let loginEnvelope: NewApiEnvelope<{ id?: number; username?: string }> | undefined;
      try {
        loginEnvelope = JSON.parse(await loginResponse.clone().text()) as NewApiEnvelope<{
          id?: number;
          username?: string;
        }>;
      } catch {
        // 非 JSON，交给 parseEnvelope 抛错
      }
      if (
        loginEnvelope?.success === false &&
        /人机验证|captcha|turnstile|verification/iu.test(loginEnvelope.message ?? "")
      ) {
        throw new Error(
          "该中转站开启了人机验证，无法用密码直接登录；请改用「API Key 登录」（在站点控制台复制 sk- 令牌）",
        );
      }
      const loginData = await parseEnvelope<{ id?: number; username?: string }>(
        loginResponse,
        "登录中转站",
      );
      const userId = Number(loginData?.id);
      if (!Number.isFinite(userId) || userId <= 0) throw new Error("中转站登录响应缺少用户 ID");
      const cookie = extractCookie(loginResponse);

      const self = await fetchSelf(serverUrl, cookie, userId);
      const tokens = (await listTokens(serverUrl, cookie, userId)).filter(isUsableToken);
      if (!tokens.length)
        throw new Error("没有可用令牌。请在控制台选择分组并创建令牌，或使用 API Key 登录。");
      if (input.tokenId === undefined && tokens.length > 1) {
        return {
          apiKey: "",
          status: {
            providerId: input.providerId,
            loggedIn: false,
            choices: tokens.map(({ id, name, group }) => ({
              id,
              name: name || String(id),
              group: group || self.group || "默认",
            })),
          },
        };
      }
      const selected =
        input.tokenId === undefined ? tokens[0] : tokens.find((t) => t.id === input.tokenId);
      if (!selected) throw new Error("所选令牌不可用，请重新登录");
      const tokenId = selected.id;
      const apiKey =
        tokenKeyOf(selected) || (await fetchTokenKey(serverUrl, cookie, userId, tokenId));
      if (!apiKey || apiKey.includes("*")) throw new Error("无法获取令牌，请使用 API Key 登录");
      const site = await readSiteConfig(serverUrl);
      const balance = self.quota !== undefined ? relayQuotaToAmount(self.quota, site) : undefined;
      const usedAmount =
        self.used_quota !== undefined ? relayQuotaToAmount(self.used_quota, site) : undefined;
      const record: RelayCredentialRecord = {
        mode: "account",
        serverUrl,
        username,
        userId,
        cookie,
        apiKey,
        tokenId,
        tokenGroup: selected.group || self.group,
        displayName: self.display_name ?? self.username ?? username,
        group: self.group,
        quota: self.quota,
        usedQuota: self.used_quota,
        requestCount: self.request_count,
        updatedAt: Date.now(),
      };
      await credentials.save(relayCredentialKey(input.providerId), JSON.stringify(record));
      return {
        apiKey,
        status: {
          providerId: input.providerId,
          loggedIn: true,
          serverUrl,
          username,
          displayName: record.displayName,
          group: record.group,
          quota: record.quota,
          usedQuota: record.usedQuota,
          balance,
          usedAmount,
          currencySymbol: site.currencySymbol,
          requestCount: record.requestCount,
          updatedAt: record.updatedAt,
        },
      };
    },

    async logout(providerId) {
      await credentials.delete(relayCredentialKey(providerId));
    },

    async listModels(providerId) {
      const record = await readRecord(providerId);
      if (!record) throw new Error("尚未登录中转站，请先登录账号");
      const response = await request(`${record.serverUrl}/v1/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${record.apiKey}`, Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`获取中转站模型失败（HTTP ${response.status}）`);
      }
      const json = (await response.json()) as
        | { data?: Array<{ id?: string; supported_endpoint_types?: string[] }> }
        | undefined;
      if (!Array.isArray(json?.data)) {
        throw new Error("获取中转站模型失败：/v1/models 未返回模型列表");
      }
      const protocols: ReturnType<typeof relayPreferences>["protocols"] = Object.create(null);
      for (const item of json.data) {
        const types = item?.supported_endpoint_types;
        if (typeof item?.id !== "string" || !Array.isArray(types)) continue;
        const anthropic = types.some((t) =>
          ["anthropic", "anthropic-messages", "claude"].includes(t),
        );
        const chat = types.some((t) => ["openai", "openai-chat-completions", "chat"].includes(t));
        if (anthropic !== chat)
          protocols[item.id.trim()] = anthropic ? "anthropic-messages" : "openai-chat-completions";
      }
      if (!deps.fetchImpl) relayPreferences(providerId, { protocols });
      const ids = json.data
        .map((item) => (typeof item?.id === "string" ? item.id.trim() : ""))
        .filter((id): id is string => Boolean(id))
        // 过滤掉图片/视频/向量/重排等非对话模型，避免模型列表被无关项淹没。
        .filter((id) => !/(image|midjourney|seedance|rerank|embedding)/iu.test(id));
      return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
    },

    async status(providerId) {
      const record = await readRecord(providerId);
      if (!record) return { providerId, loggedIn: false };
      if (record.mode === "api-key") {
        const billing = await fetchApiKeyBalance(record.serverUrl, record.apiKey);
        return {
          providerId,
          loggedIn: true,
          serverUrl: record.serverUrl,
          username: record.username ?? "API Key",
          displayName: record.displayName ?? "API Key 登录",
          mode: "api-key",
          unlimited: billing.unlimited,
          balance: billing.balance,
          usedAmount: billing.usedAmount,
          currencySymbol: billing.site.currencySymbol,
          updatedAt: record.updatedAt,
        };
      }
      if (!record.cookie || record.userId === undefined) {
        return { providerId, loggedIn: false };
      }
      try {
        const self = await fetchSelf(record.serverUrl, record.cookie, record.userId);
        const site = await readSiteConfig(record.serverUrl);
        const quota = self.quota ?? record.quota;
        const usedQuota = self.used_quota ?? record.usedQuota;
        const updated: RelayCredentialRecord = {
          ...record,
          displayName: self.display_name ?? record.displayName,
          group: self.group ?? record.group,
          quota,
          usedQuota,
          requestCount: self.request_count ?? record.requestCount,
          updatedAt: Date.now(),
        };
        // 刷新不重写凭据：退出或换组后，旧请求不能把已删除的登录状态写回来。
        return {
          providerId,
          loggedIn: true,
          serverUrl: updated.serverUrl,
          username: updated.username,
          displayName: updated.displayName,
          group: updated.group,
          mode: "account",
          tokenGroup: record.tokenGroup,
          quota,
          usedQuota,
          balance: quota !== undefined ? relayQuotaToAmount(quota, site) : undefined,
          usedAmount: usedQuota !== undefined ? relayQuotaToAmount(usedQuota, site) : undefined,
          currencySymbol: site.currencySymbol,
          requestCount: updated.requestCount,
          updatedAt: updated.updatedAt,
        };
      } catch (error) {
        const site = await readSiteConfig(record.serverUrl);
        return {
          providerId,
          loggedIn: true,
          serverUrl: record.serverUrl,
          username: record.username,
          displayName: record.displayName,
          group: record.group,
          mode: "account",
          tokenGroup: record.tokenGroup,
          quota: record.quota,
          usedQuota: record.usedQuota,
          balance: record.quota !== undefined ? relayQuotaToAmount(record.quota, site) : undefined,
          usedAmount:
            record.usedQuota !== undefined ? relayQuotaToAmount(record.usedQuota, site) : undefined,
          currencySymbol: site.currencySymbol,
          requestCount: record.requestCount,
          updatedAt: record.updatedAt,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
