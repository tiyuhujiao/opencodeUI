"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.oauthAbortError = oauthAbortError;
exports.readData = readData;
exports.readNested = readNested;
exports.readNestedRecord = readNestedRecord;
exports.readNestedString = readNestedString;
exports.readRecord = readRecord;
exports.readArray = readArray;
exports.readRecords = readRecords;
exports.readString = readString;
exports.readRequiredString = readRequiredString;
exports.readFinite = readFinite;
exports.isRecord = isRecord;
exports.isNonEmptyString = isNonEmptyString;
exports.timestampToIso = timestampToIso;
exports.fileNameFromURI = fileNameFromURI;
exports.guessMimeType = guessMimeType;
exports.contentToText = contentToText;
exports.structuredErrorMessage = structuredErrorMessage;
exports.delay = delay;
function oauthAbortError() {
    const error = new Error('OpenCode OAuth authorization was cancelled.');
    error.name = 'AbortError';
    return error;
}
function readData(value) {
    return readRecord(value)?.data;
}
function readNested(value, key) {
    return readRecord(value)?.[key];
}
function readNestedRecord(value, key) {
    return readRecord(readNested(value, key));
}
function readNestedString(value, key) {
    return readString(value, key) || '';
}
function readRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function readArray(value) {
    return Array.isArray(value) ? value : [];
}
function readRecords(value) {
    const result = [];
    for (const item of readArray(value)) {
        const record = readRecord(item);
        if (record)
            result.push(record);
    }
    return result;
}
function readString(value, key) {
    const record = readRecord(value);
    return record && typeof record[key] === 'string' ? record[key] : '';
}
function readRequiredString(value, key) {
    const result = readString(value, key);
    if (!result) {
        throw new Error(`OpenCode V2 response is missing ${key}.`);
    }
    return result;
}
function readFinite(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function isRecord(value) {
    return readRecord(value) !== undefined;
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
function timestampToIso(value) {
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return new Date(value).toISOString();
    }
    return new Date(0).toISOString();
}
function fileNameFromURI(uri) {
    try {
        const pathname = new URL(uri).pathname;
        return decodeURIComponent(pathname.split('/').pop() ?? 'attachment');
    }
    catch {
        return uri.split(/[\\/]/).pop() || 'attachment';
    }
}
function guessMimeType(uri) {
    const name = fileNameFromURI(uri).toLowerCase();
    if (name.endsWith('.png'))
        return 'image/png';
    if (name.endsWith('.jpg') || name.endsWith('.jpeg'))
        return 'image/jpeg';
    if (name.endsWith('.gif'))
        return 'image/gif';
    if (name.endsWith('.webp'))
        return 'image/webp';
    return 'text/plain';
}
function contentToText(value) {
    if (typeof value === 'string') {
        return value;
    }
    const parts = readArray(value);
    if (parts.length === 0) {
        return undefined;
    }
    return parts
        .map((part) => readString(part, 'text'))
        .filter(Boolean)
        .join('\n');
}
function structuredErrorMessage(value) {
    if (typeof value === 'string' && value.trim()) {
        return value.trim();
    }
    if (!isRecord(value)) {
        return undefined;
    }
    const message = readString(value, 'message') || readString(value, 'type');
    return message.trim() || undefined;
}
function delay(ms, signal) {
    if (signal?.aborted)
        return Promise.reject(oauthAbortError());
    return new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(oauthAbortError()); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        signal?.addEventListener('abort', abort, { once: true });
    });
}
//# sourceMappingURL=opencodeV2Utils.js.map