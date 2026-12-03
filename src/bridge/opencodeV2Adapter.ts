import { posix, win32 } from 'node:path';
import type { OpencodeServeRequestOptions } from './opencodeServeClient';
import {
  clearProviderSnapshot,
  connectionEntries,
  findProviderIntegration,
  loadProviderSnapshot,
  normalizeModelEntry,
  readIntegrationMethods,
  readProviderAuthMethods,
  providerAuthPayload,
  providerPayload
} from './opencodeV2Providers'
import {
  delay,
  isNonEmptyString,
  isRecord,
  oauthAbortError,
  readArray,
  readData,
  readFinite,
  readNested,
  readNestedRecord,
  readNestedString,
  readRecord,
  readRecords,
  readRequiredString,
  readString,
  timestampToIso
} from './opencodeV2Utils'

import { encodeOpencodeDirectory } from './opencodeDirectory';
import {
  isV2FormAnswer, isV2FormFields, parseV2Form, v2LegacyAnswer, validateV2FormAnswer
} from '../shared/opencodeV2Form';
import { normalizeFileDiffs, normalizePermissionRequest, normalizeQuestionForm, normalizeSessionInfo, normalizeSessionMessages, promptFromV1Body } from './opencodeV2Messages'
export { normalizeSessionMessages } from './opencodeV2Messages'

export interface OpencodeV2Endpoint {
  baseUrl: string;
  password?: string;
}

type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

type JsonRecord = Record<string, unknown>;

type OAuthAttempt = {
  key: string;
  scopeKey: string;
  providerID: string;
  methodIndex: number;
  integrationID: string;
  attemptID: string;
  endpoint: OpencodeV2Endpoint;
  cwd?: string;
  controller: AbortController;
  cancelled: boolean;
  cleanup?: Promise<void>;
  callback?: Promise<boolean>;
};

type ProviderSnapshot = {
  providers: JsonRecord[];
  models: JsonRecord[];
  integrations: JsonRecord[];
};

export interface OpencodeV2AdapterState {
  disposed: boolean;
  oauthAttempts: Map<string, OAuthAttempt>;
  providerCache: Map<
    string,
    {
      loadedAt: number;
      promise: Promise<ProviderSnapshot>;
      empty: boolean;
    }
  >;
}

const OAUTH_POLL_INTERVAL_MS = 500;
const OAUTH_ADMISSION_TIMEOUT_MS = 30_000;
const OAUTH_CANCEL_TIMEOUT_MS = 5_000;
const ANSI_ESCAPE_PATTERN = new RegExp('\\x1b\\[[0-?]*[ -/]*[@-~]', 'g');

/**
 * V2 encodes failures as `{_tag, message, kind, field}` JSON. Surfacing that
 * body verbatim turns every error toast into a JSON snippet, so prefer the
 * human-readable `message` and fall back to the tag or the raw text.
 */
export function formatServeErrorBody(text: string, status: number): string {
  const stripped = text.replace(ANSI_ESCAPE_PATTERN, '').trim();
  const fallback = `OpenCode serve 请求失败（${String(status)}）。`;
  if (stripped.length === 0) {
    return fallback;
  }
  try {
    const record = readRecord(JSON.parse(stripped) as unknown);
    if (record) {
      const message = readString(record, 'message');
      const field = readString(record, 'field');
      const tag = readString(record, '_tag');
      if (message) {
        return field ? `${message}（${field}）` : message;
      }
      if (tag) {
        return stripped;
      }
    }
  } catch {
    // Not JSON: the body is already human-readable text.
  }
  return stripped;
}

export function createOpencodeV2AdapterState(): OpencodeV2AdapterState {
  return {
    disposed: false,
    oauthAttempts: new Map(),
    providerCache: new Map()
  };
}

export async function requestOpencodeV2Json(
  state: OpencodeV2AdapterState,
  fetcher: FetchImplementation,
  endpoint: OpencodeV2Endpoint,
  pathname: string,
  options: OpencodeServeRequestOptions | undefined,
  defaultCwd: string | undefined
): Promise<unknown> {
  if (state.disposed) throw oauthAbortError();
  const method = (options?.method ?? 'GET').toUpperCase();
  const url = parseInternalPath(pathname);
  const path = url.pathname;
  const query = url.searchParams;
  const request = createRawRequest(
    fetcher,
    endpoint,
    options,
    defaultCwd,
    requiresProviderLocation(path)
  );

  if (path === '/global/health' && method === 'GET') {
    const info = await request.json('/api/info');
    return {
      healthy: true,
      ...(readString(info, 'version') ? { version: readString(info, 'version') } : {})
    };
  }

  if (path === '/path' && method === 'GET') {
    const location = await request.json('/api/location');
    return { directory: readNestedString(location, 'directory') };
  }

  if (path === '/config/sources' && method === 'GET') {
    const entries = await request.json('/api/config');
    return readArray(entries).flatMap((entry) => {
      const type = readString(entry, 'type');
      const pathname = readString(entry, 'path');
      const absolute = posix.isAbsolute(pathname) ||
        (win32.isAbsolute(pathname) && win32.parse(pathname).root.length > 1);
      if ((type !== 'document' && type !== 'directory') || !absolute || pathname.includes('\0')) {
        return [];
      }
      return [{ type, path: pathname }];
    });
  }

  if (path === '/config/reload' && method === 'POST') {
    return request.noContent('/api/location/reload', { method: 'POST' });
  }

  if (path === '/session/status' && method === 'GET') {
    const payload = await request.json('/api/session/active');
    const data = readRecord(payload)?.data;
    if (!isRecord(data)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(data).flatMap(([sessionID, value]) => {
        const type = readString(value, 'type');
        return type === 'running' ? [[sessionID, { type: 'busy' }]] : [];
      })
    );
  }

  if (path === '/session' && method === 'GET') {
    return listSessions(request, options, defaultCwd);
  }

  if (path === '/session' && method === 'POST') {
    const body = parseBody(options?.body);
    const directory =
      options?.includeCwd === false ? undefined : options?.cwd ?? defaultCwd;
    const payload = await request.json('/api/session', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        ...(body.location === undefined && directory
          ? { location: { directory } }
          : {})
      })
    });
    return normalizeSessionInfo(readData(payload));
  }

  const sessionMatch = /^\/session\/([^/]+)$/.exec(path);
  if (sessionMatch && method === 'GET') {
    const payload = await request.json(
      `/api/session/${encodeURIComponent(decodeURIComponent(sessionMatch[1]))}`
    );
    return normalizeSessionInfo(readData(payload));
  }
  if (sessionMatch && method === 'DELETE') {
    return request.json(
      `/api/session/${encodeURIComponent(decodeURIComponent(sessionMatch[1]))}`,
      { method: 'DELETE' }
    );
  }

  const messagesMatch = /^\/session\/([^/]+)\/message$/.exec(path);
  if (messagesMatch && method === 'GET') {
    const sessionID = decodeURIComponent(messagesMatch[1]);
    return requestAllMessages(request, sessionID);
  }

  const exportMatch = /^\/session\/([^/]+)\/export$/.exec(path);
  if (exportMatch && method === 'GET') {
    const sessionID = decodeURIComponent(exportMatch[1]);
    const payload = await request.json(
      `/api/experimental/session/${encodeURIComponent(sessionID)}/export?sanitize=false`
    );
    const transfer = readData(payload);
    return {
      info: normalizeSessionInfo(readNested(transfer, 'info')),
      messages: normalizeSessionMessages(readArray(readNested(transfer, 'messages')), sessionID)
    };
  }

  const diffMatch = /^\/session\/([^/]+)\/diff$/.exec(path);
  if (diffMatch && method === 'GET') {
    const sessionID = decodeURIComponent(diffMatch[1]);
    const params = new URLSearchParams();
    const from = query.get('messageID') ?? query.get('from');
    const to = query.get('to');
    const context = query.get('context');
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (context) params.set('context', context);
    const payload = await request.json(
      `/api/session/${encodeURIComponent(sessionID)}/diff${queryString(params)}`
    );
    return normalizeFileDiffs(readData(payload));
  }

  const revertMatch = /^\/session\/([^/]+)\/revert$/.exec(path);
  if (revertMatch && method === 'POST') {
    const sessionID = decodeURIComponent(revertMatch[1]);
    const body = parseBody(options?.body);
    await request.json(`/api/session/${encodeURIComponent(sessionID)}/revert/stage`, {
      method: 'POST',
      body: JSON.stringify({
        messageID: body.messageID,
        files: true
      })
    });
    const updated = await request.json(`/api/session/${encodeURIComponent(sessionID)}`);
    return normalizeSessionInfo(readData(updated));
  }

  const unrevertMatch = /^\/session\/([^/]+)\/unrevert$/.exec(path);
  if (unrevertMatch && method === 'POST') {
    const sessionID = decodeURIComponent(unrevertMatch[1]);
    await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/revert`, {
      method: 'DELETE'
    });
    const updated = await request.json(`/api/session/${encodeURIComponent(sessionID)}`);
    return normalizeSessionInfo(readData(updated));
  }

  const forkMatch = /^\/session\/([^/]+)\/fork$/.exec(path);
  if (forkMatch && method === 'POST') {
    const sessionID = decodeURIComponent(forkMatch[1]);
    const body = parseBody(options?.body);
    const payload = await request.json(`/api/session/${encodeURIComponent(sessionID)}/fork`, {
      method: 'POST',
      body: JSON.stringify(isNonEmptyString(body.messageID) ? { before: body.messageID } : {})
    });
    return normalizeSessionInfo(readData(payload));
  }

  const abortMatch = /^\/session\/([^/]+)\/abort$/.exec(path);
  if (abortMatch && method === 'POST') {
    const sessionID = decodeURIComponent(abortMatch[1]);
    return request.json(`/api/session/${encodeURIComponent(sessionID)}/interrupt`, {
      method: 'POST'
    });
  }

  const promptMatch = /^\/session\/([^/]+)\/prompt_async$/.exec(path);
  if (promptMatch && method === 'POST') {
    const sessionID = decodeURIComponent(promptMatch[1]);
    const body = parseBody(options?.body);
    await applyPromptSelection(request, sessionID, body);
    const prompt = promptFromV1Body(body);
    return request.json(`/api/session/${encodeURIComponent(sessionID)}/prompt`, {
      method: 'POST',
      body: JSON.stringify(prompt)
    });
  }

  const commandMatch = /^\/session\/([^/]+)\/command$/.exec(path);
  if (commandMatch && method === 'POST') {
    const sessionID = decodeURIComponent(commandMatch[1]);
    const body = parseBody(options?.body);
    await applyPromptSelection(request, sessionID, body);
    const prompt = promptFromV1Body(body);
    return request.json(`/api/session/${encodeURIComponent(sessionID)}/command`, {
      method: 'POST',
      body: JSON.stringify({
        name: body.command,
        text: isNonEmptyString(body.arguments) ? body.arguments : prompt.text,
        ...(prompt.files.length > 0 ? { files: prompt.files } : {}),
        delivery: isNonEmptyString(body.messageID) ? 'queue' : 'steer'
      })
    });
  }

  if (path === '/permission' && method === 'GET') {
    const payload = await request.json('/api/permission/request');
    return readArray(readNested(payload, 'data')).map(normalizePermissionRequest);
  }

  const permissionReplyMatch = /^\/permission\/([^/]+)\/reply$/.exec(path);
  if (permissionReplyMatch && method === 'POST') {
    const permissionID = decodeURIComponent(permissionReplyMatch[1]);
    const body = parseBody(options?.body);
    const sessionID =
      query.get('sessionID') ??
      body.sessionID ??
      (await findPermissionSession(request, permissionID));
    if (!isNonEmptyString(sessionID)) {
      throw new Error(`OpenCode V2 could not resolve the session for permission ${permissionID}.`);
    }
    return request.json(
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(permissionID)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({
          decision: body.reply,
          ...(isNonEmptyString(body.message) ? { message: body.message } : {})
        })
      }
    );
  }

  if (path === '/question' && method === 'GET') {
    const payload = await request.json('/api/form');
    return readArray(readNested(payload, 'data')).flatMap((value) => {
      const form = normalizeQuestionForm(value);
      return form ? [form] : [];
    });
  }

  const questionReplyMatch = /^\/question\/([^/]+)\/reply$/.exec(path);
  if (questionReplyMatch && method === 'POST') {
    const formID = decodeURIComponent(questionReplyMatch[1]);
    const sessionID = query.get('sessionID');
    if (!sessionID) {
      throw new Error(`OpenCode V2 could not resolve the session for form ${formID}.`);
    }
    const detailPayload = await request.json(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}`
    );
    const detail = readData(detailPayload);
    const body = parseBody(options?.body);
    const form = parseV2Form(detail);
    if (!form) throw new Error('OpenCode returned an invalid native form.');
    if (body.answer !== undefined && !isV2FormAnswer(body.answer)) throw new Error('Invalid native form answer.');
    const answer = isV2FormAnswer(body.answer) ? body.answer : v2LegacyAnswer(form, body.answers);
    const invalid = Object.values(validateV2FormAnswer(form.fields, answer))[0];
    if (invalid) throw new Error(invalid);
    return request.json(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ answer })
      }
    );
  }

  const questionRejectMatch = /^\/question\/([^/]+)\/reject$/.exec(path);
  if (questionRejectMatch && method === 'POST') {
    const formID = decodeURIComponent(questionRejectMatch[1]);
    const sessionID = query.get('sessionID');
    if (!sessionID) {
      throw new Error(`OpenCode V2 could not resolve the session for form ${formID}.`);
    }
    const params = new URLSearchParams();
    const message = query.get('message');
    if (message) params.set('message', message);
    return request.json(
      `/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}${queryString(params)}`,
      { method: 'DELETE' }
    );
  }

  if (path === '/provider' && method === 'GET') {
    return providerPayload(
      await loadProviderSnapshot(
        state,
        request,
        options,
        defaultCwd,
        options?.forceRefresh === true
      )
    );
  }

  if (path === '/provider/auth' && method === 'GET') {
    return providerAuthPayload(
      await loadProviderSnapshot(
        state,
        request,
        options,
        defaultCwd,
        options?.forceRefresh === true
      )
    );
  }

  if (path === '/auth' && method === 'GET') {
    return connectionEntries(
      await loadProviderSnapshot(
        state,
        request,
        options,
        defaultCwd,
        options?.forceRefresh === true
      )
    );
  }

  const authKeyMatch = /^\/auth\/([^/]+)\/key$/.exec(path);
  if (authKeyMatch && method === 'GET') {
    // 仅在用户明确拉取上游模型时供宿主调用。
    // 不把凭据值投影到 /auth、/provider 或响应缓存。
    const providerID = decodeURIComponent(authKeyMatch[1]);
    const snapshot = await loadProviderSnapshot(state, request, options, defaultCwd, true);
    const integration = findProviderIntegration(snapshot, providerID);
    if (!integration) return {};
    const integrationID = readRequiredString(integration, 'id');
    const payload = await request.json('/api/credential');
    const active = readRecords(readData(payload)).filter((credential) =>
      credential.active === true && readString(credential, 'integrationID') === integrationID
    );
    if (active.length !== 1) return {};
    const value = readNestedRecord(active[0], 'value');
    return value?.type === 'key' && isNonEmptyString(value.key) ? { key: value.key } : {};
  }

  const authMatch = /^\/auth\/([^/]+)$/.exec(path);
  if (authMatch && method === 'PUT') {
    const providerID = decodeURIComponent(authMatch[1]);
    const snapshot = await loadProviderSnapshot(
      state,
      request,
      options,
      defaultCwd,
      true
    );
    const integration = findProviderIntegration(snapshot, providerID);
    if (!integration) {
      throw new Error(`OpenCode V2 integration ${providerID} was not found.`);
    }
    const method = readIntegrationMethods(integration).find((entry) => entry.type === 'key');
    if (!method) {
      throw new Error(`OpenCode V2 integration ${providerID} does not support API-key authentication.`);
    }
    const body = parseBody(options?.body);
    const key = readString(body, 'key');
    if (!key) {
      throw new Error('OpenCode V2 API-key authentication requires a key.');
    }
    const result = await request.json(
      `/api/integration/${encodeURIComponent(readRequiredString(integration, 'id'))}/connect/key`,
      {
        method: 'POST',
        body: JSON.stringify({
          key,
          ...(isRecord(body.metadata) ? { answer: body.metadata } : {}),
          label: 'API key'
        })
      }
    );
    clearProviderSnapshot(state);
    return result;
  }

  if (authMatch && method === 'DELETE') {
    const providerID = decodeURIComponent(authMatch[1]);
    const snapshot = await loadProviderSnapshot(
      state,
      request,
      options,
      defaultCwd,
      true
    );
    const integration = findProviderIntegration(snapshot, providerID);
    if (!integration) {
      return undefined;
    }
    const connectionIDs = readArray(integration.connections).flatMap((connection) => {
      const record = readRecord(connection);
      return record?.type === 'credential' && isNonEmptyString(record.id) ? [record.id] : [];
    });
    for (const connectionID of connectionIDs) {
      await request.noContent(`/api/credential/${encodeURIComponent(connectionID)}`, {
        method: 'DELETE'
      });
    }
    clearProviderSnapshot(state);
    return undefined;
  }

  const oauthAuthorizeMatch = /^\/provider\/([^/]+)\/oauth\/authorize$/.exec(path);
  if (oauthAuthorizeMatch && method === 'POST') {
    const providerID = decodeURIComponent(oauthAuthorizeMatch[1]);
    const snapshot = await loadProviderSnapshot(state, request, options, defaultCwd, true);
    options?.signal?.throwIfAborted();
    const integration = findProviderIntegration(snapshot, providerID);
    if (!integration) throw new Error(`OpenCode V2 integration ${providerID} was not found.`);
    const body = parseBody(options?.body);
    const methodIndex = typeof body.method === 'number' ? body.method : 0;
    const authMethod = readProviderAuthMethods(integration)[methodIndex];
    if (!authMethod || authMethod.type !== 'oauth' || !isNonEmptyString(authMethod.id)) {
      throw new Error(`OpenCode V2 OAuth method ${String(methodIndex)} was not found.`);
    }
    const answer = isV2FormAnswer(body.inputs) ? body.inputs : {};
    if (isV2FormFields(authMethod.form)) {
      const invalid = Object.values(validateV2FormAnswer(authMethod.form, answer))[0];
      if (invalid) throw new Error(invalid);
    }
    const integrationID = readRequiredString(integration, 'id');
    const cwd = options?.cwd ?? defaultCwd;
    // Keep admission alive long enough to receive ownership of the native ID.
    // A close during this POST is followed by DELETE as soon as its ID arrives.
    const admission = new AbortController();
    const timer = setTimeout(() => admission.abort(), OAUTH_ADMISSION_TIMEOUT_MS);
    let payload: unknown;
    try {
      const admissionRequest = createRawRequest(fetcher, endpoint, { ...options, cwd, signal: admission.signal }, defaultCwd, true);
      payload = await admissionRequest.json(`/api/integration/${encodeURIComponent(integrationID)}/connect/oauth`, {
        method: 'POST', body: JSON.stringify({ methodID: authMethod.id, answer })
      });
    } finally { clearTimeout(timer); }
    const native = readData(payload);
    const attemptID = readRequiredString(native, 'attemptID');
    const scopeKey = oauthScopeKey(endpoint, cwd, providerID, methodIndex);
    const key = oauthAttemptKey(scopeKey, attemptID);
    const attempt: OAuthAttempt = {
      key, scopeKey, providerID, methodIndex, integrationID, attemptID, endpoint: { ...endpoint }, cwd,
      controller: new AbortController(), cancelled: false
    };
    state.oauthAttempts.set(key, attempt);
    try {
      if (options?.signal?.aborted || state.disposed) throw oauthAbortError();
      const time = readOAuthTime(native);
      const url = readRequiredString(native, 'url');
      const mode = readString(native, 'mode');
      if (mode !== 'code' && mode !== 'auto') throw new Error('OpenCode returned an invalid OAuth attempt mode.');
      return { attemptID, time, url, instructions: readString(native, 'instructions'), method: mode };
    } catch (error) {
      await cancelOAuthAttempt(state, fetcher, attempt).catch((cleanupError) => {
        console.warn('[opencode-ui] OAuth attempt cleanup failed:', cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
      });
      throw error;
    }
  }

  const oauthActionMatch = /^\/provider\/([^/]+)\/oauth\/(callback|cancel)$/.exec(path);
  if (oauthActionMatch && method === 'POST') {
    const providerID = decodeURIComponent(oauthActionMatch[1]);
    const body = parseBody(options?.body);
    const methodIndex = typeof body.method === 'number' ? body.method : 0;
    const scopeKey = oauthScopeKey(endpoint, options?.cwd ?? defaultCwd, providerID, methodIndex);
    const matches = [...state.oauthAttempts.values()].filter((attempt) =>
      attempt.scopeKey === scopeKey && (!isNonEmptyString(body.attemptID) || attempt.attemptID === body.attemptID)
    );
    if (matches.length !== 1) {
      if (oauthActionMatch[2] === 'cancel' && matches.length === 0) return true;
      throw new Error('OpenCode V2 OAuth attempt was not found or is ambiguous. Start authorization again.');
    }
    const attempt = matches[0];
    if (oauthActionMatch[2] === 'cancel') {
      await cancelOAuthAttempt(state, fetcher, attempt);
      return true;
    }
    if (attempt.callback) return attempt.callback;
    const promise = completeOAuthAttempt(state, fetcher, attempt, options?.signal, isNonEmptyString(body.code) ? body.code : undefined);
    attempt.callback = promise;
    return promise;
  }

  if (path === '/model' && method === 'GET') {
    const payload = await request.json('/api/model');
    return readRecords(readNested(payload, 'data')).map(normalizeModelEntry);
  }

  if (path === '/agent' && method === 'GET') {
    const payload = await request.json('/api/agent');
    return readArray(readNested(payload, 'data')).flatMap((agent) => {
      const record = readRecord(agent);
      const id = readString(record, 'id') || readString(record, 'name');
      if (!id || record?.hidden === true) {
        return [];
      }
      return [
        {
          id,
          name: id,
          displayName: readString(record, 'name'),
          isPrimary: readString(record, 'mode') !== 'subagent',
          description: readString(record, 'description')
        }
      ];
    });
  }

  if (path === '/command' && method === 'GET') {
    const payload = await request.json('/api/command');
    return readArray(readNested(payload, 'data'));
  }

  if (path === '/skill' && method === 'GET') {
    const payload = await request.json('/api/skill');
    return readArray(readNested(payload, 'data')).map((skill) => ({
      name: readString(skill, 'name') || readString(skill, 'id'),
      description: readString(skill, 'description'),
      location: readString(skill, 'path')
    }));
  }

  if (path === '/mcp' && method === 'GET') {
    const payload = await request.json('/api/mcp');
    return Object.fromEntries(
      readArray(readNested(payload, 'data')).flatMap((server) => {
        const name = readString(server, 'name');
        if (!name) return [];
        const status = readNestedRecord(server, 'status');
        return [
          [
            name,
            {
              status: readString(status, 'status') || 'unknown',
              ...(isNonEmptyString(status?.error) ? { error: status.error } : {})
            }
          ]
        ];
      })
    );
  }

  const mcpMatch = /^\/mcp\/([^/]+)\/(connect|disconnect)$/.exec(path);
  if (mcpMatch && method === 'POST') {
    const server = decodeURIComponent(mcpMatch[1]);
    return request.json(
      `/api/experimental/mcp/${encodeURIComponent(server)}/${mcpMatch[2]}`,
      { method: 'POST' }
    );
  }

  throw new Error(`Unsupported OpenCode V2 adapter request: ${method} ${pathname}`);
}

export async function requestOpencodeV2NoContent(
  state: OpencodeV2AdapterState,
  fetcher: FetchImplementation,
  endpoint: OpencodeV2Endpoint,
  pathname: string,
  options: OpencodeServeRequestOptions | undefined,
  defaultCwd: string | undefined
): Promise<void> {
  await requestOpencodeV2Json(state, fetcher, endpoint, pathname, options, defaultCwd);
}

function createRawRequest(
  fetcher: FetchImplementation,
  endpoint: OpencodeV2Endpoint,
  options: OpencodeServeRequestOptions | undefined,
  defaultCwd: string | undefined,
  forceCwd = false
) {
  const cwd = forceCwd
    ? options?.cwd ?? defaultCwd
    : options?.includeCwd === false
      ? undefined
      : options?.cwd ?? defaultCwd;
  const signal = options?.signal;

  const execute = async (
    pathname: string,
    init: { method?: string; body?: string; accept?: string } = {}
  ): Promise<Response> => {
    signal?.throwIfAborted();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (init.accept) {
      headers.Accept = init.accept;
    }
    if (cwd) {
      headers['x-opencode-directory'] = encodeOpencodeDirectory(cwd);
    }
    if (endpoint.password) {
      headers.authorization = `Basic ${Buffer.from(`opencode:${endpoint.password}`).toString('base64')}`;
    }
    const response = await fetcher(`${endpoint.baseUrl}${pathname}`, {
      ...(init.method ? { method: init.method } : {}),
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      ...(signal ? { signal } : {})
    });
    signal?.throwIfAborted();
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(formatServeErrorBody(text, response.status));
    }
    return response;
  };

  return {
    async json(
      pathname: string,
      init: { method?: string; body?: string } = {}
    ): Promise<unknown> {
      const response = await execute(pathname, init);
      if (response.status === 204) {
        return undefined;
      }
      const text = await response.text();
      if (!text.trim()) {
        return undefined;
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error(`OpenCode V2 returned invalid JSON for ${pathname}.`);
      }
    },
    async noContent(
      pathname: string,
      init: { method?: string; body?: string } = {}
    ): Promise<void> {
      const response = await execute(pathname, init);
      await response.body?.cancel().catch(() => undefined);
    }
  };
}

async function listSessions(
  request: ReturnType<typeof createRawRequest>,
  options: OpencodeServeRequestOptions | undefined,
  defaultCwd: string | undefined
): Promise<unknown[]> {
  const directory =
    options?.includeCwd === false ? undefined : options?.cwd ?? defaultCwd;
  const sessions: JsonRecord[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < 1_000; page += 1) {
    const params = new URLSearchParams({
      limit: '200',
      archived: 'false'
    });
    if (!cursor) {
      params.set('order', 'desc');
    } else {
      params.set('cursor', cursor);
    }
    if (directory) {
      params.set('directory', directory);
    }
    const payload = await request.json(`/api/session?${params.toString()}`);
    sessions.push(...readRecords(readRecord(payload)?.data));
    cursor = readNestedString(readRecord(payload)?.cursor, 'next');
    if (!cursor) {
      break;
    }
  }

  return sessions.map((session) => {
    const info = normalizeSessionInfo(session);
    return {
      ...info,
      projectId: info.projectID,
      directory: info.directory,
      updated: timestampToIso(readNestedRecord(session, 'time')?.updated),
      created: timestampToIso(readNestedRecord(session, 'time')?.created)
    };
  });
}

async function requestAllMessages(
  request: ReturnType<typeof createRawRequest>,
  sessionID: string
): Promise<Array<{ info: JsonRecord; parts: JsonRecord[] }>> {
  const messages: JsonRecord[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1_000; page += 1) {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) {
      params.set('cursor', cursor);
    } else {
      params.set('order', 'desc');
    }
    const payload = await request.json(
      `/api/session/${encodeURIComponent(sessionID)}/message?${params.toString()}`
    );
    messages.push(...readRecords(readRecord(payload)?.data));
    cursor = readNestedString(readRecord(payload)?.cursor, 'next');
    if (!cursor) {
      break;
    }
  }
  messages.reverse();
  return normalizeSessionMessages(messages, sessionID);
}

async function applyPromptSelection(
  request: ReturnType<typeof createRawRequest>,
  sessionID: string,
  body: JsonRecord
): Promise<void> {
  if (isNonEmptyString(body.agent)) {
    await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/agent`, {
      method: 'POST',
      body: JSON.stringify({ agent: body.agent })
    });
  }
  const model = readRecord(body.model);
  const providerID = readString(model, 'providerID');
  const modelID = readString(model, 'modelID') || readString(model, 'id');
  if (providerID && modelID) {
    await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/model`, {
      method: 'POST',
      body: JSON.stringify({
        model: {
          providerID,
          id: modelID,
          ...(isNonEmptyString(body.variant) ? { variant: body.variant } : {})
        }
      })
    });
  }
}

async function findPermissionSession(
  request: ReturnType<typeof createRawRequest>,
  permissionID: string
): Promise<string | undefined> {
  const payload = await request.json('/api/permission/request');
  const match = readArray(readNested(payload, 'data')).find(
    (item) => readString(item, 'id') === permissionID
  );
  return readString(match, 'sessionID') || undefined;
}

function oauthScopeKey(endpoint: OpencodeV2Endpoint, cwd: string | undefined, providerID: string, methodIndex: number): string {
  return JSON.stringify([endpoint.baseUrl, cwd ?? '', providerID, methodIndex]);
}

function oauthAttemptKey(scopeKey: string, attemptID: string): string {
  return JSON.stringify([scopeKey, attemptID]);
}

function requiresProviderLocation(pathname: string): boolean {
  return (
    pathname === '/provider' ||
    pathname === '/provider/auth' ||
    pathname === '/auth' ||
    /^\/auth\/[^/]+(?:\/key)?$/.test(pathname) ||
    /^\/provider\/[^/]+\/oauth\/(?:authorize|callback|cancel)$/.test(pathname)
  );
}

async function cancelOAuthAttempt(
  state: OpencodeV2AdapterState,
  fetcher: FetchImplementation,
  attempt: OAuthAttempt
): Promise<void> {
  attempt.cancelled = true;
  attempt.controller.abort();
  if (attempt.cleanup) return attempt.cleanup;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_CANCEL_TIMEOUT_MS);
  const request = createRawRequest(fetcher, attempt.endpoint, { cwd: attempt.cwd, signal: controller.signal }, attempt.cwd, true);
  const promise = request.noContent(oauthAttemptPath(attempt), { method: 'DELETE' }).then(() => {
    forgetOAuthAttempt(state, attempt);
  }).finally(() => { clearTimeout(timer); attempt.cleanup = undefined; });
  attempt.cleanup = promise;
  return promise;
}

function forgetOAuthAttempt(state: OpencodeV2AdapterState, attempt: OAuthAttempt): void {
  if (state.oauthAttempts.get(attempt.key) === attempt) state.oauthAttempts.delete(attempt.key);
}

function oauthAttemptPath(attempt: OAuthAttempt): string {
  return `/api/integration/${encodeURIComponent(attempt.integrationID)}/connect/oauth/${encodeURIComponent(attempt.attemptID)}`;
}

function readOAuthTime(value: unknown): { created: number; expires: number } {
  const time = readNestedRecord(value, 'time');
  const created = readFinite(time?.created);
  const expires = readFinite(time?.expires);
  if (created === undefined || expires === undefined) throw new Error('OpenCode returned invalid OAuth attempt timing.');
  return { created, expires };
}

async function completeOAuthAttempt(
  state: OpencodeV2AdapterState,
  fetcher: FetchImplementation,
  attempt: OAuthAttempt,
  callerSignal?: AbortSignal,
  code?: string
): Promise<boolean> {
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, attempt.controller.signal]) : attempt.controller.signal;
  const request = createRawRequest(fetcher, attempt.endpoint, { cwd: attempt.cwd, signal }, attempt.cwd, true);
  const basePath = oauthAttemptPath(attempt);
  let settled = false;
  try {
    if (code) await request.noContent(`${basePath}/complete`, { method: 'POST', body: JSON.stringify({ code }) });
    while (true) {
      if (signal.aborted || attempt.cancelled || state.disposed) throw oauthAbortError();
      const payload = await request.json(basePath);
      if (signal.aborted || attempt.cancelled || state.disposed) throw oauthAbortError();
      const detail = readData(payload);
      const status = readNestedString(detail, 'status');
      if (status === 'complete') {
        settled = true;
        clearProviderSnapshot(state);
        return true;
      }
      if (status === 'failed' || status === 'expired') {
        settled = true;
        throw new Error(status === 'failed'
          ? readNestedString(detail, 'message') || 'OpenCode OAuth authorization failed.'
          : 'OpenCode OAuth authorization expired. Start authorization again.');
      }
      if (status !== 'pending') throw new Error('OpenCode returned an invalid OAuth attempt status.');
      const time = readOAuthTime(detail);
      if (Date.now() >= time.expires) throw new Error('OpenCode OAuth authorization expired. Start authorization again.');
      await delay(Math.min(OAUTH_POLL_INTERVAL_MS, time.expires - Date.now()), signal);
    }
  } catch (error) {
    const aborted = signal.aborted || attempt.cancelled || state.disposed;
    if (!settled) {
      await cancelOAuthAttempt(state, fetcher, attempt).catch((cleanupError) => {
        console.warn('[opencode-ui] OAuth attempt cleanup failed:', cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
      });
    }
    throw aborted ? oauthAbortError() : error;
  } finally {
    if (settled) forgetOAuthAttempt(state, attempt);
  }
}

export async function disposeOpencodeV2Adapter(state: OpencodeV2AdapterState, fetcher: FetchImplementation): Promise<void> {
  state.disposed = true;
  await Promise.allSettled([...state.oauthAttempts.values()].map((attempt) => cancelOAuthAttempt(state, fetcher, attempt)));
  clearProviderSnapshot(state);
}

function parseInternalPath(pathname: string): URL {
  return new URL(pathname, 'http://opencode.local');
}

function queryString(params: URLSearchParams): string {
  const value = params.toString();
  return value ? `?${value}` : '';
}

function parseBody(value: string | undefined): JsonRecord {
  if (!value?.trim()) return {};
  try {
    return readRecord(JSON.parse(value)) ?? {};
  } catch {
    throw new Error('OpenCode V2 request body must be valid JSON.');
  }
}
