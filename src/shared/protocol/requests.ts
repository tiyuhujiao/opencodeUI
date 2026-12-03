import type { V2FormAnswer } from '../opencodeV2Form';
import type { PlanExecutionOptions } from '../plans';
import type { ResourceAgentMode, ResourceConfigurationKind, ResourceDefinitionKind } from '../resourceConfiguration';
import type { ProviderSettingsDraft, ProviderSettingsScope } from './providers';

export const WEBVIEW_REQUEST_WHITELIST = [
  'webview.ready',
  'composer.draft.ack',
  'sessions.list',
  'sessions.search',
  'session.export',
  'session.export.markdown',
  'subtask.transcript',
  'session.timeline',
  'session.undo',
  'session.revert',
  'session.redo',
  'session.fork',
  'session.delete',
  'permission.reply',
  'question.reply',
  'question.reject',
  'file.open',
  'inlineDiff.open',
  'inlineDiff.resolve',
  'inlineDiff.dismiss',
  'tempfile.write',
  'providers.list',
  'models.list',
  'models.list.byProvider',
  'provider.settings.get',
  'provider.settings.models',
  'provider.settings.upstreamModels',
  'provider.settings.save',
  'provider.settings.delete',
  'provider.settings.openConfig',
  'provider.auth.api',
  'provider.auth.oauth.authorize',
  'provider.auth.oauth.callback',
  'provider.auth.oauth.cancel',
  'provider.auth.disconnect',
  'provider.auth.openExternal',
  'agents.list',
  'composer.resources.list',
  'resources.config.list',
  'resources.config.open',
  'resources.config.create',
  'resources.config.validate',
  'plans.list',
  'plans.source',
  'plans.create',
  'plans.open',
  'plans.prepare',
  'plans.execute',
  'mcp.setEnabled',
  'workspace.resources.search',
  'workspace.resources.resolve',
  'selfcheck.run',
  'run.start',
  'run.queue.add',
  'run.queue.update',
  'run.queue.remove',
  'run.stop'
] as const;

export type WebviewRequestType = (typeof WEBVIEW_REQUEST_WHITELIST)[number];

export type WebviewReadyRequest = {
  type: 'webview.ready';
  requestId: string;
  payload?: {
    selectedSessionId?: string;
  };
};

export type SessionsListRequest = {
  type: 'sessions.list';
  requestId: string;
};

export type SessionsSearchRequest = {
  type: 'sessions.search';
  requestId: string;
  payload: {
    query: string;
  };
};

export type SessionExportRequest = {
  type: 'session.export';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionMarkdownExportRequest = {
  type: 'session.export.markdown';
  requestId: string;
  payload: {
    sessionId: string;
    filename: string;
    includeThinking: boolean;
    includeToolDetails: boolean;
    includeAssistantMetadata: boolean;
    openWithoutSaving: boolean;
  };
};

export type SubtaskTranscriptRequest = {
  type: 'subtask.transcript';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionDeleteRequest = {
  type: 'session.delete';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionTimelineRequest = {
  type: 'session.timeline';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionUndoRequest = {
  type: 'session.undo';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionRevertRequest = {
  type: 'session.revert';
  requestId: string;
  payload: {
    sessionId: string;
    messageId: string;
  };
};

export type SessionRedoRequest = {
  type: 'session.redo';
  requestId: string;
  payload: {
    sessionId: string;
  };
};

export type SessionForkRequest = {
  type: 'session.fork';
  requestId: string;
  payload: {
    sessionId: string;
    messageId: string;
  };
};

export type TempfileWriteRequest = {
  type: 'tempfile.write';
  requestId: string;
  payload: {
    fileName: string;
    bytesBase64: string;
    mimeType?: string;
  };
};

export type ProvidersListRequest = {
  type: 'providers.list';
  requestId: string;
  payload?: {
    forceRefresh?: boolean;
  };
};

export type ModelsListRequest = {
  type: 'models.list';
  requestId: string;
  payload?: {
    forceRefresh?: boolean;
  };
};

export type ModelsListByProviderRequest = {
  type: 'models.list.byProvider';
  requestId: string;
  payload: {
    providerId: string;
    forceRefresh?: boolean;
  };
};

export type ProviderSettingsGetRequest = {
  type: 'provider.settings.get';
  requestId: string;
  payload: {
    scope: ProviderSettingsScope;
    sourceId?: string;
    forceRefresh?: boolean;
  };
};

export type ProviderSettingsModelsRequest = {
  type: 'provider.settings.models';
  requestId: string;
  payload: {
    providerId: string;
    forceRefresh?: boolean;
  };
};

export type ProviderSettingsUpstreamModelsRequest = {
  type: 'provider.settings.upstreamModels';
  requestId: string;
  payload: {
    scope: ProviderSettingsScope;
    sourceId?: string;
    draft: ProviderSettingsDraft;
    endpoint: string;
  };
};

export type ProviderSettingsSaveRequest = {
  type: 'provider.settings.save';
  requestId: string;
  payload: {
    scope: ProviderSettingsScope;
    sourceId?: string;
    revision: string;
    draft: ProviderSettingsDraft;
  };
};

export type ProviderSettingsDeleteRequest = {
  type: 'provider.settings.delete';
  requestId: string;
  payload: {
    scope: ProviderSettingsScope;
    sourceId?: string;
    revision: string;
    providerId: string;
  };
};

export type ProviderSettingsOpenConfigRequest = {
  type: 'provider.settings.openConfig';
  requestId: string;
  payload: {
    scope: ProviderSettingsScope;
    sourceId?: string;
  };
};

export type ProviderAuthApiRequest = {
  type: 'provider.auth.api';
  requestId: string;
  payload: {
    providerId: string;
    key: string;
    metadata: V2FormAnswer;
  };
};

export type ProviderAuthOAuthAuthorizeRequest = {
  type: 'provider.auth.oauth.authorize';
  requestId: string;
  payload: {
    providerId: string;
    method: number;
    inputs: V2FormAnswer;
    flowId?: string;
  };
};

export type ProviderAuthOAuthCallbackRequest = {
  type: 'provider.auth.oauth.callback';
  requestId: string;
  payload: {
    providerId: string;
    method: number;
    code?: string;
    attemptID?: string;
    flowId?: string;
  };
};

export type ProviderAuthOAuthCancelRequest = {
  type: 'provider.auth.oauth.cancel';
  requestId: string;
  payload: { providerId: string; method: number; flowId: string; attemptID?: string };
};

export type ProviderAuthDisconnectRequest = {
  type: 'provider.auth.disconnect';
  requestId: string;
  payload: {
    providerId: string;
  };
};

export type ProviderAuthOpenExternalRequest = {
  type: 'provider.auth.openExternal';
  requestId: string;
  payload: {
    url: string;
  };
};

export type AgentsListRequest = {
  type: 'agents.list';
  requestId: string;
};

export type ComposerResourcesListRequest = {
  type: 'composer.resources.list';
  requestId: string;
};

export type ResourceConfigurationListRequest = {
  type: 'resources.config.list';
  requestId: string;
  payload: { kind: ResourceConfigurationKind };
};

export type ResourceConfigurationOpenRequest = {
  type: 'resources.config.open';
  requestId: string;
  payload: {
    kind: ResourceConfigurationKind;
    sourceId: string;
    line?: number;
    column?: number;
  };
};

export type ResourceConfigurationCreateRequest = {
  type: 'resources.config.create';
  requestId: string;
  payload: {
    kind: ResourceDefinitionKind;
    scope: 'workspace' | 'global';
    name?: string;
    mode?: ResourceAgentMode;
  };
};

export type ResourceConfigurationValidateRequest = {
  type: 'resources.config.validate';
  requestId: string;
  payload: {
    kind: ResourceConfigurationKind;
    sourceId: string;
  };
};

export type PlansListRequest = {
  type: 'plans.list';
  requestId: string;
};

export type PlansSourceRequest = {
  type: 'plans.source';
  requestId: string;
  payload: { sessionId: string; messageId: string };
};

export type PlansCreateRequest = {
  type: 'plans.create';
  requestId: string;
  payload: { sourceId: string; title: string };
};

export type PlansOpenRequest = {
  type: 'plans.open';
  requestId: string;
  payload: { id: string };
};

export type PlansPrepareRequest = {
  type: 'plans.prepare';
  requestId: string;
  payload: { id: string; options: PlanExecutionOptions };
};

export type PlansExecuteRequest = {
  type: 'plans.execute';
  requestId: string;
  payload: { preparationId: string };
};

export type McpSetEnabledRequest = {
  type: 'mcp.setEnabled';
  requestId: string;
  payload: {
    name: string;
    enabled: boolean;
  };
};

export type WorkspaceResourcesSearchRequest = {
  type: 'workspace.resources.search';
  requestId: string;
  payload: {
    query: string;
  };
};

export type WorkspaceResourcesResolveRequest = {
  type: 'workspace.resources.resolve';
  requestId: string;
  payload: {
    values: string[];
  };
};

export type SelfcheckRunRequest = {
  type: 'selfcheck.run';
  requestId: string;
};

export type RunPromptPayload = {
  message: string;
  model: string;
  agent: string;
  sessionId?: string;
  title?: string;
  thinking?: boolean;
  variant?: string;
  files?: string[];
  command?: {
    name: string;
    arguments: string;
  };
};

export type RunStartRequest = {
  type: 'run.start';
  requestId: string;
  payload: RunPromptPayload;
};

export type RunQueueAddRequest = {
  type: 'run.queue.add';
  requestId: string;
  payload: RunPromptPayload;
};

export type RunQueueUpdateRequest = {
  type: 'run.queue.update';
  requestId: string;
  payload: {
    id: string;
    message: string;
  };
};

export type RunQueueRemoveRequest = {
  type: 'run.queue.remove';
  requestId: string;
  payload: {
    id: string;
  };
};

export type RunStopRequest = {
  type: 'run.stop';
  requestId: string;
};

export type WebviewRequestMessage =
  | WebviewReadyRequest
  | { type: 'composer.draft.ack'; requestId: string }
  | SessionsListRequest
  | SessionsSearchRequest
  | SessionExportRequest
  | SessionMarkdownExportRequest
  | SubtaskTranscriptRequest
  | SessionTimelineRequest
  | SessionUndoRequest
  | SessionRevertRequest
  | SessionRedoRequest
  | SessionForkRequest
  | SessionDeleteRequest
  | PermissionReplyRequest
  | QuestionReplyRequest
  | QuestionRejectRequest
  | FileOpenRequest
  | InlineDiffOpenRequest
  | InlineDiffResolveRequest
  | InlineDiffDismissRequest
  | TempfileWriteRequest
  | ProvidersListRequest
  | ModelsListRequest
  | ModelsListByProviderRequest
  | ProviderSettingsGetRequest
  | ProviderSettingsModelsRequest
  | ProviderSettingsUpstreamModelsRequest
  | ProviderSettingsSaveRequest
  | ProviderSettingsDeleteRequest
  | ProviderSettingsOpenConfigRequest
  | ProviderAuthApiRequest
  | ProviderAuthOAuthAuthorizeRequest
  | ProviderAuthOAuthCallbackRequest
  | ProviderAuthOAuthCancelRequest
  | ProviderAuthDisconnectRequest
  | ProviderAuthOpenExternalRequest
  | AgentsListRequest
  | ComposerResourcesListRequest
  | ResourceConfigurationListRequest
  | ResourceConfigurationOpenRequest
  | ResourceConfigurationCreateRequest
  | ResourceConfigurationValidateRequest
  | PlansListRequest
  | PlansSourceRequest
  | PlansCreateRequest
  | PlansOpenRequest
  | PlansPrepareRequest
  | PlansExecuteRequest
  | McpSetEnabledRequest
  | WorkspaceResourcesSearchRequest
  | WorkspaceResourcesResolveRequest
  | SelfcheckRunRequest
  | RunStartRequest
  | RunQueueAddRequest
  | RunQueueUpdateRequest
  | RunQueueRemoveRequest
  | RunStopRequest;

export type PermissionReplyRequest = {
  type: 'permission.reply';
  requestId: string;
  payload: {
    permissionId: string;
    reply: 'once' | 'always' | 'reject';
    message?: string;
  };
};

export type QuestionReplyRequest = {
  type: 'question.reply';
  requestId: string;
  payload: { questionId: string } & (
    | { answers: string[][]; answer?: never }
    | { answer: V2FormAnswer; answers?: never }
  );
};

export type QuestionRejectRequest = {
  type: 'question.reject';
  requestId: string;
  payload: {
    questionId: string;
  };
};

export type FileOpenRequest = {
  type: 'file.open';
  requestId: string;
  payload: {
    path: string;
    line?: number;
    column?: number;
  };
};

export type InlineDiffOpenRequest = {
  type: 'inlineDiff.open';
  requestId: string;
  payload: {
    fileId: string;
  };
};

export type InlineDiffResolveRequest = {
  type: 'inlineDiff.resolve';
  requestId: string;
  payload: {
    fileId: string;
    revision: number;
    decision: 'accept' | 'reject';
  };
};

export type InlineDiffDismissRequest = {
  type: 'inlineDiff.dismiss';
  requestId: string;
  payload: {
    fileId: string;
  };
};
