import {
  resolveHelpAppConfig,
  toZhOrEnLocale,
  type Locale,
  type ZCodeJwtTokenResolver,
} from "@zcode/shared";
import localDefaultAppConfig from "../../../config/default.json" with { type: "json" };

interface ResolveWebCommunityUrlOptions {
  fetchImpl?: typeof fetch;
  localConfig?: unknown;
  endpointOrigin?: string;
  resolveZcodeJwtToken?: ZCodeJwtTokenResolver;
}

export async function resolveWebHelpConfig(options: ResolveWebCommunityUrlOptions = {}) {
  // 帮助链接只读本地配置，不为菜单访问读取登录凭据。
  return resolveHelpAppConfig(undefined, options.localConfig ?? localDefaultAppConfig);
}

export async function resolveWebCommunityUrl(
  locale: Locale,
  options: ResolveWebCommunityUrlOptions = {},
): Promise<string | undefined> {
  // 社区链接只配置中英；非中文界面语言走英文链接。
  return (await resolveWebHelpConfig(options)).community_urls?.[toZhOrEnLocale(locale)];
}
