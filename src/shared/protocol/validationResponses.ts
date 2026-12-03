import { isEditorTaskDraft } from "../editorContext";
import { isPlanExecutionContext, isPlanListSnapshot, isPlanPreparation, isPlanSourcePreview, isPlanSummary } from "../plans";
import { isProviderSettingsCatalogModel, isProviderSettingsScope, isProviderSettingsSnapshot } from "./providerValidation";
import type { ExtensionResponseMessage } from "./responses";
import { isBoundedString, isNonEmptyString, isNonNegativeInteger, isObject } from "./validationUtils";
import { isPlanActiveSnapshot, isPlanIdentifier, isProviderUpstreamModel, isResourceConfigurationKind, isResourceConfigurationSource, isResourcePosition, isResourceSourceId, isRunQueueState } from "./validationShared";
import { isInlineDiffFileSummary } from "./validationShared";

const EXTENSION_RESPONSE_TYPE_SET = new Set<string>([
  'webview.ready.ack',
  'composer.draft',
  'sessions.list.response',
  'sessions.search.response',
  'session.export.response',
  'session.export.markdown.response',
  'subtask.transcript.response',
  'session.timeline.response',
  'session.undo.response',
  'session.revert.response',
  'session.redo.response',
  'session.fork.response',
  'session.delete.response',
  'file.open.response',
  'inlineDiff.open.response',
  'inlineDiff.resolve.response',
  'inlineDiff.dismiss.response',
  'inlineDiff.state',
  'tempfile.write.response',
  'providers.list.response',
  'models.list.response',
  'provider.settings.get.response',
  'provider.settings.models.response',
  'provider.settings.upstreamModels.response',
  'provider.settings.save.response',
  'provider.settings.delete.response',
  'provider.settings.openConfig.response',
  'provider.auth.api.response',
  'provider.auth.oauth.authorize.response',
  'provider.auth.oauth.callback.response',
  'provider.auth.oauth.cancel.response',
  'provider.auth.disconnect.response',
  'provider.auth.openExternal.response',
  'agents.list.response',
  'composer.resources.list.response',
  'resources.config.list.response',
  'resources.config.open.response',
  'resources.config.create.response',
  'resources.config.validate.response',
  'plans.list.response',
  'plans.source.response',
  'plans.create.response',
  'plans.open.response',
  'plans.prepare.response',
  'plans.execute.response',
  'mcp.setEnabled.response',
  'workspace.resources.search.response',
  'workspace.resources.resolve.response',
  'run.start.response',
  'run.queue.add.response',
  'run.queue.update.response',
  'run.queue.remove.response',
  'run.queue.state',
  'run.stop.response',
  'permission.reply.response',
  'question.reply.response',
  'question.reject.response',
  'run.event',
  'run.snapshot',
  'selfcheck.response',
  'webview.error'
]);

export function isExtensionResponseMessage(message: unknown): message is ExtensionResponseMessage {
  if (!isObject(message)) {
    return false;
  }

  if (typeof message.type !== 'string' || !EXTENSION_RESPONSE_TYPE_SET.has(message.type)) {
    return false;
  }

  if (typeof message.requestId !== 'string' || message.requestId.length === 0) {
    return false;
  }

  if (typeof message.ok !== 'boolean') {
    return false;
  }

  if (message.type === 'composer.draft') {
    return message.ok === true && isEditorTaskDraft(message.payload);
  }

  if (message.type === 'resources.config.list.response') {
    const payload = message.payload;
    if (message.ok !== true || !isObject(payload) || !isResourceConfigurationKind(payload.kind)
      || !isObject(payload.snapshot)) {
      return false;
    }
    const snapshot = payload.snapshot;
    return Array.isArray(snapshot.sources) && snapshot.sources.length <= 2000
      && snapshot.sources.every(isResourceConfigurationSource)
      && typeof snapshot.workspaceAvailable === 'boolean'
      && typeof snapshot.canCreate === 'boolean'
      && typeof snapshot.truncated === 'boolean'
      && Array.isArray(snapshot.errors) && snapshot.errors.length <= 20
      && snapshot.errors.every((error) => isBoundedString(error, 4096));
  }

  if (message.type === 'resources.config.create.response') {
    return message.ok === true && isObject(message.payload)
      && isResourceConfigurationSource(message.payload.source);
  }

  if (message.type === 'resources.config.open.response') {
    return message.ok === true && isObject(message.payload)
      && isResourceSourceId(message.payload.sourceId)
      && isBoundedString(message.payload.path, 16_384)
      && message.payload.path.trim().length > 0;
  }

  if (message.type === 'resources.config.validate.response') {
    return message.ok === true && isObject(message.payload)
      && isResourceSourceId(message.payload.sourceId)
      && isBoundedString(message.payload.path, 16_384)
      && typeof message.payload.dirty === 'boolean'
      && Array.isArray(message.payload.diagnostics) && message.payload.diagnostics.length <= 20
      && message.payload.diagnostics.every((diagnostic) => isObject(diagnostic)
        && isResourcePosition(diagnostic.line) && isResourcePosition(diagnostic.column)
        && isBoundedString(diagnostic.message, 4096));
  }

  if (message.type === 'plans.list.response') {
    return message.ok === true && isObject(message.payload) && isPlanListSnapshot(message.payload.snapshot);
  }

  if (message.type === 'plans.source.response') {
    return message.ok === true && isPlanSourcePreview(message.payload);
  }

  if (message.type === 'plans.create.response') {
    return message.ok === true && isObject(message.payload) && isPlanSummary(message.payload.plan);
  }

  if (message.type === 'plans.open.response') {
    return message.ok === true && isObject(message.payload) && isPlanIdentifier(message.payload.id)
      && isBoundedString(message.payload.path, 16_384)
      && message.payload.path.trim().length > 0 && !message.payload.path.includes('\0');
  }

  if (message.type === 'plans.prepare.response') {
    return message.ok === true && isPlanPreparation(message.payload);
  }

  if (message.type === 'plans.execute.response') {
    return message.ok === true && isObject(message.payload)
      && isPlanIdentifier(message.payload.planId) && isPlanActiveSnapshot(message.payload.snapshot)
      && message.payload.snapshot.requestId === message.requestId
      && message.payload.snapshot.planExecution?.id === message.payload.planId;
  }

  if (message.type === 'run.event' && message.ok === true
    && isObject(message.payload) && isObject(message.payload.event)
    && message.payload.event.type === 'message.usage') {
    const usage = message.payload.event.usage;
    return isNonNegativeInteger(message.payload.revision)
      && isObject(usage)
      && isBoundedString(usage.messageId, 4096) && usage.messageId.trim().length > 0
      && (usage.model === undefined || isBoundedString(usage.model, 4096))
      && ['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens', 'cost']
        .every((key) => usage[key] === undefined
          || (typeof usage[key] === 'number' && Number.isFinite(usage[key]) && usage[key] >= 0));
  }

  if (message.type === 'webview.ready.ack' || message.type === 'run.snapshot') {
    return message.ok === true
      && isObject(message.payload)
      && isRunQueueState(message.payload.queue)
      && [message.payload.activeRun, message.payload.terminalRun].every((run) =>
        !isObject(run) || run.planExecution === undefined || isPlanExecutionContext(run.planExecution));
  }

  if (message.type === 'sessions.search.response') {
    return message.ok === true
      && isObject(message.payload)
      && isBoundedString(message.payload.query, 256)
      && Array.isArray(message.payload.hits)
      && message.payload.hits.length <= 5000
      && message.payload.hits.every((hit) => isObject(hit)
        && isNonEmptyString(hit.sessionId)
        && isBoundedString(hit.title, 4096)
        && isBoundedString(hit.updated, 256)
        && isNonNegativeInteger(hit.messageIndex)
        && (hit.messageId === undefined || isNonEmptyString(hit.messageId))
        && (hit.role === 'user' || hit.role === 'assistant')
        && isNonNegativeInteger(hit.occurrence)
        && isBoundedString(hit.snippet, 4096)
        && (hit.snippetMatch === undefined || (isObject(hit.snippetMatch)
          && isNonNegativeInteger(hit.snippetMatch.start)
          && isNonNegativeInteger(hit.snippetMatch.end)
          && hit.snippetMatch.end > hit.snippetMatch.start
          && hit.snippetMatch.end <= hit.snippet.length)));
  }

  if (message.type === 'run.queue.state') {
    return message.ok === true && isRunQueueState(message.payload);
  }

  if (message.type === 'run.queue.add.response') {
    return message.ok === true
      && isObject(message.payload)
      && isRunQueueState(message.payload.state);
  }

  if (message.type === 'run.queue.update.response' || message.type === 'run.queue.remove.response') {
    return message.ok === true
      && isObject(message.payload)
      && isRunQueueState(message.payload.state);
  }

  if (message.type === 'subtask.transcript.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.sessionId)
      && Array.isArray(message.payload.messages);
  }

  if (message.type === 'session.revert.response') {
    return message.ok === true
      && isObject(message.payload)
      && typeof message.payload.changed === 'boolean'
      && isNonEmptyString(message.payload.sessionId)
      && (typeof message.payload.revertMessageId === 'undefined' || isNonEmptyString(message.payload.revertMessageId))
      && (typeof message.payload.composerText === 'undefined' || isBoundedString(message.payload.composerText));
  }

  if (message.type === 'session.fork.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.sourceSessionId)
      && isNonEmptyString(message.payload.sessionId);
  }

  if (message.type === 'inlineDiff.open.response' || message.type === 'inlineDiff.dismiss.response') {
    return message.ok === true && isObject(message.payload) && isNonEmptyString(message.payload.fileId);
  }

  if (message.type === 'inlineDiff.resolve.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.fileId)
      && (message.payload.decision === 'accept' || message.payload.decision === 'reject');
  }

  if (message.type === 'inlineDiff.state') {
    if (
      message.ok !== true
      || !isObject(message.payload)
      || !isNonNegativeInteger(message.payload.revision)
      || typeof message.payload.activeRun !== 'boolean'
      || !Array.isArray(message.payload.files)
    ) {
      return false;
    }

    return message.payload.files.every(isInlineDiffFileSummary);
  }

  if (
    message.type === 'provider.settings.get.response'
    || message.type === 'provider.settings.save.response'
    || message.type === 'provider.settings.delete.response'
  ) {
    return message.ok === true && isProviderSettingsSnapshot(message.payload);
  }

  if (message.type === 'provider.settings.models.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.providerId)
      && Array.isArray(message.payload.models)
      && message.payload.models.length <= 1000
      && message.payload.models.every(isProviderSettingsCatalogModel);
  }

  if (message.type === 'provider.settings.upstreamModels.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.providerId)
      && isBoundedString(message.payload.endpoint, 16_384)
      && Array.isArray(message.payload.models)
      && message.payload.models.length <= 5_000
      && message.payload.models.every(isProviderUpstreamModel);
  }

  if (message.type === 'provider.settings.openConfig.response') {
    return message.ok === true
      && isObject(message.payload)
      && isProviderSettingsScope(message.payload.scope)
      && isBoundedString(message.payload.path, 16_384);
  }

  if (
    message.type === 'provider.auth.api.response'
    || message.type === 'provider.auth.oauth.callback.response'
    || message.type === 'provider.auth.oauth.cancel.response'
    || message.type === 'provider.auth.disconnect.response'
  ) {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.providerId);
  }

  if (message.type === 'provider.auth.oauth.authorize.response') {
    return message.ok === true
      && isObject(message.payload)
      && isNonEmptyString(message.payload.providerId)
      && isNonNegativeInteger(message.payload.method)
      && isObject(message.payload.authorization)
      && isBoundedString(message.payload.authorization.url, 16_384)
      && (message.payload.authorization.method === 'auto' || message.payload.authorization.method === 'code')
      && isBoundedString(message.payload.authorization.instructions, 16_384)
      && (message.payload.authorization.attemptID === undefined || isNonEmptyString(message.payload.authorization.attemptID))
      && (message.payload.authorization.time === undefined || (isObject(message.payload.authorization.time)
        && typeof message.payload.authorization.time.created === 'number' && Number.isFinite(message.payload.authorization.time.created)
        && typeof message.payload.authorization.time.expires === 'number' && Number.isFinite(message.payload.authorization.time.expires)));
  }

  if (message.type === 'provider.auth.openExternal.response') {
    return message.ok === true
      && isObject(message.payload)
      && isBoundedString(message.payload.url, 16_384);
  }

  return true;
}
