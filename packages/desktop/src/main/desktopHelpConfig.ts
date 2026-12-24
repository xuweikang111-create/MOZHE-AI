import type { HelpAppConfig } from "@zcode/shared";

/** 桌面菜单由调用方合并本地默认链接，不读取登录身份，也不请求远程配置。 */
export function createDesktopHelpConfigReader() {
  return async (): Promise<HelpAppConfig> => ({});
}
