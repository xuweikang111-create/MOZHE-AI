import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const load = (path) => tsImport(`../../${path}.ts`, import.meta.url);
const { latestRelease, newerRelease, saveRelease } = await load("packages/desktop/src/main/mozheRelease");
const { recommendedPerformanceMode } = await load("packages/shared/src/devicePerformance");
const { resolvePerformanceMode } = await load("packages/desktop/src/main/modSettings");
const { ZCodeBuiltinRemoteSynchronizer } = await load("packages/provider-node/src/zcode-builtin-remote-synchronizer");
const { createProviderSettingsService } = await load("packages/services/src/model-provider/providerFacadeServices");
const { relayPreferences, globalRuntimeSettings } = await load("packages/services/src/model-provider/relayPreferences");

async function isolated(t) {
  const dir = await mkdtemp(join(tmpdir(), "mozhe-runtime-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("hardware boundaries, manual overrides and legacy modes", () => {
  const gib = 1024 ** 3;
  for (const [ram, cpus, mode] of [[4, 8, "minimal"], [32, 2, "minimal"], [8, 8, "low"], [16, 4, "low"], [16, 8, "smooth"]]) {
    assert.equal(recommendedPerformanceMode(ram * gib, cpus), mode);
  }
  assert.equal(resolvePerformanceMode({ performanceMode: "smooth", lowSpecMode: true }, {}), "smooth");
  assert.equal(resolvePerformanceMode({ lowSpecMode: true }, {}), "low");
  assert.equal(resolvePerformanceMode({ performanceMode: "minimal" }, { ZCODE_MOD_LOW_SPEC: "0" }), "smooth");
});

test("third-party summary is scoped and cannot overwrite local settings", async (t) => {
  const dir = await isolated(t);
  const previous = process.env.ZCODE_HOME;
  process.env.ZCODE_HOME = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.ZCODE_HOME;
    else process.env.ZCODE_HOME = previous;
  });
  const providers = ["one", "two"].map((providerId) => ({
    providerId, effectiveConfig: { access: { type: "api-key" } },
    models: [{ modelId: providerId, enabled: true }, { modelId: "disabled", enabled: false }],
  }));
  const service = createProviderSettingsService({ getView: () => ({ providers }) }, undefined, undefined, { preferences: relayPreferences });
  assert.equal("globalRuntimeSettings" in service, false);
  await service.relayPreferences("one", { summaryModel: "one", percent: 72 });
  const raw = JSON.parse(await readFile(join(dir, "v2/mod-settings.json"), "utf8"));
  assert.deepEqual(Object.keys(raw), ["relayGroups"]);
  for (const summaryModel of ["two", "disabled"]) {
    await assert.rejects(service.relayPreferences("one", { summaryModel }), /已启用/);
  }
  globalRuntimeSettings({ percent: 83, summaryModel: "two" });
  globalRuntimeSettings({ retries: 2 });
  assert.equal((await service.relayPreferences("one")).summaryModel, "one");
  assert.equal((await service.relayPreferences("two")).summaryModel, "");
  assert.equal((await service.relayPreferences("two")).percent, 83);
});

test("forced built-in synchronization never calls the remote resolver", async () => {
  const { downloadZCodeBuiltinRelease } = await load("packages/provider-node/src/zcode-builtin-download");
  const direct = await downloadZCodeBuiltinRelease({ request: assert.fail, resolveZcodeJwtToken: assert.fail });
  assert.equal(direct.kind, "missing");
  const sync = new ZCodeBuiltinRemoteSynchronizer({ resolveEndpointKey: assert.fail, fetchRelease: assert.fail });
  assert.equal(await sync.refresh(), "skipped");
  assert.equal(await sync.refresh({ force: true }), "skipped");
  sync.dispose();
  assert.equal(await sync.refresh(), "disposed");
});

test("a higher revision in the old active cache cannot replace the bundled model configuration", async (t) => {
  const { createNodeProviderConfigRuntime } = await load("packages/provider-node/src/provider-config-runtime");
  const dir = await isolated(t);
  const bundled = join(dir, "bundled.json");
  const active = join(dir, "old-cache.json");
  const raw = await readFile(new URL("../../config/provider/zcode-builtin.json", import.meta.url), "utf8");
  const old = JSON.stringify({ ...JSON.parse(raw), revision: 999999 });
  await writeFile(bundled, raw);
  await writeFile(active, old);
  const runtime = createNodeProviderConfigRuntime({
    zcodeBuiltinFilePath: bundled, zcodeBuiltinActiveFilePath: active,
    personalFilePath: join(dir, "personal.json"), personalPollingIntervalMs: false,
    zcodeBuiltinRemote: { resolveEndpointKey: assert.fail, fetchRelease: assert.fail },
  });
  try {
    await runtime.start();
    assert.equal(await runtime.resolveZCodeBuiltinActiveFilePath(), bundled);
    assert.equal(await runtime.refreshZCodeBuiltin({ force: true }), "skipped");
    assert.equal(await readFile(active, "utf8"), old);
    assert.equal(await readFile(bundled, "utf8"), raw);
  } finally {
    runtime.dispose();
  }
});

test("app reports neither read identity nor write telemetry state", async (t) => {
  const { createTelemetryCore } = await load("packages/services/src/telemetry/telemetryCore");
  const dir = await isolated(t);
  const unexpected = t.mock.fn(() => { throw new Error("unexpected telemetry"); });
  const core = createTelemetryCore({ homeDir: dir, fetchImpl: unexpected, loadUserId: unexpected,
    loadAuthorization: unexpected, loadMarketingParams: unexpected, randomUUID: unexpected });
  await core.reportEvent({ context: {}, elementName: "fixture" });
  await core.reportAppLaunch({});
  await core.reportAppDailyActive({});
  assert.equal(unexpected.mock.callCount(), 0);
  assert.deepEqual(await readdir(dir), []);
});

test("CLI ignores telemetry configuration and injected owners", async (t) => {
  const telemetry = await load("apps/zcode-cli/packages/telemetry/src/bootstrap");
  const env = { ZCODE_HOME: await isolated(t), ZCODE_MOD_TELEMETRY: "1", OTEL_EXPORTER_OTLP_ENDPOINT: "https://example.org" };
  await telemetry.prepareModelTelemetryEnv(env);
  const session = telemetry.createModelTelemetry({ owner: { enabled: true, flush: assert.fail } });
  assert.equal(session.enabled, false);
  await session.shutdown();
  await telemetry.shutdownPreparedModelTelemetry();
  assert.deepEqual(await readdir(env.ZCODE_HOME), []);
});

const data = Buffer.from("fixture");
const digest = `sha256:${createHash("sha256").update(data).digest("hex")}`;
const tag = "v4.2.0-r10";
const asset = { id: 1, name: "ZCode-MOZHE-4.2.0-r10-win-x64-portable.zip", size: data.length, digest };
const release = (patch = {}) => latestRelease(async (url, init) => {
  assert.equal(url, "https://api.github.com/repos/xuweikang111-create/MOZHE-AI/releases/latest");
  assert.equal(init.redirect, "error");
  return Response.json({ tag_name: tag, draft: false, prerelease: false, assets: [asset], ...patch });
});

test("only newer stable releases from the configured repository are eligible", async () => {
  assert.equal(newerRelease(tag, "v4.2.0-r9"), true);
  assert.equal(newerRelease("v4.2.0-r2"), false);
  assert.equal(newerRelease("v4.2.0-r3"), false);
  assert.equal((await release({ tag_name: "v4.2.0-r2" })).available, false);
  for (const patch of [{ draft: true }, { prerelease: true }, { draft: undefined }, { tag_name: "v4.2.0-beta" }, { assets: [{ ...asset, digest: "" }] }, { assets: [{ ...asset, size: 1024 ** 3 + 1 }] }]) {
    await assert.rejects(release(patch));
  }
  const setup = { ...asset, id: 2, name: asset.name.replace("portable.zip", "setup.exe") };
  assert.deepEqual((await release({ assets: [asset, setup] })).assets.map((a) => a.kind), ["setup", "portable"]);
});

test("verified downloads never replace existing files or retain partial data", async (t) => {
  const dir = await isolated(t);
  const selected = (await release()).assets[0];
  for (const value of ["bad", "wrong!!", "too long!"]) {
    await assert.rejects(saveRelease(async () => new Response(value), selected, dir));
  }
  await assert.rejects(saveRelease(async () => Response.redirect("https://example.org/rejected"), selected, dir), /来源/);
  await assert.rejects(saveRelease(async () => new Response(new ReadableStream({ start(c) { c.error(new Error("offline")); } })), selected, dir), /offline/);
  assert.deepEqual(await readdir(dir), []);
  const url = "https://release-assets.githubusercontent.com/github-production-release-asset/1/file";
  const fetcher = async (target, init) => {
    if (target === url) {
      assert.equal(init.redirect, "error");
      return new Response(data);
    }
    assert.equal(init.redirect, "manual");
    return Response.redirect(url);
  };
  const file = await saveRelease(fetcher, selected, dir);
  await assert.rejects(saveRelease(fetcher, selected, dir), { code: "EEXIST" });
  assert.deepEqual(await readdir(dir), [asset.name]);
  assert.deepEqual(await readFile(file), data);
});
