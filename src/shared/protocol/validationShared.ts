import { isPlanExecutionContext } from "../plans";
import type { ResourceConfigurationKind, ResourceConfigurationSource, ResourceDefinitionKind } from "../resourceConfiguration";
import type { InlineDiffFileSummary } from "./files";
import type { ProviderUpstreamModel } from "./providers";
import { isProviderSettingsScope } from "./providerValidation";
import type { ActiveRunSnapshot, QueuedPromptSummary, RunQueueState } from "./run";
import type { RunPromptPayload } from "./requests";
import { isBoundedString, isNonEmptyString, isNonNegativeInteger, isObject, isStringArray } from "./validationUtils";

export function isPlanIdentifier(value: unknown): value is string {
  return isBoundedString(value, 256) && value.trim().length > 0 && !value.includes('\0');
}

export function isPlanPayload(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return isObject(value) && Object.keys(value).every((key) => keys.includes(key));
}

export function isPlanActiveSnapshot(value: unknown): value is ActiveRunSnapshot {
  return isObject(value) && isPlanIdentifier(value.requestId)
    && isNonNegativeInteger(value.revision)
    && typeof value.startedAt === 'number' && Number.isFinite(value.startedAt) && value.startedAt >= 0
    && (value.sessionId === undefined || isPlanIdentifier(value.sessionId))
    && isBoundedString(value.promptText, 200_000)
    && isBoundedString(value.placeholderTitle, 4096)
    && typeof value.startedNewSession === 'boolean'
    && Array.isArray(value.transcript) && value.transcript.length <= 20_000
    && value.transcript.every((message) => isObject(message)
      && (message.role === 'user' || message.role === 'assistant' || message.role === 'unknown')
      && Array.isArray(message.parts))
    && isNonNegativeInteger(value.assistantIndex)
    && value.assistantIndex < value.transcript.length
    && isObject(value.transcript[value.assistantIndex])
    && value.transcript[value.assistantIndex].role === 'assistant'
    && isPlanExecutionContext(value.planExecution);
}

export function isResourceConfigurationKind(value: unknown): value is ResourceConfigurationKind {
  return value === 'agents' || value === 'skills' || value === 'mcp';
}

export function isResourceDefinitionKind(value: unknown): value is ResourceDefinitionKind {
  return value === 'agent' || value === 'skill' || value === 'config';
}

export function isResourceSourceId(value: unknown): value is string {
  return isBoundedString(value, 256) && value.trim().length > 0 && !value.includes('\0');
}

export function isResourceConfigurationSource(value: unknown): value is ResourceConfigurationSource {
  return isObject(value)
    && !Array.isArray(value)
    && isResourceSourceId(value.id)
    && isResourceDefinitionKind(value.kind)
    && (isProviderSettingsScope(value.scope) || value.scope === 'other')
    && isBoundedString(value.name, 4096)
    && value.name.trim().length > 0
    && (value.path === undefined || (isBoundedString(value.path, 16_384)
      && value.path.trim().length > 0 && !value.path.includes('\0')))
    && typeof value.exists === 'boolean';
}

export function isResourcePosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000_000;
}

export function isQueuedPromptSummary(value: unknown): value is QueuedPromptSummary {
  return isObject(value)
    && isNonEmptyString(value.id)
    && isBoundedString(value.message)
    && value.message.trim().length > 0
    && typeof value.createdAt === 'number'
    && Number.isFinite(value.createdAt)
    && value.createdAt >= 0
    && isNonNegativeInteger(value.attachmentCount)
    && typeof value.locked === 'boolean'
    && (value.commandName === undefined || isNonEmptyString(value.commandName));
}

export function isRunQueueState(value: unknown): value is RunQueueState {
  return isObject(value)
    && Array.isArray(value.items)
    && value.items.length <= 500
    && value.items.every(isQueuedPromptSummary);
}

export function isRunPromptPayload(value: unknown): value is RunPromptPayload {
  if (
    !isObject(value)
    || !isNonEmptyString(value.message)
    || !isNonEmptyString(value.model)
    || !isNonEmptyString(value.agent)
  ) {
    return false;
  }

  if (value.sessionId !== undefined && !isNonEmptyString(value.sessionId)) {
    return false;
  }
  if (value.title !== undefined && typeof value.title !== 'string') {
    return false;
  }
  if (value.thinking !== undefined && typeof value.thinking !== 'boolean') {
    return false;
  }
  if (value.variant !== undefined && typeof value.variant !== 'string') {
    return false;
  }
  if (value.files !== undefined) {
    if (
      !isStringArray(value.files, 100, 16_384)
      || value.files.some((file) => file.trim().length === 0)
    ) {
      return false;
    }
  }
  if (value.command !== undefined) {
    if (
      !isObject(value.command)
      || !isNonEmptyString(value.command.name)
      || typeof value.command.arguments !== 'string'
    ) {
      return false;
    }
  }
  return true;
}

export function isProviderUpstreamModel(value: unknown): value is ProviderUpstreamModel {
  return isObject(value)
    && isNonEmptyString(value.id)
    && isBoundedString(value.id, 512)
    && isBoundedString(value.name, 1024)
    && isBoundedString(value.description, 4096)
    && isBoundedString(value.ownedBy, 512)
    && isBoundedString(value.createdAt, 128)
    && (value.contextWindow === null || (isNonNegativeInteger(value.contextWindow) && value.contextWindow > 0))
    && (value.maxOutputTokens === null || (isNonNegativeInteger(value.maxOutputTokens) && value.maxOutputTokens > 0));
}

export function isInlineDiffFileSummary(value: unknown): value is InlineDiffFileSummary {
  if (!isObject(value)) {
    return false;
  }

  return isNonEmptyString(value.fileId)
    && isNonNegativeInteger(value.revision)
    && isNonEmptyString(value.path)
    && isNonEmptyString(value.displayPath)
    && isNonNegativeInteger(value.additions)
    && isNonNegativeInteger(value.deletions)
    && isNonNegativeInteger(value.hunks)
    && ['pending', 'stale', 'unavailable'].includes(String(value.status))
    && (typeof value.reason === 'undefined' || typeof value.reason === 'string');
}
