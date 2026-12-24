import type { NodeZCodeBuiltinProviderConfigSource } from "./zcode-builtin-provider-config-source.js";
import type { ZCodeBuiltinDownloadResult } from "./zcode-builtin-download.js";

export type ZCodeBuiltinRefreshResult =
  | "updated"
  | "unchanged"
  | "stale"
  | "missing"
  | "skipped"
  | "disposed";

export interface ZCodeBuiltinFetchReleaseOptions {
  /** 第一跳下发的地址等于它时，下载器不请求 CDN。 */
  readonly reuseUrl?: string;
}

export interface ZCodeBuiltinRemoteSynchronizerOptions {
  readonly source: NodeZCodeBuiltinProviderConfigSource;
  readonly controlFilePath: string;
  readonly resolveEndpointKey: () => string | Promise<string>;
  readonly fetchRelease: (
    endpointKey: string,
    signal: AbortSignal,
    options: ZCodeBuiltinFetchReleaseOptions,
  ) => Promise<ZCodeBuiltinDownloadResult>;
  readonly onRefreshResult?: (event: ZCodeBuiltinRefreshEvent) => void;
  readonly now?: () => number;
  readonly leaseDurationMs?: number;
  readonly failureBaseDelayMs?: number;
  readonly failureMaxDelayMs?: number;
}

export interface ZCodeBuiltinRefreshEvent {
  readonly result: ZCodeBuiltinRefreshResult;
  readonly reason?: "lease-held" | "not-due" | "endpoint-changed" | "release-url-unchanged";
  readonly revision?: number;
}

/** 兼容已有调用方；不读取远端控制文件，不申请租约，也不接受强制刷新。 */
export class ZCodeBuiltinRemoteSynchronizer {
  #disposed = false;

  constructor(_options: ZCodeBuiltinRemoteSynchronizerOptions) {}

  refresh(_options?: { readonly force?: boolean }): Promise<ZCodeBuiltinRefreshResult> {
    return Promise.resolve(this.#disposed ? "disposed" : "skipped");
  }

  dispose(): void {
    this.#disposed = true;
  }
}
