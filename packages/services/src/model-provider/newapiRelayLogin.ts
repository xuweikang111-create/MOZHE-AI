/**
 * New API 中转站账号登录（魔改扩展）。
 *
 * 纯应用内 HTTP 调用，不依赖浏览器 OAuth 深链：
 *   POST {base}/api/user/login      用户名/密码 → session cookie
 *   GET  {base}/api/user/self       cookie + New-Api-User → 额度/分组/用量
 *   GET  {base}/api/token/?p=0&size=100  列出可用 API Token（sk-...）
 *   POST {base}/api/token/          没有可用 Token 时创建无限额度 Token
 *
 * 凭据通过官方 ICredentialService 加密存储；登录成功后把 sk- Token 写入该 Provider 的
 * personal access.apiKey，使后续模型请求走现有 api-key 路径，不改动官方账号体系。
 */
import type { ICredentialService } from "../credential/credential.js";

export interface RelayLoginInput {
  readonly providerId: string;
  readonly serverUrl: string;
  readonly username: string;
  readonly password: string;
  /** 魔改：中转站开启人机验证时，可直接粘贴 API Key（sk-...）登录。 */
  readonly apiKey?: string;
}

export interface RelayAccountStatus {
  readonly providerId: string;
  readonly loggedIn: boolean;
  readonly serverUrl?: string;
  readonly username?: string;
  readonly displayName?: string;
  readonly group?: string;
  /** 剩余额度（New API quota 单位）。 */
  readonly quota?: number;
  readonly usedQuota?: number;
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
  readonly displayName?: string;
  readonly group?: string;
  readonly quota?: number;
  readonly usedQuota?: number;
  readonly requestCount?: number;
  readonly updatedAt: number;
}

export interface RelayLoginController {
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
  readonly id: number;
  readonly name?: string;
  readonly key?: string;
  readonly status?: number;
  readonly remain_quota?: number;
  readonly unlimited_quota?: boolean;
  readonly expired_time?: number;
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
  let pathname = parsed.pathname.replace(/\/+$/u, "");
  if (pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

function extractCookie(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const rawList =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") ? [headers.get("set-cookie") as string] : []);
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
  if (!key) return "";
  return key.startsWith("sk-") ? key : `sk-${key}`;
}

export function createNewApiRelayLogin(deps: {
  readonly credentialService: Pick<ICredentialService, "load" | "save" | "delete">;
  readonly fetchImpl?: FetchLike;
}): RelayLoginController {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const credentials = deps.credentialService;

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
    const response = await fetchImpl(`${serverUrl}/api/user/self`, {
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
    const response = await fetchImpl(`${serverUrl}/api/token/?p=0&size=100`, {
      method: "GET",
      headers: {
        Cookie: cookie,
        "New-Api-User": String(userId),
        Accept: "application/json",
      },
    });
    const data = await parseEnvelope<
      { items?: NewApiTokenItem[] } | NewApiTokenItem[]
    >(response, "读取中转站令牌");
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.items) ? data.items : [];
  }

  async function createToken(
    serverUrl: string,
    cookie: string,
    userId: number,
  ): Promise<NewApiTokenItem> {
    const response = await fetchImpl(`${serverUrl}/api/token/`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "New-Api-User": String(userId),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        name: "zcode-client",
        remain_quota: -1,
        unlimited_quota: true,
        expired_time: -1,
        model_limits_enabled: false,
        model_limits: "",
        allow_ips: "",
        group: "",
      }),
    });
    return parseEnvelope<NewApiTokenItem>(response, "创建中转站令牌");
  }

  async function fetchTokenKey(
    serverUrl: string,
    cookie: string,
    userId: number,
    tokenId: number,
  ): Promise<string> {
    const response = await fetchImpl(`${serverUrl}/api/token/${tokenId}/key`, {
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

  async function resolveUsableToken(
    serverUrl: string,
    cookie: string,
    userId: number,
  ): Promise<{ apiKey: string; tokenId?: number }> {
    const tokens = await listTokens(serverUrl, cookie, userId);
    const usable = tokens.filter(isUsableToken);
    for (const item of usable) {
      let key = tokenKeyOf(item);
      if (!key) key = await fetchTokenKey(serverUrl, cookie, userId, item.id);
      if (key) return { apiKey: key, tokenId: item.id };
    }
    const created = await createToken(serverUrl, cookie, userId);
    const after = await listTokens(serverUrl, cookie, userId);
    const picked =
      after.find((item) => item.id === created?.id) ??
      after.find((item) => isUsableToken(item)) ??
      (created && created.id ? created : undefined);
    if (!picked) throw new Error("无法在中转站创建或找到可用的 API 令牌");
    let key = tokenKeyOf(picked);
    if (!key) key = await fetchTokenKey(serverUrl, cookie, userId, picked.id);
    if (!key) throw new Error("未能从中转站获取 API 令牌密钥");
    return { apiKey: key, tokenId: picked.id };
  }

  return {
    async login(input) {
      const serverUrl = normalizeRelayServerUrl(input.serverUrl);

      // 魔改：API Key 直登（中转站开启人机验证时的可靠方式）。校验 /v1/models。
      const pastedKey = input.apiKey?.trim();
      if (pastedKey) {
        if (!/^sk-/u.test(pastedKey)) throw new Error("API Key 应以 sk- 开头");
        const verify = await fetchImpl(`${serverUrl}/v1/models`, {
          method: "GET",
          headers: { Authorization: `Bearer ${pastedKey}`, Accept: "application/json" },
        });
        if (!verify.ok) {
          throw new Error(`API Key 校验失败（HTTP ${verify.status}）`);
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

      const loginResponse = await fetchImpl(`${serverUrl}/api/user/login`, {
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
      const { apiKey, tokenId } = await resolveUsableToken(serverUrl, cookie, userId);
      const record: RelayCredentialRecord = {
        mode: "account",
        serverUrl,
        username,
        userId,
        cookie,
        apiKey,
        tokenId,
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
      const response = await fetchImpl(`${record.serverUrl}/v1/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${record.apiKey}`, Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`获取中转站模型失败（HTTP ${response.status}）`);
      }
      const json = (await response.json()) as { data?: Array<{ id?: string }> } | undefined;
      const ids = (json?.data ?? [])
        .map((item) => item?.id?.trim() ?? "")
        .filter((id): id is string => Boolean(id))
        // 过滤掉图片/视频/向量/重排等非对话模型，避免模型列表被无关项淹没。
        .filter((id) => !/(image|midjourney|seedance|rerank|embedding)/iu.test(id));
      return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
    },

    async status(providerId) {
      const record = await readRecord(providerId);
      if (!record) return { providerId, loggedIn: false };
      if (record.mode === "api-key") {
        return {
          providerId,
          loggedIn: true,
          serverUrl: record.serverUrl,
          username: record.username ?? "API Key",
          displayName: record.displayName ?? "API Key 登录",
          updatedAt: record.updatedAt,
        };
      }
      if (!record.cookie || record.userId === undefined) {
        return { providerId, loggedIn: false };
      }
      try {
        const self = await fetchSelf(record.serverUrl, record.cookie, record.userId);
        const updated: RelayCredentialRecord = {
          ...record,
          displayName: self.display_name ?? record.displayName,
          group: self.group ?? record.group,
          quota: self.quota ?? record.quota,
          usedQuota: self.used_quota ?? record.usedQuota,
          requestCount: self.request_count ?? record.requestCount,
          updatedAt: Date.now(),
        };
        await credentials.save(relayCredentialKey(providerId), JSON.stringify(updated));
        return {
          providerId,
          loggedIn: true,
          serverUrl: updated.serverUrl,
          username: updated.username,
          displayName: updated.displayName,
          group: updated.group,
          quota: updated.quota,
          usedQuota: updated.usedQuota,
          requestCount: updated.requestCount,
          updatedAt: updated.updatedAt,
        };
      } catch (error) {
        return {
          providerId,
          loggedIn: true,
          serverUrl: record.serverUrl,
          username: record.username,
          displayName: record.displayName,
          group: record.group,
          quota: record.quota,
          usedQuota: record.usedQuota,
          requestCount: record.requestCount,
          updatedAt: record.updatedAt,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
