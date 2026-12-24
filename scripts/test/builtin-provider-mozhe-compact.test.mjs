import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { decodeZCodeBuiltinRelease } = await tsImport(
  "../../packages/provider-node/src/zcode-builtin-release.ts",
  import.meta.url,
);
const { shouldAutoCompact } = await tsImport(
  "../../apps/zcode-cli/packages/core/src/compact/policy.ts",
  import.meta.url,
);

for (const filename of ["zcode-builtin.json", "zcode-builtin.test.json"]) {
  const url = new URL(`../../config/provider/${filename}`, import.meta.url);
  const { modelConfigRules } = decodeZCodeBuiltinRelease(
    JSON.parse(await readFile(url, "utf8")),
  ).config;
  for (const apiType of ["anthropic-messages", "openai-chat-completions"]) {
    test(`${filename}: ${apiType} uses the selected relay model's compact threshold`, () => {
      const input = { apiType, baseUrl: "https://api.mozhe.world/v1/", providerId: "custom" };
      for (const [modelId, contextWindow, threshold] of [
        ["反/gemini-4-neon", 1_000_000, 954_232],
        ["反/gpt-6.3-astra", 1_050_000, 1_004_232],
        ["DeepSeek-v4.1-flash1214", 1_048_576, 1_002_808],
        ["agnes-2.5-flash", 128_000, 94_000],
      ]) {
        const model = modelConfigRules.resolve({ ...input, modelId }).toJSON();
        const config = {
          contextWindow: model.properties.contextWindow,
          maxOutputTokens: model.optionSpecs.maxOutputTokens.max,
        };
        assert.equal(config.contextWindow, contextWindow, modelId);
        const early = Math.min(threshold, Math.floor(contextWindow * 0.85));
        for (const tokenCount of [early - 1, early, early + 1]) {
          const decision = shouldAutoCompact({
            config: { ...config, earlyPercent: 85 },
            messages: [],
            hasEnoughHistory: true,
            tokenOverride: { source: "provider_usage", tokenCount },
          });
          assert.equal(decision.threshold, early, modelId);
          assert.equal(decision.shouldCompact, tokenCount >= early, modelId);
        }
        for (const tokenCount of [threshold - 1, threshold, threshold + 1]) {
          const decision = shouldAutoCompact({
            config,
            messages: [],
            hasEnoughHistory: true,
            tokenOverride: { source: "provider_usage", tokenCount },
          });
          assert.equal(decision.threshold, threshold, modelId);
          assert.equal(decision.shouldCompact, tokenCount >= threshold, modelId);
        }
      }
    });
  }
}
