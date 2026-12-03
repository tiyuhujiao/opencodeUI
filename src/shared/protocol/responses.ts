import type { EditorTaskDraft } from '../editorContext';
import type { SelfcheckResponseMessage, WebviewErrorMessage, WebviewReadyAckMessage } from './common';
import type { FileOpenResponseMessage, InlineDiffDismissResponseMessage, InlineDiffOpenResponseMessage, InlineDiffResolveResponseMessage, InlineDiffStateMessage, TempfileWriteResponseMessage } from './files';
import type { PlansCreateResponseMessage, PlansExecuteResponseMessage, PlansListResponseMessage, PlansOpenResponseMessage, PlansPrepareResponseMessage, PlansSourceResponseMessage } from './plans';
import type { ModelsListResponseMessage, ProviderAuthApiResponseMessage, ProviderAuthDisconnectResponseMessage, ProviderAuthOAuthAuthorizeResponseMessage, ProviderAuthOAuthCallbackResponseMessage, ProviderAuthOAuthCancelResponseMessage, ProviderAuthOpenExternalResponseMessage, ProviderSettingsDeleteResponseMessage, ProviderSettingsGetResponseMessage, ProviderSettingsModelsResponseMessage, ProviderSettingsOpenConfigResponseMessage, ProviderSettingsSaveResponseMessage, ProviderSettingsUpstreamModelsResponseMessage, ProvidersListResponseMessage } from './providers';
import type { WebviewRequestMessage } from './requests';
import type { AgentsListResponseMessage, ComposerResourcesListResponseMessage, McpSetEnabledResponseMessage, ResourceConfigurationCreateResponseMessage, ResourceConfigurationListResponseMessage, ResourceConfigurationOpenResponseMessage, ResourceConfigurationValidateResponseMessage, WorkspaceResourcesResolveResponseMessage, WorkspaceResourcesSearchResponseMessage } from './resources';
import type { PermissionReplyResponseMessage, QuestionRejectResponseMessage, QuestionReplyResponseMessage, RunEventMessage, RunQueueAddResponseMessage, RunQueueRemoveResponseMessage, RunQueueStateMessage, RunQueueUpdateResponseMessage, RunSnapshotMessage, RunStartResponseMessage, RunStopResponseMessage } from './run';
import type { SessionDeleteResponseMessage, SessionExportResponseMessage, SessionForkResponseMessage, SessionMarkdownExportResponseMessage, SessionRedoResponseMessage, SessionRevertResponseMessage, SessionTimelineResponseMessage, SessionUndoResponseMessage, SessionsListResponseMessage, SessionsSearchResponseMessage, SubtaskTranscriptResponseMessage } from './sessions';

export type ExtensionResponseMessage =
  | WebviewReadyAckMessage
  | { type: 'composer.draft'; requestId: string; ok: true; payload: EditorTaskDraft }
  | SessionsListResponseMessage
  | SessionsSearchResponseMessage
  | SessionExportResponseMessage
  | SessionMarkdownExportResponseMessage
  | SubtaskTranscriptResponseMessage
  | SessionTimelineResponseMessage
  | SessionUndoResponseMessage
  | SessionRevertResponseMessage
  | SessionRedoResponseMessage
  | SessionForkResponseMessage
  | SessionDeleteResponseMessage
  | PermissionReplyResponseMessage
  | QuestionReplyResponseMessage
  | QuestionRejectResponseMessage
  | FileOpenResponseMessage
  | InlineDiffOpenResponseMessage
  | InlineDiffResolveResponseMessage
  | InlineDiffDismissResponseMessage
  | InlineDiffStateMessage
  | TempfileWriteResponseMessage
  | ProvidersListResponseMessage
  | ModelsListResponseMessage
  | ProviderSettingsGetResponseMessage
  | ProviderSettingsModelsResponseMessage
  | ProviderSettingsUpstreamModelsResponseMessage
  | ProviderSettingsSaveResponseMessage
  | ProviderSettingsDeleteResponseMessage
  | ProviderSettingsOpenConfigResponseMessage
  | ProviderAuthApiResponseMessage
  | ProviderAuthOAuthAuthorizeResponseMessage
  | ProviderAuthOAuthCallbackResponseMessage
  | ProviderAuthOAuthCancelResponseMessage
  | ProviderAuthDisconnectResponseMessage
  | ProviderAuthOpenExternalResponseMessage
  | AgentsListResponseMessage
  | ComposerResourcesListResponseMessage
  | ResourceConfigurationListResponseMessage
  | ResourceConfigurationOpenResponseMessage
  | ResourceConfigurationCreateResponseMessage
  | ResourceConfigurationValidateResponseMessage
  | PlansListResponseMessage
  | PlansSourceResponseMessage
  | PlansCreateResponseMessage
  | PlansOpenResponseMessage
  | PlansPrepareResponseMessage
  | PlansExecuteResponseMessage
  | McpSetEnabledResponseMessage
  | WorkspaceResourcesSearchResponseMessage
  | WorkspaceResourcesResolveResponseMessage
  | SelfcheckResponseMessage
  | RunStartResponseMessage
  | RunQueueAddResponseMessage
  | RunQueueUpdateResponseMessage
  | RunQueueRemoveResponseMessage
  | RunQueueStateMessage
  | RunStopResponseMessage
  | RunEventMessage
  | RunSnapshotMessage
  | WebviewErrorMessage;

export type SidebarMessage = WebviewRequestMessage | ExtensionResponseMessage;
