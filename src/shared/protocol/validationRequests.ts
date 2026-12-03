import { isV2FormAnswer } from "../opencodeV2Form";
import { PLAN_TITLE_MAX_CHARS, isPlanExecutionOptions } from "../plans";
import { isProviderAuthAnswer, isProviderSettingsDraft, isProviderSettingsScope, isProviderSettingsSourceId } from "./providerValidation";
import { WEBVIEW_REQUEST_WHITELIST } from "./requests";
import type { WebviewRequestMessage, WebviewRequestType } from "./requests";
import { isBoundedString, isNonEmptyString, isNonNegativeInteger, isObject } from "./validationUtils";
import { isPlanIdentifier, isPlanPayload, isResourceConfigurationKind, isResourceDefinitionKind, isResourcePosition, isResourceSourceId, isRunPromptPayload } from "./validationShared";

const WEBVIEW_REQUEST_WHITELIST_SET = new Set<string>(WEBVIEW_REQUEST_WHITELIST);

export function isWhitelistedWebviewRequestType(type: unknown): type is WebviewRequestType {
  return typeof type === 'string' && WEBVIEW_REQUEST_WHITELIST_SET.has(type);
}

export function getRequestIdFromUnknown(message: unknown): string | undefined {
  if (!isObject(message)) {
    return undefined;
  }

  return typeof message.requestId === 'string' ? message.requestId : undefined;
}

export function isWebviewRequestMessage(message: unknown): message is WebviewRequestMessage {
  if (!isObject(message)) {
    return false;
  }

  if (!isWhitelistedWebviewRequestType(message.type)) {
    return false;
  }

  if (typeof message.requestId !== 'string' || message.requestId.length === 0) {
    return false;
  }

  if (message.type === 'plans.list') {
    return message.payload === undefined;
  }

  if (message.type === 'plans.source') {
    return isPlanPayload(message.payload, ['sessionId', 'messageId'])
      && isPlanIdentifier(message.payload.sessionId) && isPlanIdentifier(message.payload.messageId);
  }

  if (message.type === 'plans.create') {
    return isPlanPayload(message.payload, ['sourceId', 'title'])
      && isPlanIdentifier(message.payload.sourceId)
      && isBoundedString(message.payload.title, PLAN_TITLE_MAX_CHARS)
      && message.payload.title.trim().length > 0 && !message.payload.title.includes('\0');
  }

  if (message.type === 'plans.open') {
    return isPlanPayload(message.payload, ['id']) && isPlanIdentifier(message.payload.id);
  }

  if (message.type === 'plans.prepare') {
    return isPlanPayload(message.payload, ['id', 'options']) && isPlanIdentifier(message.payload.id)
      && isPlanExecutionOptions(message.payload.options);
  }

  if (message.type === 'plans.execute') {
    return isPlanPayload(message.payload, ['preparationId']) && isPlanIdentifier(message.payload.preparationId);
  }

  if (message.type === 'session.export' || message.type === 'subtask.transcript') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
      return false;
    }
  }

  if (message.type === 'sessions.search') {
    if (!isObject(message.payload) || !isBoundedString(message.payload.query, 256)) {
      return false;
    }
  }

  if (message.type === 'session.export.markdown') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (!isNonEmptyString(message.payload.sessionId) || !isBoundedString(message.payload.filename, 4096)) {
      return false;
    }

    if (
      typeof message.payload.includeThinking !== 'boolean'
      || typeof message.payload.includeToolDetails !== 'boolean'
      || typeof message.payload.includeAssistantMetadata !== 'boolean'
      || typeof message.payload.openWithoutSaving !== 'boolean'
    ) {
      return false;
    }

    if (!message.payload.openWithoutSaving && message.payload.filename.trim().length === 0) {
      return false;
    }
  }

  if (message.type === 'session.timeline' || message.type === 'session.undo' || message.type === 'session.redo') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
      return false;
    }
  }

  if (message.type === 'session.revert' || message.type === 'session.fork') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (!isNonEmptyString(message.payload.sessionId) || !isNonEmptyString(message.payload.messageId)) {
      return false;
    }
  }

  if (message.type === 'session.delete') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
      return false;
    }
  }

  if (message.type === 'permission.reply') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.permissionId !== 'string' || message.payload.permissionId.trim().length === 0) {
      return false;
    }

    if (!['once', 'always', 'reject'].includes(String(message.payload.reply))) {
      return false;
    }

    if (typeof message.payload.message !== 'undefined' && typeof message.payload.message !== 'string') {
      return false;
    }
  }

  if (message.type === 'question.reply') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.questionId !== 'string' || message.payload.questionId.trim().length === 0) {
      return false;
    }

    const typed = message.payload.answer !== undefined;
    if (typed
      ? message.payload.answers !== undefined || !isV2FormAnswer(message.payload.answer)
      : !Array.isArray(message.payload.answers) || !message.payload.answers.every((answer) =>
          Array.isArray(answer) && answer.every((item) => typeof item === 'string'))
    ) {
      return false;
    }
  }

  if (message.type === 'question.reject') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.questionId !== 'string' || message.payload.questionId.trim().length === 0) {
      return false;
    }
  }

  if (message.type === 'file.open') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.path !== 'string' || message.payload.path.trim().length === 0) {
      return false;
    }

    for (const key of ['line', 'column'] as const) {
      const value = message.payload[key];
      if (typeof value !== 'undefined' && (typeof value !== 'number' || !Number.isInteger(value) || value < 1)) {
        return false;
      }
    }
  }

  if (message.type === 'mcp.setEnabled') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.name) || typeof message.payload.enabled !== 'boolean') {
      return false;
    }
  }

  if (message.type === 'resources.config.list') {
    return isObject(message.payload) && !Array.isArray(message.payload)
      && isResourceConfigurationKind(message.payload.kind);
  }

  if (message.type === 'resources.config.open' || message.type === 'resources.config.validate') {
    if (!isObject(message.payload) || Array.isArray(message.payload)
      || !isResourceConfigurationKind(message.payload.kind)
      || !isResourceSourceId(message.payload.sourceId)) {
      return false;
    }
    if (message.type === 'resources.config.open') {
      return (message.payload.line === undefined || isResourcePosition(message.payload.line))
        && (message.payload.column === undefined
          || (message.payload.line !== undefined && isResourcePosition(message.payload.column)));
    }
    return true;
  }

  if (message.type === 'resources.config.create') {
    if (!isObject(message.payload) || Array.isArray(message.payload)
      || !isResourceDefinitionKind(message.payload.kind)
      || !isProviderSettingsScope(message.payload.scope)) {
      return false;
    }
    const { kind, name, mode } = message.payload;
    return (kind === 'config' ? name === undefined : isBoundedString(name, 64) && name.trim().length > 0)
      && (mode === undefined || (kind === 'agent'
        && (mode === 'primary' || mode === 'subagent' || mode === 'all')));
  }

  if (message.type === 'workspace.resources.search') {
    if (!isObject(message.payload) || typeof message.payload.query !== 'string' || message.payload.query.length > 256) {
      return false;
    }
  }

  if (message.type === 'workspace.resources.resolve') {
    if (!isObject(message.payload) || !Array.isArray(message.payload.values) || message.payload.values.length > 32) {
      return false;
    }
    if (!message.payload.values.every((value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 4096)) {
      return false;
    }
  }

  if (message.type === 'inlineDiff.open' || message.type === 'inlineDiff.dismiss') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.fileId)) {
      return false;
    }
  }

  if (message.type === 'inlineDiff.resolve') {
    if (
      !isObject(message.payload)
      || !isNonEmptyString(message.payload.fileId)
      || !isNonNegativeInteger(message.payload.revision)
      || (message.payload.decision !== 'accept' && message.payload.decision !== 'reject')
    ) {
      return false;
    }
  }

  if (message.type === 'tempfile.write') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.fileName !== 'string' || message.payload.fileName.trim().length === 0) {
      return false;
    }

    if (typeof message.payload.bytesBase64 !== 'string' || message.payload.bytesBase64.trim().length === 0) {
      return false;
    }

    if (typeof message.payload.mimeType !== 'undefined' && typeof message.payload.mimeType !== 'string') {
      return false;
    }
  }

  if (message.type === 'providers.list' || message.type === 'models.list') {
    if (typeof message.payload !== 'undefined') {
      if (!isObject(message.payload)) {
        return false;
      }

      if (typeof message.payload.forceRefresh !== 'undefined' && typeof message.payload.forceRefresh !== 'boolean') {
        return false;
      }
    }
  }

  if (['provider.settings.get', 'provider.settings.save', 'provider.settings.delete', 'provider.settings.openConfig', 'provider.settings.upstreamModels'].includes(message.type)) {
    if (!isObject(message.payload)
      || (message.payload.sourceId !== undefined && !isProviderSettingsSourceId(message.payload.sourceId))) {
      return false;
    }
  }

  if (message.type === 'provider.settings.get') {
    if (!isObject(message.payload) || !isProviderSettingsScope(message.payload.scope)) {
      return false;
    }
    if (message.payload.forceRefresh !== undefined && typeof message.payload.forceRefresh !== 'boolean') {
      return false;
    }
  }

  if (message.type === 'provider.settings.models') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.providerId)) {
      return false;
    }
    if (message.payload.forceRefresh !== undefined && typeof message.payload.forceRefresh !== 'boolean') {
      return false;
    }
  }

  if (message.type === 'provider.settings.upstreamModels') {
    if (
      !isObject(message.payload)
      || !isProviderSettingsScope(message.payload.scope)
      || !isProviderSettingsDraft(message.payload.draft)
      || !isNonEmptyString(message.payload.endpoint)
      || !isBoundedString(message.payload.endpoint, 16_384)
    ) {
      return false;
    }
  }

  if (message.type === 'provider.settings.save') {
    if (
      !isObject(message.payload)
      || !isProviderSettingsScope(message.payload.scope)
      || !isBoundedString(message.payload.revision, 256)
      || !isProviderSettingsDraft(message.payload.draft)
    ) {
      return false;
    }
  }

  if (message.type === 'provider.settings.delete') {
    if (
      !isObject(message.payload)
      || !isProviderSettingsScope(message.payload.scope)
      || !isBoundedString(message.payload.revision, 256)
      || !isNonEmptyString(message.payload.providerId)
    ) {
      return false;
    }
  }

  if (message.type === 'provider.settings.openConfig') {
    if (!isObject(message.payload) || !isProviderSettingsScope(message.payload.scope)) {
      return false;
    }
  }

  if (message.type === 'provider.auth.api') {
    if (
      !isObject(message.payload)
      || !isNonEmptyString(message.payload.providerId)
      || !isBoundedString(message.payload.key, 32_768)
      || message.payload.key.trim().length === 0
      || !isProviderAuthAnswer(message.payload.metadata)
    ) {
      return false;
    }
  }

  if (message.type === 'provider.auth.oauth.authorize') {
    if (
      !isObject(message.payload)
      || !isNonEmptyString(message.payload.providerId)
      || !isNonNegativeInteger(message.payload.method)
      || message.payload.method > 100
      || !isProviderAuthAnswer(message.payload.inputs)
      || (message.payload.flowId !== undefined && !isNonEmptyString(message.payload.flowId))
    ) {
      return false;
    }
  }

  if (message.type === 'provider.auth.oauth.callback') {
    if (
      !isObject(message.payload)
      || !isNonEmptyString(message.payload.providerId)
      || !isNonNegativeInteger(message.payload.method)
      || message.payload.method > 100
      || (message.payload.code !== undefined && !isBoundedString(message.payload.code, 16_384))
      || (message.payload.attemptID !== undefined && !isNonEmptyString(message.payload.attemptID))
      || (message.payload.flowId !== undefined && !isNonEmptyString(message.payload.flowId))
    ) {
      return false;
    }
  }

  if (message.type === 'provider.auth.oauth.cancel') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.providerId)
      || !isNonNegativeInteger(message.payload.method) || message.payload.method > 100
      || !isNonEmptyString(message.payload.flowId)
      || (message.payload.attemptID !== undefined && !isNonEmptyString(message.payload.attemptID))) return false;
  }

  if (message.type === 'provider.auth.disconnect') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.providerId)) {
      return false;
    }
  }

  if (message.type === 'provider.auth.openExternal') {
    if (!isObject(message.payload) || !isBoundedString(message.payload.url, 16_384)) {
      return false;
    }
  }

  if (message.type === 'run.start' || message.type === 'run.queue.add') {
    if (!isRunPromptPayload(message.payload)) {
      return false;
    }
  }

  if (message.type === 'run.queue.update') {
    if (
      !isObject(message.payload)
      || !isNonEmptyString(message.payload.id)
      || !isBoundedString(message.payload.message)
      || message.payload.message.trim().length === 0
    ) {
      return false;
    }
  }

  if (message.type === 'run.queue.remove') {
    if (!isObject(message.payload) || !isNonEmptyString(message.payload.id)) {
      return false;
    }
  }

  if (message.type === 'models.list.byProvider') {
    if (!isObject(message.payload)) {
      return false;
    }

    if (typeof message.payload.providerId !== 'string' || message.payload.providerId.trim().length === 0) {
      return false;
    }

    if (typeof message.payload.forceRefresh !== 'undefined' && typeof message.payload.forceRefresh !== 'boolean') {
      return false;
    }
  }

  return true;
}
