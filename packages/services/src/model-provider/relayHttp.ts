import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, fetch as request } from "undici";

const blocked = new BlockList();
for (const cidr of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
]) {
  const [address, bits] = cidr.split("/") as [string, string];
  blocked.addSubnet(address, Number(bits), address.includes(":") ? "ipv6" : "ipv4");
}

export function publicRelayAddress(address: string): boolean {
  if (isIP(address) === 4) return !blocked.check(address, "ipv4");
  return (
    isIP(address) === 6 && /^[23][a-f0-9]{3}:/i.test(address) && !blocked.check(address, "ipv6")
  );
}

// 站点登录只允许本站，其他 OpenAI 兼容端点仍走普通第三方供应商。
export function checkRelayUrl(url: URL) {
  if (url.origin !== "https://api.mozhe.world" || url.username || url.password || url.hash) {
    throw new Error("MOZHE AI 登录仅支持 https://api.mozhe.world，其他站点请添加第三方供应商");
  }
}

// 校验与建立连接使用同一次 DNS 解析；不把凭据转发到重定向地址。
const dispatcher = new Agent({
  connections: 4,
  keepAliveTimeout: 10_000,
  keepAliveMaxTimeout: 30_000,
  connect: {
    timeout: 8_000,
    lookup(host, options, done) {
      lookup(host, { ...options, all: true }, (error, addresses) => {
        if (error) return done(error, "", 0);
        const first = addresses[0];
        if (!first || !addresses.every(({ address }) => publicRelayAddress(address))) {
          return done(new Error("无法连接非公网中转站地址"), "", 0);
        }
        if (options.all) return done(null, addresses);
        done(null, first.address, first.family);
      });
    },
  },
});

export function relayFetch(url: string, init: RequestInit): Promise<Response> {
  checkRelayUrl(new URL(url));
  return publicProviderFetch(url, init);
}

export function validateProviderUrl(url: URL) {
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !host ||
    (isIP(host)
      ? !publicRelayAddress(host)
      : !host.includes(".") ||
        /(^|\.)(localhost|local|internal|home|invalid|test|onion|arpa)$/.test(host))
  ) {
    throw new Error("请填写不含凭据、参数和片段的公网 HTTP(S) 地址");
  }
}

export function publicProviderFetch(url: string, init: RequestInit): Promise<Response> {
  const target = new URL(url);
  // 分页或账单查询参数由调用方构造，不接受 Base URL 自带的查询串。
  target.search = "";
  validateProviderUrl(target);
  return request(url, {
    ...(init as Parameters<typeof request>[1]),
    dispatcher,
    redirect: init.redirect === "manual" ? "manual" : "error",
  }) as unknown as Promise<Response>;
}
