import type { V2FormField } from '../opencodeV2Form';

export type ModelSummary = {
  name: string;
  variants?: string[];
  supportsThinking?: boolean;
  contextWindow?: number;
};

export type ProviderSummary = {
  id: string;
  label: string;
};

export type ProviderSettingsScope = 'workspace' | 'global';

export type ProviderCredentialMode = 'store' | 'env' | 'config' | 'none';

export type ProviderSettingsHeader = {
  name: string;
  value: string;
  hasStoredValue: boolean;
};

export type ProviderSettingsCostDraft = {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
};

export type ProviderSettingsModelDraft = {
  originalId?: string | null;
  nativeJson?: string;
  id: string;
  apiModelId: string;
  name: string;
  description: string;
  api: string;
  npm: string;
  family: string;
  releaseDate: string;
  status: '' | 'alpha' | 'beta' | 'deprecated' | 'active';
  experimental: boolean | null;
  attachment: boolean | null;
  reasoning: boolean | null;
  temperature: boolean | null;
  toolCall: boolean | null;
  interleaved: boolean | string | { field: string } | null;
  limit: {
    context: number | null;
    input: number | null;
    output: number | null;
  };
  cost: ProviderSettingsCostDraft & {
    tiersJson?: string;
    contextOver200k: ProviderSettingsCostDraft;
  };
  modalities: {
    input: Array<'text' | 'audio' | 'image' | 'video' | 'pdf'> | null;
    output: Array<'text' | 'audio' | 'image' | 'video' | 'pdf'> | null;
  };
  headers: ProviderSettingsHeader[];
  optionsJson: string;
  variantsJson: string;
  extrasJson: string;
};

export type ProviderSettingsDraft = {
  originalId: string | null;
  nativeJson?: string;
  id: string;
  configId: string;
  custom: boolean;
  name: string;
  api: string;
  npm: string;
  env: string[];
  whitelist: string[];
  blacklist: string[];
  baseURL: string;
  enterpriseUrl: string;
  setCacheKey: boolean | null;
  timeout: number | false | null;
  headerTimeout: number | false | null;
  chunkTimeout: number | null;
  headers: ProviderSettingsHeader[];
  credential: {
    mode: ProviderCredentialMode;
    initialMode: ProviderCredentialMode;
    value: string;
    env: string;
    hasConfigValue: boolean;
    hasStoreValue: boolean;
    connected: boolean;
  };
  optionExtrasJson: string;
  providerExtrasJson: string;
  models: ProviderSettingsModelDraft[];
};

export type ProviderSettingsAuthPromptWhen = {
  key: string;
  op: 'eq' | 'neq';
  value: string;
};

export type ProviderSettingsAuthPrompt =
  | {
      type: 'text';
      key: string;
      message: string;
      placeholder?: string;
      when?: ProviderSettingsAuthPromptWhen;
    }
  | {
      type: 'select';
      key: string;
      message: string;
      options: Array<{ label: string; value: string; hint?: string }>;
      when?: ProviderSettingsAuthPromptWhen;
    };

export type ProviderSettingsAuthMethod = {
  type: 'oauth' | 'api';
  label: string;
  prompts: ProviderSettingsAuthPrompt[];
  fields?: V2FormField[];
};

export type ProviderSettingsCatalogEntry = {
  id: string;
  label: string;
  source: string;
  api: string;
  npm: string;
  builtIn: boolean;
  connected: boolean;
  credentialStored: boolean;
  credentialType: 'api' | 'oauth' | null;
  configuredInScope: boolean;
  env: string[];
  modelCount: number;
  authMethods: ProviderSettingsAuthMethod[];
};

export type ProviderSettingsCatalogModel = ProviderSettingsModelDraft;

export type ProviderUpstreamModel = {
  id: string;
  name: string;
  description: string;
  ownedBy: string;
  createdAt: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
};

export type ProviderSettingsConfigSource = {
  id: string;
  path: string;
  providerIds: string[];
};

export type ProviderSettingsSnapshot = {
  scope: ProviderSettingsScope;
  path: string;
  exists: boolean;
  revision: string;
  workspaceAvailable: boolean;
  customConfigPath?: string;
  sources?: ProviderSettingsConfigSource[];
  sourceId?: string;
  catalog: ProviderSettingsCatalogEntry[];
  configured: ProviderSettingsDraft[];
};

export type ProvidersListResponseMessage = {
  type: 'providers.list.response';
  requestId: string;
  ok: true;
  payload: {
    providers: ProviderSummary[];
  };
};

export type ProviderSettingsGetResponseMessage = {
  type: 'provider.settings.get.response';
  requestId: string;
  ok: true;
  payload: ProviderSettingsSnapshot;
};

export type ProviderSettingsModelsResponseMessage = {
  type: 'provider.settings.models.response';
  requestId: string;
  ok: true;
  payload: {
    providerId: string;
    models: ProviderSettingsCatalogModel[];
  };
};

export type ProviderSettingsUpstreamModelsResponseMessage = {
  type: 'provider.settings.upstreamModels.response';
  requestId: string;
  ok: true;
  payload: {
    providerId: string;
    endpoint: string;
    models: ProviderUpstreamModel[];
  };
};

export type ProviderSettingsSaveResponseMessage = {
  type: 'provider.settings.save.response';
  requestId: string;
  ok: true;
  payload: ProviderSettingsSnapshot;
};

export type ProviderSettingsDeleteResponseMessage = {
  type: 'provider.settings.delete.response';
  requestId: string;
  ok: true;
  payload: ProviderSettingsSnapshot;
};

export type ProviderSettingsOpenConfigResponseMessage = {
  type: 'provider.settings.openConfig.response';
  requestId: string;
  ok: true;
  payload: {
    scope: ProviderSettingsScope;
    path: string;
  };
};

export type ProviderAuthAuthorization = {
  url: string;
  method: 'auto' | 'code';
  instructions: string;
  attemptID?: string;
  time?: { created: number; expires: number };
};

export type ProviderAuthApiResponseMessage = {
  type: 'provider.auth.api.response';
  requestId: string;
  ok: true;
  payload: { providerId: string };
};

export type ProviderAuthOAuthAuthorizeResponseMessage = {
  type: 'provider.auth.oauth.authorize.response';
  requestId: string;
  ok: true;
  payload: {
    providerId: string;
    method: number;
    authorization: ProviderAuthAuthorization;
    flowId?: string;
  };
};

export type ProviderAuthOAuthCallbackResponseMessage = {
  type: 'provider.auth.oauth.callback.response';
  requestId: string;
  ok: true;
  payload: { providerId: string; flowId?: string; attemptID?: string };
};

export type ProviderAuthOAuthCancelResponseMessage = {
  type: 'provider.auth.oauth.cancel.response';
  requestId: string;
  ok: true;
  payload: { providerId: string; flowId: string };
};

export type ProviderAuthDisconnectResponseMessage = {
  type: 'provider.auth.disconnect.response';
  requestId: string;
  ok: true;
  payload: { providerId: string };
};

export type ProviderAuthOpenExternalResponseMessage = {
  type: 'provider.auth.openExternal.response';
  requestId: string;
  ok: true;
  payload: { url: string };
};

export type ModelsListResponseMessage = {
  type: 'models.list.response';
  requestId: string;
  ok: true;
  payload: {
    models: ModelSummary[];
  };
};
