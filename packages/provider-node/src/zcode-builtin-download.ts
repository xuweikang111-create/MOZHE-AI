import type { ZCodeJwtTokenResolver } from "@zcode/shared";
import type { ZCodeBuiltinRelease } from "./zcode-builtin-release.js";

export interface ZCodeBuiltinDownloadOptions {
  readonly endpointOrigin: string;
  readonly appVersion: string;
  readonly platform: string;
  readonly request: (url: string | URL, init: RequestInit) => Promise<Response>;
  readonly signal?: AbortSignal;
  readonly resolveZcodeJwtToken?: ZCodeJwtTokenResolver;
  readonly reuseUrl?: string;
}

export type ZCodeBuiltinDownloadResult =
  | {
      readonly kind: "release";
      readonly release: ZCodeBuiltinRelease;
      readonly url: string;
      readonly refreshIntervalMs: number;
    }
  | { readonly kind: "not-modified"; readonly url: string; readonly refreshIntervalMs: number }
  | { readonly kind: "missing"; readonly refreshIntervalMs: number };

/** 保留宿主和 CLI 使用的接口，但即使直接调用也不读取登录凭据或请求远端配置。 */
export async function downloadZCodeBuiltinRelease(
  _options: ZCodeBuiltinDownloadOptions,
): Promise<ZCodeBuiltinDownloadResult> {
  return { kind: "missing", refreshIntervalMs: 3_600_000 };
}
