import { readMessageUsage } from '../shared/messageUsage'
import { parseV2Form, v2LegacyQuestions } from '../shared/opencodeV2Form'
import { contentToText, fileNameFromURI, guessMimeType, isNonEmptyString, readArray, readFinite, readNestedRecord, readRecord, readRequiredString, readString, structuredErrorMessage } from './opencodeV2Utils'

type JsonRecord = Record<string, unknown>

export function normalizeSessionMessages(
  value: readonly unknown[],
  sessionID: string
): Array<{ info: JsonRecord; parts: JsonRecord[] }> {
  const result: Array<{ info: JsonRecord; parts: JsonRecord[] }> = [];
  let currentUserMessageID: string | undefined;
  let turnAssistant: { info: JsonRecord; parts: JsonRecord[] } | undefined;

  for (const item of value) {
    const message = readRecord(item);
    if (!message) {
      continue;
    }
    const type = readString(message, 'type');
    const id = readString(message, 'id');
    if (!id) {
      continue;
    }
    const time = readNestedRecord(message, 'time') ?? { created: 0 };
    const completed = readFinite(time.completed);
    if (type === 'user') {
      currentUserMessageID = id;
      result.push({
        info: {
          id,
          sessionID,
          role: 'user',
          time
        },
        parts: userMessageParts(message, sessionID)
      });
      continue;
    }
    if (type === 'assistant') {
      const model = readNestedRecord(message, 'model');
      const content = readArray(message.content);
      const parts = content.map((part, index) =>
        assistantMessagePart(part, id, sessionID, index)
      );
      const errorMessage = structuredErrorMessage(message.error);
      if (errorMessage) {
        parts.push({
          id: `${id}-error`,
          type: 'text',
          text: `\n\n运行错误：${errorMessage}`,
          sessionID,
          messageID: id
        });
      }
      const messageUsage = readMessageUsage(message, id, model);
      if (parts.length === 0 && !messageUsage) {
        continue;
      }
      const normalized = {
        info: {
          id,
          sessionID,
          role: 'assistant',
          ...(currentUserMessageID ? { parentID: currentUserMessageID } : {}),
          agent: readString(message, 'agent'),
          ...(model?.id ? { modelID: readString(model, 'id') } : {}),
          ...(model?.providerID ? { providerID: readString(model, 'providerID') } : {}),
          finish: readString(message, 'finish'),
          ...(messageUsage?.cost !== undefined ? { cost: messageUsage.cost } : {}),
          ...(readRecord(message.tokens) ? { tokens: message.tokens } : {}),
          ...(message.error !== undefined && message.error !== null ? { error: message.error } : {}),
          time: {
            ...time,
            ...(completed !== undefined ? { completed } : {})
          }
        },
        parts
      };
      result.push(normalized);
      turnAssistant = normalized;
      continue;
    }
    if (type === 'idle') {
      const outcome = readString(message, 'outcome');
      if (!['succeeded', 'failed', 'interrupted'].includes(outcome)) continue;
      const errorMessage = structuredErrorMessage(message.error);
      const terminalText = outcome === 'failed'
        ? `\n\n运行错误：${errorMessage || '运行失败。'}`
        : outcome === 'interrupted' ? '\n\n运行已停止。' : undefined;
      if (!turnAssistant && terminalText) {
        turnAssistant = {
          info: {
            id: `${id}-result`, sessionID, role: 'assistant',
            ...(currentUserMessageID ? { parentID: currentUserMessageID } : {}), time
          },
          parts: []
        };
        result.push(turnAssistant);
      }
      if (turnAssistant) {
        turnAssistant.info.turnOutcome = outcome;
        turnAssistant.info.finish = outcome === 'succeeded'
          ? turnAssistant.info.finish || 'stop' : outcome;
        turnAssistant.info.time = {
          ...readRecord(turnAssistant.info.time),
          completed: readFinite(time.created)
        };
        if (message.error !== undefined && message.error !== null) turnAssistant.info.error = message.error;
        if (terminalText && !turnAssistant.parts.some((part) => part.text === terminalText)) {
          turnAssistant.parts.push({
            id: `${id}-outcome`, type: 'text', text: terminalText,
            sessionID, messageID: turnAssistant.info.id
          });
        }
      }
      // Keep the native marker in the data contract for recovery/export. The
      // transcript renderer hides it after applying its outcome above.
      result.push({
        info: { ...message, sessionID, ...(currentUserMessageID ? { parentID: currentUserMessageID } : {}) },
        parts: []
      });
      turnAssistant = undefined;
      continue;
    }
    if (type === 'shell') {
      result.push({
        info: {
          id,
          sessionID,
          role: 'assistant',
          ...(currentUserMessageID ? { parentID: currentUserMessageID } : {}),
          time
        },
        parts: [
          {
            id,
            sessionID,
            messageID: id,
            type: 'tool',
            tool: 'shell',
            state: {
              status: readString(message, 'status') || 'unknown',
              input: { command: readString(message, 'command') },
              output: shellOutput(message)
            }
          }
        ]
      });
    }
  }

  return result;
}

export function normalizeSessionInfo(value: unknown): JsonRecord {
  const info = readRecord(value) ?? {};
  const time = readNestedRecord(info, 'time') ?? {};
  const location = readNestedRecord(info, 'location');
  return {
    ...info,
    id: readString(info, 'id'),
    title: readString(info, 'title') || readString(info, 'id'),
    directory: readString(location, 'directory'),
    time: {
      created: readFinite(time.created),
      updated: readFinite(time.updated),
      ...(readFinite(time.idle) !== undefined ? { idle: readFinite(time.idle) } : {})
    }
  };
}

export function normalizeFileDiffs(value: unknown): unknown[] {
  return readArray(value).flatMap((item) => {
    const diff = readRecord(item);
    if (!diff || !isNonEmptyString(diff.file) || !isNonEmptyString(diff.patch)) {
      return [];
    }
    return [
      {
        file: diff.file,
        patch: diff.patch,
        additions: readFinite(diff.additions) ?? 0,
        deletions: readFinite(diff.deletions) ?? 0,
        status: readString(diff, 'status')
      }
    ];
  });
}

export function userMessageParts(message: JsonRecord, sessionID: string): JsonRecord[] {
  const id = readRequiredString(message, 'id');
  const parts: JsonRecord[] = [];
  const files = readArray(message.files);
  files.forEach((value, index) => {
    const file = readRecord(value);
    const url = readString(file, 'uri');
    if (!url) return;
    parts.push({
      id: `${id}-file-${String(index)}`,
      type: 'file',
      url,
      filename: readString(file, 'name') || fileNameFromURI(url),
      mime: guessMimeType(url),
      sessionID,
      messageID: id
    });
  });
  parts.push({
    id: `${id}-text`,
    type: 'text',
    text: readString(message, 'text'),
    sessionID,
    messageID: id
  });
  return parts;
}

export function assistantMessagePart(
  value: unknown,
  messageID: string,
  sessionID: string,
  ordinal: number
): JsonRecord {
  const part = readRecord(value) ?? {};
  const type = readString(part, 'type');
  const id = `${messageID}-${type || 'part'}-${String(ordinal)}`;
  if (type === 'text') {
    return {
      id,
      type: 'text',
      text: readString(part, 'text'),
      ...(part.synthetic === true ? { synthetic: true } : {}),
      sessionID,
      messageID
    };
  }
  if (type === 'reasoning') {
    return {
      id,
      type: 'reasoning',
      text: readString(part, 'text'),
      time: readRecord(part.time) ?? {},
      sessionID,
      messageID
    };
  }
  if (type === 'tool') {
    const state = readRecord(part.state) ?? {};
    return {
      id,
      type: 'tool',
      tool: readString(part, 'name') || 'tool',
      callID: readString(part, 'id'),
      state: {
        ...state,
        ...(contentToText(state.content) !== undefined
          ? { output: contentToText(state.content) }
          : {})
      },
      time: readRecord(part.time) ?? {},
      sessionID,
      messageID
    };
  }
  return {
    id,
    type,
    ...part,
    sessionID,
    messageID
  };
}

export function shellOutput(message: JsonRecord): string {
  const output = readRecord(message.output);
  if (output) {
    return readString(output, 'text') || contentToText(output) || '';
  }
  return typeof message.output === 'string' ? message.output : '';
}

export function promptFromV1Body(body: JsonRecord): {
  id?: string;
  text: string;
  files: JsonRecord[];
  delivery: 'steer' | 'queue';
} {
  const parts = readArray(body.parts);
  const text = parts
    .filter((part) => readString(part, 'type') === 'text')
    .map((part) => readString(part, 'text'))
    .join('');
  const files = parts.flatMap((value) => {
    const part = readRecord(value);
    if (!part) return [];
    const uri = readString(part, 'url');
    if (!uri) return [];
    return [
      {
        uri,
        ...(isNonEmptyString(part.filename) ? { name: part.filename } : {}),
        ...(isNonEmptyString(part.mime) ? { description: part.mime } : {})
      }
    ];
  });
  return {
    ...(isNonEmptyString(body.messageID) ? { id: body.messageID } : {}),
    text,
    files,
    delivery: isNonEmptyString(body.messageID) ? 'queue' : 'steer'
  };
}

export function normalizePermissionRequest(value: unknown): JsonRecord {
  const request = readRecord(value) ?? {};
  return {
    ...request,
    permission: readString(request, 'action') || 'tool',
    patterns: readArray(request.resources).filter((item): item is string => typeof item === 'string')
  };
}

export function normalizeQuestionForm(value: unknown): JsonRecord | undefined {
  const form = parseV2Form(value);
  return form ? {
    id: form.id, sessionID: form.sessionID, title: form.title,
    metadata: form.metadata, questions: v2LegacyQuestions(form), form
  } : undefined;
}
