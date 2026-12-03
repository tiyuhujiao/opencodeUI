type JsonRecord = Record<string, unknown>

export function oauthAbortError(): Error {
  const error = new Error('OpenCode OAuth authorization was cancelled.');
  error.name = 'AbortError';
  return error;
}

export function readData(value: unknown): unknown {
  return readRecord(value)?.data;
}

export function readNested(value: unknown, key: string): unknown {
  return readRecord(value)?.[key];
}

export function readNestedRecord(value: unknown, key: string): JsonRecord | undefined {
  return readRecord(readNested(value, key));
}

export function readNestedString(value: unknown, key: string): string {
  return readString(value, key) || '';
}

export function readRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

export function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function readRecords(value: unknown): JsonRecord[] {
  const result: JsonRecord[] = [];
  for (const item of readArray(value)) {
    const record = readRecord(item);
    if (record) result.push(record);
  }
  return result;
}

export function readString(value: unknown, key: string): string {
  const record = readRecord(value);
  return record && typeof record[key] === 'string' ? record[key] as string : '';
}

export function readRequiredString(value: unknown, key: string): string {
  const result = readString(value, key);
  if (!result) {
    throw new Error(`OpenCode V2 response is missing ${key}.`);
  }
  return result;
}

export function readFinite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function isRecord(value: unknown): value is JsonRecord {
  return readRecord(value) !== undefined;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function timestampToIso(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return new Date(0).toISOString();
}

export function fileNameFromURI(uri: string): string {
  try {
    const pathname = new URL(uri).pathname;
    return decodeURIComponent(pathname.split('/').pop() ?? 'attachment');
  } catch {
    return uri.split(/[\\/]/).pop() || 'attachment';
  }
}

export function guessMimeType(uri: string): string {
  const name = fileNameFromURI(uri).toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.webp')) return 'image/webp';
  return 'text/plain';
}

export function contentToText(value: unknown): string | undefined {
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

export function structuredErrorMessage(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const message =
    readString(value, 'message') || readString(value, 'type');
  return message.trim() || undefined;
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(oauthAbortError());
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(oauthAbortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
