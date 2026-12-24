import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const load = (name) =>
  tsImport(`../../packages/services/src/model-provider/${name}.ts`, import.meta.url);
const { createModelDiscovery, getWithBackoff } = await load("modelDiscovery");
const { createProviderSettingsService } = await load("providerFacadeServices");
const base = {
  providerId: "demo",
  baseUrl: "https://example.org/v1/",
  type: "openai-chat-completions",
  apiKey: "fixture-value",
};

test("concurrent discovery, reconnect and key separation", async () => {
  let calls = 0;
  const discover = createModelDiscovery(async (url, opts) => {
    assert.equal(url, "https://example.org/v1/models");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.method, "GET");
    calls++;
    if (calls === 1) return new Response("busy", { status: 503 });
    return Response.json({
      data: [
        { id: opts.headers.Authorization === "Bearer fixture-value" ? "gpt-a" : "gpt-b" },
        { id: "gpt-c" },
        { id: "gpt-c" },
        { id: "text-embedding-s" },
        null,
      ],
    });
  });
  const results = await Promise.all(Array.from({ length: 100 }, () => discover(base)));
  assert.equal(calls, 2);
  assert.ok(results.every((r) => r.join() === "gpt-a,gpt-c"));
  assert.deepEqual(await discover({ ...base, apiKey: "different-key" }), ["gpt-b", "gpt-c"]);
  for (let i = 0; i < 120; i++) await discover(base);
  assert.equal(calls, 123);
});

test("Anthropic and Google credentials and pagination remain on the original site", async () => {
  for (const type of ["anthropic-messages", "google-generative-ai", "google-interactions"]) {
    const google = type.startsWith("google");
    let n = 0;
    const discover = createModelDiscovery(async (raw, opts) => {
      const url = new URL(raw);
      assert.equal(url.origin, "https://example.org");
      assert.equal(url.pathname, google ? "/v1beta/models" : "/v1/models");
      assert.equal(opts.headers[google ? "x-goog-api-key" : "x-api-key"], base.apiKey);
      assert.equal(opts.headers.Authorization, undefined);
      n++;
      if (n === 2)
        assert.equal(
          url.searchParams.get(google ? "pageToken" : "after_id"),
          google ? "more" : "model1",
        );
      return Response.json(
        google
          ? { models: [{ name: `models/model${n}` }], nextPageToken: n === 1 ? "more" : undefined }
          : { data: [{ id: `model${n}` }], has_more: n === 1 },
      );
    });
    assert.deepEqual(await discover({ ...base, baseUrl: "https://example.org", type }), [
      "model1",
      "model2",
    ]);
    assert.equal(n, 2);
  }
});

test("no retry for auth, malformed catalogs, redirects, or excessive Retry-After", async () => {
  for (const status of [200, 301, 400, 401, 403, 404, 429]) {
    let calls = 0;
    const discover = createModelDiscovery(async () => {
      calls++;
      return new Response("not json", { status, headers: { "retry-after": "120" } });
    });
    await assert.rejects(discover(base));
    assert.equal(calls, 1);
  }
  await assert.rejects(
    createModelDiscovery(async () => new Response("x".repeat(2097153)))(base),
    /2 MiB/,
  );
  const controller = new AbortController();
  const delayed = getWithBackoff(
    async () => new Response("retry", { status: 503 }),
    controller.signal,
  );
  controller.abort();
  await assert.rejects(delayed);
});

test("unsafe or ambiguous URLs are rejected before sending a key", async () => {
  let requests = 0;
  const discover = createModelDiscovery(async () => {
    requests++;
    return Response.json({ data: [] });
  });
  for (const baseUrl of [
    "https://127.1/",
    "https://[::1]",
    "https://192.168.2.3",
    "https://10.1.1.5",
    "https://169.254.169.254/",
    "https://localhost./",
    "https://a.local/",
    "file:///foo",
    "https://example.org?query=bad",
    "https://abc@example.org/",
    "http://example.org",
  ])
    await assert.rejects(discover({ ...base, baseUrl }));
  assert.equal(requests, 0);
});

test("provider settings preview does not write, stale connections rejected, selection deduplicated", async () => {
  const provider = {
    providerId: "demo",
    enabled: true,
    models: [{ modelId: "gpt-a" }],
    effectiveConfig: {
      access: { type: "api-key", apiKey: base.apiKey },
      api: { baseUrl: base.baseUrl, type: base.type },
    },
  };
  const writes = [];
  const facade = {
    getView: () => ({ providers: [provider] }),
    waitForProviderOperations: async () => {},
    addPersonalModels: async (id, models) => {
      writes.push([id, models.map((m) => m.modelId)]);
    },
  };
  const api = createProviderSettingsService(facade, undefined, undefined, {
    discover: async (input) => {
      assert.equal(input.apiKey, base.apiKey);
      return ["gpt-a", "gpt-b"];
    },
  });
  await assert.rejects(api.discoverProviderModels("demo", "https://different.org", base.type));
  assert.deepEqual(await api.discoverProviderModels("demo", base.baseUrl, base.type), [
    "gpt-a",
    "gpt-b",
  ]);
  assert.equal(writes.length, 0);
  await api.relayAddModels("demo", ["gpt-a", "gpt-b", "gpt-b"]);
  assert.deepEqual(writes, [["demo", ["gpt-b"]]]);
});
