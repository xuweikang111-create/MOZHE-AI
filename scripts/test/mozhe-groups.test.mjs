import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const service = (name) =>
  tsImport(`../../packages/services/src/model-provider/${name}.ts`, import.meta.url);
const { createNewApiRelayLogin, normalizeRelayServerUrl } = await service("newapiRelayLogin");
const { createProviderSettingsService } = await service("providerFacadeServices");
const { publicRelayAddress } = await service("relayHttp");
const { globalRuntimeSettings } = await service("relayPreferences");
const { relayPage } = await tsImport(
  "../../packages/ui/src/settings/model-provider-section/relayModelLabels.ts",
  import.meta.url,
);
const { relayWire, streamTimeout } = await tsImport(
  "../../apps/zcode-cli/packages/adapters/src/model/relay-routing.ts",
  import.meta.url,
);
const serverUrl = "https://api.mozhe.world";

test("group login requires an explicit choice; preview is read-only and add is selective", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "mozhe-groups-"));
  const oldHome = process.env.ZCODE_HOME;
  process.env.ZCODE_HOME = home;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.ZCODE_HOME;
    else process.env.ZCODE_HOME = oldHome;
    await rm(home, { recursive: true, force: true });
  });
  const store = new Map();
  const models = Array.from({ length: 127 }, (_, index) => ({ id: `gpt-${index}` }));
  const mock = async (url, init) => {
    assert.ok(init.signal);
    assert.equal(init.redirect, "error");
    const path = new URL(url).pathname;
    const ok = (data) => Response.json({ success: true, data });
    if (path === "/api/user/login")
      return Response.json(
        { success: true, data: { id: 1 } },
        { headers: { "set-cookie": "session=fixture; Path=/" } },
      );
    if (path === "/api/user/self") return ok({ id: 1, username: "fixture", quota: 1500000 });
    if (path === "/api/status") return ok({ quota_per_unit: 500000 });
    if (path === "/api/token/")
      return ok({
        items: [1, 2].map((id) => ({
          id,
          key: `mock-value-${id}`,
          group: `tier-${id}`,
          unlimited_quota: true,
        })),
      });
    if (path === "/v1/models")
      return ok(init.headers.Authorization.endsWith("-2") ? models : [{ id: "claude-only" }]);
    if (path === "/api/usage/token/")
      return ok({ unlimited_quota: true, total_available: 0, total_used: 500000 });
    throw Error(path);
  };
  const relay = createNewApiRelayLogin({
    credentialService: {
      load: async (k) => store.get(k),
      save: async (k, v) => store.set(k, v),
      delete: async (k) => store.delete(k),
    },
    fetchImpl: mock,
  });
  const view = {
    providers: ["first", "second"].map((providerId) => ({
      providerId,
      templateId: "mozhe-relay-chat",
      models: [],
    })),
  };
  const writes = [];
  const facade = {
    getView: () => view,
    savePersonalProviderOverlay: async () => view,
    addPersonalModels: async (id, items) => {
      writes.push([id, items.map((m) => m.modelId)]);
      return view;
    },
  };
  const api = createProviderSettingsService(facade, undefined, undefined, relay);
  const input = { providerId: "first", serverUrl, username: "test", password: "test" };
  const choices = (await api.relayLogin(input)).status.choices;
  assert.deepEqual(
    choices.map((t) => t.group),
    ["tier-1", "tier-2"],
  );
  assert.ok(!JSON.stringify(choices).includes("mock-value"));
  assert.equal(store.size, 0);
  await api.relayLogin({ ...input, tokenId: 2 });
  assert.equal((await api.relayAccountStatus("first")).tokenGroup, "tier-2");
  assert.equal((await api.relayAccountStatus("first")).balance, 3);
  const ids = await api.relayListModels("first");
  assert.equal(ids.length, 127);
  assert.equal(relayPage(ids, "", "", 0).items.length, 8);
  assert.equal(relayPage(ids, "", "GPT", 15).items.length, 7);
  assert.deepEqual(relayPage(ids, "gpt-126", "GPT", 0).items, ["gpt-126"]);
  assert.deepEqual(writes, []);
  await api.relayAddModels("first", [ids[1], ids[3], ids[3]]);
  assert.deepEqual(writes, [["first", [ids[1], ids[3]]]]);
  await api.relayLogin({ ...input, providerId: "second", apiKey: `sk-${"fixture".repeat(2)}` });
  const second = await api.relayAccountStatus("second");
  assert.equal(second.unlimited, true);
  assert.equal(second.balance, undefined);
  assert.deepEqual(await api.relayListModels("second"), ["claude-only"]);
  await api.relayPreferences("first", {
    protocol: "anthropic-messages",
    percent: 70,
  });
  assert.equal((globalRuntimeSettings()).settings.percent, 85);
  globalRuntimeSettings({ mode: "minimal", timeout: 120, percent: 80 });
  await api.relayPreferences("second", { percent: 90, timeout: 30 });
  assert.equal((await api.relayPreferences("first")).percent, 80);
  assert.equal((await api.relayPreferences("second")).mode, "minimal");
  assert.equal(relayWire(serverUrl + "/v1", "first", "gpt-5", home), "anthropic-messages");
  assert.equal(relayWire(serverUrl + "/v1", "second", "gpt-5", home), "openai-chat-completions");
  assert.equal(
    relayWire(serverUrl + "/v1", "second", "反/claude-sonnet", home),
    "anthropic-messages",
  );
  assert.equal(relayWire("https://example.org/v1", "second", "gpt-5", home), undefined);
  assert.equal(streamTimeout(home), 120000);
  await api.relayLogout("first");
  assert.equal((await api.relayAccountStatus("first")).loggedIn, false);
  assert.equal((await api.relayAccountStatus("second")).loggedIn, true);
});

test("relay host and resolved addresses must be public", () => {
  assert.equal(normalizeRelayServerUrl(serverUrl + "/v1/"), serverUrl);
  for (const url of [
    "http://localhost",
    "https://127.0.0.1",
    "file:///test",
    "https://api.mozhe.world.invalid",
    "https://a@api.mozhe.world",
  ])
    assert.throws(() => normalizeRelayServerUrl(url));
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "192.0.2.12",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "2001:db8::1",
  ])
    assert.equal(publicRelayAddress(ip), false, ip);
  assert.equal(publicRelayAddress("1.1.1.1"), true);
});
