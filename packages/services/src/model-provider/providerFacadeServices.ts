import type { RelayPreferences } from "./relayPreferences.js";
import type { Event } from "@zcode/rpc";
import { ServiceChannels } from "@zcode/shared";
import {
  parseModelConfig,
  type ModelConfigObject,
  type ModelId,
  type ModelSelection,
  type ModelSelectionFacade,
  type ModelSelectionView,
  type ModelSelectionViewInput,
  type ProviderConfigObject,
  type ProviderId,
  type ProviderSettingsFacade,
  type ProviderSettingsCreationResult,
  type ModelConfigResolution,
  type ProviderSettingsView,
  type ResolveModelConfigInput,
  type SavePersonalModelDraftInput,
} from "@zcode/provider";
import { createServiceDescriptor } from "../descriptors.js";
import type { ModelConnectivityResult } from "@zcode/shared";
import { createServiceLogger } from "../logger/serviceLogger.js";
import type {
  RelayAccountStatus,
  RelayLoginController,
  RelayLoginInput,
} from "./newapiRelayLogin.js";

export type {
  RelayAccountStatus,
  RelayLoginInput,
  RelayLoginResult,
} from "./newapiRelayLogin.js";

export type {
  ProviderSettingsProviderView,
  ModelSelectionView,
  ModelSelectionViewInput,
  ProviderSettingsView,
} from "@zcode/provider";

export interface IProviderSettingsService {
  readonly onDidChange: Event<ProviderSettingsView>;
  getView(): Promise<ProviderSettingsView>;
  refresh(reason: string): Promise<ProviderSettingsView>;
  createPersonalProvider(
    input?: Parameters<ProviderSettingsFacade["createPersonalProvider"]>[0],
  ): Promise<ProviderSettingsCreationResult>;
  resolveModelConfig(input: ResolveModelConfigInput): Promise<ModelConfigResolution>;
  savePersonalProviderOverlay(
    providerId: ProviderId,
    config: ProviderConfigObject,
    metadata?: Parameters<ProviderSettingsFacade["savePersonalProviderOverlay"]>[2],
  ): Promise<ProviderSettingsView>;
  deletePersonalProvider(providerId: ProviderId): Promise<ProviderSettingsView>;
  reorderPersonalProviders(providerIds: readonly ProviderId[]): Promise<ProviderSettingsView>;
  reorderPersonalModels(
    providerId: ProviderId,
    modelIds: readonly ModelId[],
  ): Promise<ProviderSettingsView>;
  addPersonalModel(
    providerId: ProviderId,
    modelId: ModelId,
    config: ModelConfigObject,
    useRecommendedConfig?: boolean,
  ): Promise<ProviderSettingsView>;
  renamePersonalModel(
    providerId: ProviderId,
    currentModelId: ModelId,
    nextModelId: ModelId,
  ): Promise<ProviderSettingsView>;
  deletePersonalModel(providerId: ProviderId, modelId: ModelId): Promise<ProviderSettingsView>;
  savePersonalModelDraft(input: SavePersonalModelDraftInput): Promise<ProviderSettingsView>;
  setPersonalModelEnabled(
    providerId: ProviderId,
    modelId: ModelId,
    enabled: boolean,
  ): Promise<ProviderSettingsView>;
  /** 测试已经保存并进入目标 Environment Registry 的正式 Model。 */
  testModelConnectivity(
    input: ProviderSettingsConnectivityRequest,
  ): Promise<ModelConnectivityResult>;
  /** 魔改：登录 New API 中转站账号，并把获取到的 sk- Token 写入该 Provider 的 API Key。 */
  relayLogin(input: RelayLoginInput): Promise<{ view: ProviderSettingsView; status: RelayAccountStatus }>;
  /** 魔改：退出中转站账号并清空该 Provider 的 API Key。 */
  relayLogout(providerId: ProviderId): Promise<ProviderSettingsView>;
  /** 魔改：查询中转站账号登录态与额度。 */
  relayAccountStatus(providerId: ProviderId): Promise<RelayAccountStatus>;
  relayPreferences(providerId: ProviderId, patch?: Partial<RelayPreferences>): Promise<RelayPreferences>;
  discoverProviderModels(providerId: ProviderId, baseUrl: string, type: string): Promise<string[]>;
  relayListModels(providerId: ProviderId): Promise<string[]>;
  relayAddModels(providerId: ProviderId, ids: string[]): Promise<ProviderSettingsView>;
}

export const IProviderSettingsService = createServiceDescriptor<IProviderSettingsService>(
  ServiceChannels.ProviderSettings,
);

export interface ProviderSettingsConnectivityTestInput {
  readonly workspacePath: string;
  readonly workspaceIdentity?: string;
  readonly providerId: ProviderId;
  readonly modelId: ModelId;
}

export interface ProviderSettingsConnectivityRequest {
  readonly workspacePath: string;
  readonly workspaceIdentity?: string;
  readonly providerId: ProviderId;
  readonly modelId: ModelId;
}

export type ProviderSettingsConnectivityTester = (
  input: ProviderSettingsConnectivityTestInput,
) => Promise<ModelConnectivityResult>;

export interface IModelSelectionService {
  readonly onDidChange: Event<ModelSelectionView>;
  getView(input?: ModelSelectionViewInput): Promise<ModelSelectionView>;
}

export interface ModelSelectionConfiguredDefaultSource {
  read(): Promise<ModelSelection | undefined>;
  onDidChange?(listener: () => void): () => void;
}

export const IModelSelectionService = createServiceDescriptor<IModelSelectionService>(
  ServiceChannels.ModelSelection,
);

export function createProviderSettingsService(
  facade: ProviderSettingsFacade,
  ensureReady: () => Promise<void> = async () => {},
  testConnectivity?: ProviderSettingsConnectivityTester,
  relayLogin?: RelayLoginController,
): IProviderSettingsService {
  return {
    onDidChange: toEvent((listener) => facade.onDidChange(listener)),
    getView: async () => {
      await ensureReady();
      return facade.getView();
    },
    refresh: async (reason) => {
      await ensureReady();
      return facade.refresh(reason);
    },
    createPersonalProvider: async (input) => {
      await ensureReady();
      return facade.createPersonalProvider(input);
    },
    resolveModelConfig: async (input) => {
      await ensureReady();
      return facade.resolveModelConfig(input);
    },
    savePersonalProviderOverlay: async (providerId, config, metadata) => {
      await ensureReady();
      return facade.savePersonalProviderOverlay(providerId, config, metadata);
    },
    deletePersonalProvider: async (providerId) => {
      await ensureReady();
      return facade.deletePersonalProvider(providerId);
    },
    reorderPersonalProviders: async (providerIds) => {
      await ensureReady();
      return facade.reorderPersonalProviders(providerIds);
    },
    reorderPersonalModels: async (providerId, modelIds) => {
      await ensureReady();
      return facade.reorderPersonalModels(providerId, modelIds);
    },
    addPersonalModel: async (providerId, modelId, config, useRecommendedConfig) => {
      await ensureReady();
      return facade.addPersonalModel(providerId, modelId, config, useRecommendedConfig);
    },
    renamePersonalModel: async (providerId, currentModelId, nextModelId) => {
      await ensureReady();
      return facade.renamePersonalModel(providerId, currentModelId, nextModelId);
    },
    deletePersonalModel: async (providerId, modelId) => {
      await ensureReady();
      return facade.deletePersonalModel(providerId, modelId);
    },
    savePersonalModelDraft: async (input) => {
      await ensureReady();
      return facade.savePersonalModelDraft(input);
    },
    setPersonalModelEnabled: async (providerId, modelId, enabled) => {
      await ensureReady();
      return facade.setPersonalModelEnabled(providerId, modelId, enabled);
    },
    testModelConnectivity: async (input) => {
      await ensureReady();
      if (!testConnectivity) {
        throw new Error("当前 Environment 未装配模型连通性测试能力");
      }
      await facade.waitForProviderOperations(input.providerId);
      // 禁用对象仍存在于配置视图，但不进入执行 Registry；不能把未发布误报成配置丢失。
      // 只消费操作完成后的公共资格，不另查 Key、权益，也不替代目标 Environment 最终校验。
      const provider = facade
        .getView()
        .providers.find((item) => item.providerId === input.providerId);
      const model = provider?.models.find((item) => item.modelId === input.modelId);
      const unavailable =
        !provider || !provider.enabled
          ? "provider-unavailable"
          : !model || !model.enabled || model.issues.length > 0
            ? "model-unavailable"
            : !provider.executable
              ? "provider-unavailable"
              : !model.executable
                ? "model-unavailable"
                : undefined;
      if (unavailable) {
        return {
          success: false,
          error: {
            code: unavailable,
            message:
              unavailable === "provider-unavailable"
                ? "This provider is currently unavailable for connectivity testing."
                : "This model is currently unavailable for connectivity testing.",
          },
        };
      }
      return testConnectivity({
        workspacePath: input.workspacePath,
        ...(input.workspaceIdentity ? { workspaceIdentity: input.workspaceIdentity } : {}),
        providerId: input.providerId,
        modelId: input.modelId,
      });
    },
    relayLogin: async (input) => {
      await ensureReady();
      if (!relayLogin) throw new Error("当前 Environment 未装配中转站登录能力");
      const target = facade.getView().providers.find(p => p.providerId === input.providerId);
      if (!target?.templateId?.startsWith("mozhe-relay")) throw new Error("请先选择中转站分组");
      const result = await relayLogin.login(input);
      if (result.status.choices) return { view: facade.getView(), status: result.status };
      try {
        const provider = facade
          .getView()
          .providers.find((item) => item.providerId === input.providerId);
        if (!provider) throw new Error(`未找到 Provider: ${input.providerId}`);
        const personal = provider.personalConfig ?? {};
        const existingAccess = personal.access;
        const apiKeyManagementUrl =
          existingAccess && "apiKeyManagementUrl" in existingAccess
            ? existingAccess.apiKeyManagementUrl
            : undefined;
        relayLogin.preferences(input.providerId, { protocols: {} });
        const view = await facade.savePersonalProviderOverlay(input.providerId, {
          ...personal,
          api: { ...personal.api, baseUrl: "https://api.mozhe.world/v1" },
          access: {
            type: "api-key",
            apiKey: result.apiKey,
            ...(apiKeyManagementUrl ? { apiKeyManagementUrl } : {}),
          },
        }, input.groupName?.trim() ? { providerName: `MOZHE AI · ${input.groupName.trim().slice(0, 36)}` } : undefined);
        return { view, status: result.status };
      } catch (error) {
        // 凭据已写入但 Provider 保存失败时回滚凭据，避免“界面未登录、后台却存着令牌”。
        await relayLogin.logout(input.providerId).catch(() => undefined);
        throw error;
      }
    },
    relayLogout: async (providerId) => {
      await ensureReady();
      if (relayLogin) await relayLogin.logout(providerId);
      const provider = facade.getView().providers.find((item) => item.providerId === providerId);
      if (!provider) return facade.getView();
      const personal = provider.personalConfig ?? {};
      const existingAccess = personal.access;
      if (!existingAccess || existingAccess.type !== "api-key") return facade.getView();
      return facade.savePersonalProviderOverlay(providerId, {
        ...personal,
        access: {
          type: "api-key",
          apiKey: null,
          ...(existingAccess.apiKeyManagementUrl
            ? { apiKeyManagementUrl: existingAccess.apiKeyManagementUrl }
            : {}),
        },
      });
    },
    relayAccountStatus: async (providerId) => {
      await ensureReady();
      if (!relayLogin) return { providerId, loggedIn: false };
      return relayLogin.status(providerId);
    },
    relayPreferences: async (providerId, patch) => {
      await ensureReady();
      const provider = facade.getView().providers.find(p => p.providerId === providerId);
      const relay = provider?.templateId?.startsWith("mozhe-relay");
      if (!relayLogin || !provider || (!relay && provider.effectiveConfig?.access?.type !== "api-key")) throw new Error("请选择 API 供应商");
      if (patch?.summaryModel && !provider.models.some(m => m.modelId === patch.summaryModel && m.enabled)) {
        throw new Error("压缩模型必须是此供应商已启用的模型");
      }
      if (relay || !patch) return relayLogin.preferences(providerId, patch);
      return relayLogin.preferences(providerId, { summaryModel: patch.summaryModel });
    },
    discoverProviderModels: async (providerId, baseUrl, type) => {
      await ensureReady();
      await facade.waitForProviderOperations(providerId);
      const connection = () => {
        const provider = facade.getView().providers.find(p => p.providerId === providerId);
        const { api, access } = provider?.effectiveConfig ?? {};
        if (!provider?.enabled || provider.templateId?.startsWith("mozhe-relay") ||
          !api || api.baseUrl !== baseUrl || api.type !== type || access?.type !== "api-key" || !access.apiKey) {
          throw new Error("连接已变更，请检查供应商地址和密钥是否已保存");
        }
        return access.apiKey;
      };
      if (!relayLogin) throw new Error("当前环境不支持自动获取模型");
      const apiKey = connection();
      const ids = await relayLogin.discover({ providerId, baseUrl, type, apiKey });
      if (connection() !== apiKey) throw new Error("密钥已变更，请重新获取模型");
      return ids;
    },
    relayListModels: async (providerId) => {
      await ensureReady();
      if (!relayLogin) throw new Error("中转站不可用");
      return relayLogin.listModels(providerId);
    },
    relayAddModels: async (providerId, ids) => {
      await ensureReady();
      if (!relayLogin) throw new Error("当前 Environment 未装配中转站登录能力");
      if (!ids.length || ids.some(id => !id.trim() || id.length > 512)) throw new Error("请选择有效模型");
      const view = facade.getView();
      const provider = view.providers.find((item) => item.providerId === providerId);
      if (!provider) throw new Error(`未找到 Provider: ${providerId}`);
      const existing = new Set<string>([
        ...(provider.effectiveBuiltinConfig?.builtinModelIds ?? []),
        ...(provider.personalConfig?.personalModelIds ?? []),
        ...provider.models.map((item) => item.modelId),
      ]);
      if (!provider.templateId?.startsWith("mozhe-relay") && provider.effectiveConfig?.access?.type !== "api-key") {
        throw new Error("当前供应商不支持批量添加模型");
      }
      const added = [...new Set(ids)].filter((modelId) => !existing.has(modelId));
      if (added.length === 0) return view;
      const nextView = await facade.addPersonalModels(
        providerId,
        added.map((modelId) => ({
          modelId,
          config: parseModelConfig({ enabled: true }),
        })),
        true,
      );
      return nextView;
    },
  };
}

export function createModelSelectionService(
  facade: ModelSelectionFacade,
  ensureReady: () => Promise<void> = async () => {},
  configuredDefaultSource?: ModelSelectionConfiguredDefaultSource,
): IModelSelectionService & { dispose(): void } {
  const log = createServiceLogger("model-selection");
  let revision = 0;
  let disposed = false;
  const listeners = new Set<(view: ModelSelectionView) => void>();
  const getView = async (input?: ModelSelectionViewInput): Promise<ModelSelectionView> => {
    await ensureReady();
    if (disposed) throw new Error("ModelSelectionService 已 dispose");
    const configuredDefault = await configuredDefaultSource?.read();
    if (disposed) throw new Error("ModelSelectionService 已 dispose");
    const base = facade.getView(configuredDefault);
    if (revision < base.revision) revision = base.revision;
    return facade.getView(configuredDefault, revision, input);
  };
  const emit = (): void => {
    if (disposed) return;
    revision += 1;
    void getView().then(
      (view) => {
        if (disposed) return;
        for (const listener of listeners) listener(view);
      },
      (error: unknown) => {
        // Registry 事件触发的异步 View 重建没有 owner；Host dispose 后它仍会继续
        // 读取已释放的配置仓库，并形成未处理 rejection。dispose 是明确的取消边界；仅在服务
        // 仍存活时记录真实读取失败。
        if (disposed) return;
        log.warn(undefined, `ModelSelection View 刷新失败: ${String(error)}`);
      },
    );
  };
  const disposeFacade = facade.onDidChange(emit);
  const disposeConfiguredDefault = configuredDefaultSource?.onDidChange?.(emit);

  return {
    onDidChange: (listener) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    getView,
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeFacade();
      disposeConfiguredDefault?.();
      listeners.clear();
    },
  };
}

function toEvent<T>(subscribe: (listener: (event: T) => void) => () => void): Event<T> {
  return (listener) => {
    const dispose = subscribe(listener);
    return { dispose };
  };
}
