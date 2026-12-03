"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSessionMessages = normalizeSessionMessages;
exports.normalizeSessionInfo = normalizeSessionInfo;
exports.normalizeFileDiffs = normalizeFileDiffs;
exports.userMessageParts = userMessageParts;
exports.assistantMessagePart = assistantMessagePart;
exports.shellOutput = shellOutput;
exports.promptFromV1Body = promptFromV1Body;
exports.normalizePermissionRequest = normalizePermissionRequest;
exports.normalizeQuestionForm = normalizeQuestionForm;
const messageUsage_1 = require("../shared/messageUsage");
const opencodeV2Form_1 = require("../shared/opencodeV2Form");
const opencodeV2Utils_1 = require("./opencodeV2Utils");
function normalizeSessionMessages(value, sessionID) {
    const result = [];
    let currentUserMessageID;
    let turnAssistant;
    for (const item of value) {
        const message = (0, opencodeV2Utils_1.readRecord)(item);
        if (!message) {
            continue;
        }
        const type = (0, opencodeV2Utils_1.readString)(message, 'type');
        const id = (0, opencodeV2Utils_1.readString)(message, 'id');
        if (!id) {
            continue;
        }
        const time = (0, opencodeV2Utils_1.readNestedRecord)(message, 'time') ?? { created: 0 };
        const completed = (0, opencodeV2Utils_1.readFinite)(time.completed);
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
            const model = (0, opencodeV2Utils_1.readNestedRecord)(message, 'model');
            const content = (0, opencodeV2Utils_1.readArray)(message.content);
            const parts = content.map((part, index) => assistantMessagePart(part, id, sessionID, index));
            const errorMessage = (0, opencodeV2Utils_1.structuredErrorMessage)(message.error);
            if (errorMessage) {
                parts.push({
                    id: `${id}-error`,
                    type: 'text',
                    text: `\n\n运行错误：${errorMessage}`,
                    sessionID,
                    messageID: id
                });
            }
            const messageUsage = (0, messageUsage_1.readMessageUsage)(message, id, model);
            if (parts.length === 0 && !messageUsage) {
                continue;
            }
            const normalized = {
                info: {
                    id,
                    sessionID,
                    role: 'assistant',
                    ...(currentUserMessageID ? { parentID: currentUserMessageID } : {}),
                    agent: (0, opencodeV2Utils_1.readString)(message, 'agent'),
                    ...(model?.id ? { modelID: (0, opencodeV2Utils_1.readString)(model, 'id') } : {}),
                    ...(model?.providerID ? { providerID: (0, opencodeV2Utils_1.readString)(model, 'providerID') } : {}),
                    finish: (0, opencodeV2Utils_1.readString)(message, 'finish'),
                    ...(messageUsage?.cost !== undefined ? { cost: messageUsage.cost } : {}),
                    ...((0, opencodeV2Utils_1.readRecord)(message.tokens) ? { tokens: message.tokens } : {}),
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
            const outcome = (0, opencodeV2Utils_1.readString)(message, 'outcome');
            if (!['succeeded', 'failed', 'interrupted'].includes(outcome))
                continue;
            const errorMessage = (0, opencodeV2Utils_1.structuredErrorMessage)(message.error);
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
                    ...(0, opencodeV2Utils_1.readRecord)(turnAssistant.info.time),
                    completed: (0, opencodeV2Utils_1.readFinite)(time.created)
                };
                if (message.error !== undefined && message.error !== null)
                    turnAssistant.info.error = message.error;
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
                            status: (0, opencodeV2Utils_1.readString)(message, 'status') || 'unknown',
                            input: { command: (0, opencodeV2Utils_1.readString)(message, 'command') },
                            output: shellOutput(message)
                        }
                    }
                ]
            });
        }
    }
    return result;
}
function normalizeSessionInfo(value) {
    const info = (0, opencodeV2Utils_1.readRecord)(value) ?? {};
    const time = (0, opencodeV2Utils_1.readNestedRecord)(info, 'time') ?? {};
    const location = (0, opencodeV2Utils_1.readNestedRecord)(info, 'location');
    return {
        ...info,
        id: (0, opencodeV2Utils_1.readString)(info, 'id'),
        title: (0, opencodeV2Utils_1.readString)(info, 'title') || (0, opencodeV2Utils_1.readString)(info, 'id'),
        directory: (0, opencodeV2Utils_1.readString)(location, 'directory'),
        time: {
            created: (0, opencodeV2Utils_1.readFinite)(time.created),
            updated: (0, opencodeV2Utils_1.readFinite)(time.updated),
            ...((0, opencodeV2Utils_1.readFinite)(time.idle) !== undefined ? { idle: (0, opencodeV2Utils_1.readFinite)(time.idle) } : {})
        }
    };
}
function normalizeFileDiffs(value) {
    return (0, opencodeV2Utils_1.readArray)(value).flatMap((item) => {
        const diff = (0, opencodeV2Utils_1.readRecord)(item);
        if (!diff || !(0, opencodeV2Utils_1.isNonEmptyString)(diff.file) || !(0, opencodeV2Utils_1.isNonEmptyString)(diff.patch)) {
            return [];
        }
        return [
            {
                file: diff.file,
                patch: diff.patch,
                additions: (0, opencodeV2Utils_1.readFinite)(diff.additions) ?? 0,
                deletions: (0, opencodeV2Utils_1.readFinite)(diff.deletions) ?? 0,
                status: (0, opencodeV2Utils_1.readString)(diff, 'status')
            }
        ];
    });
}
function userMessageParts(message, sessionID) {
    const id = (0, opencodeV2Utils_1.readRequiredString)(message, 'id');
    const parts = [];
    const files = (0, opencodeV2Utils_1.readArray)(message.files);
    files.forEach((value, index) => {
        const file = (0, opencodeV2Utils_1.readRecord)(value);
        const url = (0, opencodeV2Utils_1.readString)(file, 'uri');
        if (!url)
            return;
        parts.push({
            id: `${id}-file-${String(index)}`,
            type: 'file',
            url,
            filename: (0, opencodeV2Utils_1.readString)(file, 'name') || (0, opencodeV2Utils_1.fileNameFromURI)(url),
            mime: (0, opencodeV2Utils_1.guessMimeType)(url),
            sessionID,
            messageID: id
        });
    });
    parts.push({
        id: `${id}-text`,
        type: 'text',
        text: (0, opencodeV2Utils_1.readString)(message, 'text'),
        sessionID,
        messageID: id
    });
    return parts;
}
function assistantMessagePart(value, messageID, sessionID, ordinal) {
    const part = (0, opencodeV2Utils_1.readRecord)(value) ?? {};
    const type = (0, opencodeV2Utils_1.readString)(part, 'type');
    const id = `${messageID}-${type || 'part'}-${String(ordinal)}`;
    if (type === 'text') {
        return {
            id,
            type: 'text',
            text: (0, opencodeV2Utils_1.readString)(part, 'text'),
            ...(part.synthetic === true ? { synthetic: true } : {}),
            sessionID,
            messageID
        };
    }
    if (type === 'reasoning') {
        return {
            id,
            type: 'reasoning',
            text: (0, opencodeV2Utils_1.readString)(part, 'text'),
            time: (0, opencodeV2Utils_1.readRecord)(part.time) ?? {},
            sessionID,
            messageID
        };
    }
    if (type === 'tool') {
        const state = (0, opencodeV2Utils_1.readRecord)(part.state) ?? {};
        return {
            id,
            type: 'tool',
            tool: (0, opencodeV2Utils_1.readString)(part, 'name') || 'tool',
            callID: (0, opencodeV2Utils_1.readString)(part, 'id'),
            state: {
                ...state,
                ...((0, opencodeV2Utils_1.contentToText)(state.content) !== undefined
                    ? { output: (0, opencodeV2Utils_1.contentToText)(state.content) }
                    : {})
            },
            time: (0, opencodeV2Utils_1.readRecord)(part.time) ?? {},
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
function shellOutput(message) {
    const output = (0, opencodeV2Utils_1.readRecord)(message.output);
    if (output) {
        return (0, opencodeV2Utils_1.readString)(output, 'text') || (0, opencodeV2Utils_1.contentToText)(output) || '';
    }
    return typeof message.output === 'string' ? message.output : '';
}
function promptFromV1Body(body) {
    const parts = (0, opencodeV2Utils_1.readArray)(body.parts);
    const text = parts
        .filter((part) => (0, opencodeV2Utils_1.readString)(part, 'type') === 'text')
        .map((part) => (0, opencodeV2Utils_1.readString)(part, 'text'))
        .join('');
    const files = parts.flatMap((value) => {
        const part = (0, opencodeV2Utils_1.readRecord)(value);
        if (!part)
            return [];
        const uri = (0, opencodeV2Utils_1.readString)(part, 'url');
        if (!uri)
            return [];
        return [
            {
                uri,
                ...((0, opencodeV2Utils_1.isNonEmptyString)(part.filename) ? { name: part.filename } : {}),
                ...((0, opencodeV2Utils_1.isNonEmptyString)(part.mime) ? { description: part.mime } : {})
            }
        ];
    });
    return {
        ...((0, opencodeV2Utils_1.isNonEmptyString)(body.messageID) ? { id: body.messageID } : {}),
        text,
        files,
        delivery: (0, opencodeV2Utils_1.isNonEmptyString)(body.messageID) ? 'queue' : 'steer'
    };
}
function normalizePermissionRequest(value) {
    const request = (0, opencodeV2Utils_1.readRecord)(value) ?? {};
    return {
        ...request,
        permission: (0, opencodeV2Utils_1.readString)(request, 'action') || 'tool',
        patterns: (0, opencodeV2Utils_1.readArray)(request.resources).filter((item) => typeof item === 'string')
    };
}
function normalizeQuestionForm(value) {
    const form = (0, opencodeV2Form_1.parseV2Form)(value);
    return form ? {
        id: form.id, sessionID: form.sessionID, title: form.title,
        metadata: form.metadata, questions: (0, opencodeV2Form_1.v2LegacyQuestions)(form), form
    } : undefined;
}
//# sourceMappingURL=opencodeV2Messages.js.map