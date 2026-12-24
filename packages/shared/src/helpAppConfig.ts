import { z } from "zod";
import { getCommunityUrlFromConfigs, getFeedbackUrlFromConfig } from "./remoteAppConfig.js";

const helpConfigSchema = z.object({
  community_urls: z
    .object({
      "zh-CN": z.string().optional().catch(undefined),
      "en-US": z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  feedback_url: z.string().optional().catch(undefined),
  feedback_use_external_form: z.boolean().optional().catch(undefined),
});
export type HelpAppConfig = z.infer<typeof helpConfigSchema>;

export function resolveHelpAppConfig(_remote: unknown, local: unknown): HelpAppConfig {
  const localConfig = helpConfigSchema.safeParse(local).data;
  return {
    community_urls: {
      "zh-CN": getCommunityUrlFromConfigs(undefined, localConfig, "zh-CN"),
      "en-US": getCommunityUrlFromConfigs(undefined, localConfig, "en-US"),
    },
    feedback_url: getFeedbackUrlFromConfig(localConfig),
    feedback_use_external_form: localConfig?.feedback_use_external_form ?? false,
  };
}
