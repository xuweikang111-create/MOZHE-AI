import { afterEach, expect, it, vi } from "vitest";
import { PlatformChannels } from "@zcode/shared";
import { createWebRemoteControlManager } from "../src/main/webRemoteControlManager.js";
import { registerWebRemoteControlIpcHandlers } from "../src/main/desktopWebRemoteControlIpc.js";

const mocks = vi.hoisted(() => ({ handle: vi.fn(), confirm: vi.fn() }));
vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "4.2.0" },
  ipcMain: { handle: mocks.handle, on: vi.fn() },
  BrowserWindow: { fromWebContents: () => ({ id: 4, isDestroyed: () => false }) },
  dialog: { showMessageBox: mocks.confirm },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const context = { workspacePath: "fixture" };
function fixture(ready = true) {
  const network = vi.fn(async () => Response.json({ code: 0 }));
  vi.stubGlobal("fetch", network);
  const dispose = vi.fn();
  const transport = vi.fn((options) => ({
    start() { if (ready) options.onStateChange("waiting_terminal"); },
    sendPayload: () => true,
    dispose,
  }));
  const load = vi.fn(async () => context);
  const manager = createWebRemoteControlManager({
    getLogin: async () => ({ userId: "fixture", jwt: "mock" }),
    mobileRemoteControlUrl: "https://example.org/remote",
    relayWsUrl: "wss://example.org/relay",
    deviceStorage: { clearLegacy: vi.fn() },
    startupRestoreStorageProvider: { load, clear: vi.fn(), save: vi.fn() },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    featureGate: { assertEnabled: vi.fn(), isEnabled: () => true },
    createDeviceTransport: transport,
    disposeWorkspaceHostAttachmentsForWindow: vi.fn(),
  } as unknown as Parameters<typeof createWebRemoteControlManager>[0]);
  return { manager, network, transport, dispose, load };
}

it("does not restore or poll on login, workspace sync or wake", async () => {
  const { manager, network, transport, load } = fixture();
  await manager.notifyAuthStateChanged(4, { state: "signed-in" });
  expect(await manager.restorePreviouslyEnabled(4, [context])).toBe(false);
  await manager.refreshNotifications();
  expect(load).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
});

it("requires local consent and releases notifications when the last window stops", async () => {
  const { manager, network, transport, dispose } = fixture();
  registerWebRemoteControlIpcHandlers({ webRemoteControlManager: manager, reportRemoteUsageEvent: vi.fn() });
  const start = mocks.handle.mock.calls.find(([channel]) => channel === PlatformChannels.StartWebRemoteControl)![1];
  const mainFrame = {};
  const event = { sender: { mainFrame, isDestroyed: () => false }, senderFrame: mainFrame };
  mocks.confirm.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 });
  await expect(start(event, context)).rejects.toThrow(/取消/);
  expect(transport).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  try {
    await start(event, context);
    await manager.refreshNotifications();
    expect(transport).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalled();
    await manager.stop(4);
    expect(dispose).toHaveBeenCalledTimes(1);
    network.mockClear();
    await manager.refreshNotifications();
    expect(network).not.toHaveBeenCalled();
  } finally {
    await manager.disposeWindow(4);
    manager.disposeNotifications();
  }
});

it("tears down an unready transport on timeout", async () => {
  vi.useFakeTimers();
  const { manager, dispose, network } = fixture(false);
  const authorization = manager.authorizeStart(4, context);
  const failure = expect(manager.startAuthorized(4, context, authorization)).rejects.toThrow(/timeout/);
  await vi.advanceTimersByTimeAsync(300_000);
  await failure;
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(network).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
