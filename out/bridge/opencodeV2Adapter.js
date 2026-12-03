"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSessionMessages = void 0;
exports.formatServeErrorBody = formatServeErrorBody;
exports.createOpencodeV2AdapterState = createOpencodeV2AdapterState;
exports.requestOpencodeV2Json = requestOpencodeV2Json;
exports.requestOpencodeV2NoContent = requestOpencodeV2NoContent;
exports.disposeOpencodeV2Adapter = disposeOpencodeV2Adapter;
const node_path_1 = require("node:path");
const opencodeV2Providers_1 = require("./opencodeV2Providers");
const opencodeV2Utils_1 = require("./opencodeV2Utils");
const opencodeDirectory_1 = require("./opencodeDirectory");
const opencodeV2Form_1 = require("../shared/opencodeV2Form");
const opencodeV2Messages_1 = require("./opencodeV2Messages");
var opencodeV2Messages_2 = require("./opencodeV2Messages");
Object.defineProperty(exports, "normalizeSessionMessages", { enumerable: true, get: function () { return opencodeV2Messages_2.normalizeSessionMessages; } });
const OAUTH_POLL_INTERVAL_MS = 500;
const OAUTH_ADMISSION_TIMEOUT_MS = 30000;
const OAUTH_CANCEL_TIMEOUT_MS = 5000;
const ANSI_ESCAPE_PATTERN = new RegExp('\\x1b\\[[0-?]*[ -/]*[@-~]', 'g');
/**
 * V2 encodes failures as `{_tag, message, kind, field}` JSON. Surfacing that
 * body verbatim turns every error toast into a JSON snippet, so prefer the
 * human-readable `message` and fall back to the tag or the raw text.
 */
function formatServeErrorBody(text, status) {
    const stripped = text.replace(ANSI_ESCAPE_PATTERN, '').trim();
    const fallback = `OpenCode serve 请求失败（${String(status)}）。`;
    if (stripped.length === 0) {
        return fallback;
    }
    try {
        const record = (0, opencodeV2Utils_1.readRecord)(JSON.parse(stripped));
        if (record) {
            const message = (0, opencodeV2Utils_1.readString)(record, 'message');
            const field = (0, opencodeV2Utils_1.readString)(record, 'field');
            const tag = (0, opencodeV2Utils_1.readString)(record, '_tag');
            if (message) {
                return field ? `${message}（${field}）` : message;
            }
            if (tag) {
                return stripped;
            }
        }
    }
    catch {
        // Not JSON: the body is already human-readable text.
    }
    return stripped;
}
function createOpencodeV2AdapterState() {
    return {
        disposed: false,
        oauthAttempts: new Map(),
        providerCache: new Map()
    };
}
async function requestOpencodeV2Json(state, fetcher, endpoint, pathname, options, defaultCwd) {
    if (state.disposed)
        throw (0, opencodeV2Utils_1.oauthAbortError)();
    const method = (options?.method ?? 'GET').toUpperCase();
    const url = parseInternalPath(pathname);
    const path = url.pathname;
    const query = url.searchParams;
    const request = createRawRequest(fetcher, endpoint, options, defaultCwd, requiresProviderLocation(path));
    if (path === '/global/health' && method === 'GET') {
        const info = await request.json('/api/info');
        return {
            healthy: true,
            ...((0, opencodeV2Utils_1.readString)(info, 'version') ? { version: (0, opencodeV2Utils_1.readString)(info, 'version') } : {})
        };
    }
    if (path === '/path' && method === 'GET') {
        const location = await request.json('/api/location');
        return { directory: (0, opencodeV2Utils_1.readNestedString)(location, 'directory') };
    }
    if (path === '/config/sources' && method === 'GET') {
        const entries = await request.json('/api/config');
        return (0, opencodeV2Utils_1.readArray)(entries).flatMap((entry) => {
            const type = (0, opencodeV2Utils_1.readString)(entry, 'type');
            const pathname = (0, opencodeV2Utils_1.readString)(entry, 'path');
            const absolute = node_path_1.posix.isAbsolute(pathname) ||
                (node_path_1.win32.isAbsolute(pathname) && node_path_1.win32.parse(pathname).root.length > 1);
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
        const data = (0, opencodeV2Utils_1.readRecord)(payload)?.data;
        if (!(0, opencodeV2Utils_1.isRecord)(data)) {
            return {};
        }
        return Object.fromEntries(Object.entries(data).flatMap(([sessionID, value]) => {
            const type = (0, opencodeV2Utils_1.readString)(value, 'type');
            return type === 'running' ? [[sessionID, { type: 'busy' }]] : [];
        }));
    }
    if (path === '/session' && method === 'GET') {
        return listSessions(request, options, defaultCwd);
    }
    if (path === '/session' && method === 'POST') {
        const body = parseBody(options?.body);
        const directory = options?.includeCwd === false ? undefined : options?.cwd ?? defaultCwd;
        const payload = await request.json('/api/session', {
            method: 'POST',
            body: JSON.stringify({
                ...body,
                ...(body.location === undefined && directory
                    ? { location: { directory } }
                    : {})
            })
        });
        return (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readData)(payload));
    }
    const sessionMatch = /^\/session\/([^/]+)$/.exec(path);
    if (sessionMatch && method === 'GET') {
        const payload = await request.json(`/api/session/${encodeURIComponent(decodeURIComponent(sessionMatch[1]))}`);
        return (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readData)(payload));
    }
    if (sessionMatch && method === 'DELETE') {
        return request.json(`/api/session/${encodeURIComponent(decodeURIComponent(sessionMatch[1]))}`, { method: 'DELETE' });
    }
    const messagesMatch = /^\/session\/([^/]+)\/message$/.exec(path);
    if (messagesMatch && method === 'GET') {
        const sessionID = decodeURIComponent(messagesMatch[1]);
        return requestAllMessages(request, sessionID);
    }
    const exportMatch = /^\/session\/([^/]+)\/export$/.exec(path);
    if (exportMatch && method === 'GET') {
        const sessionID = decodeURIComponent(exportMatch[1]);
        const payload = await request.json(`/api/experimental/session/${encodeURIComponent(sessionID)}/export?sanitize=false`);
        const transfer = (0, opencodeV2Utils_1.readData)(payload);
        return {
            info: (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readNested)(transfer, 'info')),
            messages: (0, opencodeV2Messages_1.normalizeSessionMessages)((0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(transfer, 'messages')), sessionID)
        };
    }
    const diffMatch = /^\/session\/([^/]+)\/diff$/.exec(path);
    if (diffMatch && method === 'GET') {
        const sessionID = decodeURIComponent(diffMatch[1]);
        const params = new URLSearchParams();
        const from = query.get('messageID') ?? query.get('from');
        const to = query.get('to');
        const context = query.get('context');
        if (from)
            params.set('from', from);
        if (to)
            params.set('to', to);
        if (context)
            params.set('context', context);
        const payload = await request.json(`/api/session/${encodeURIComponent(sessionID)}/diff${queryString(params)}`);
        return (0, opencodeV2Messages_1.normalizeFileDiffs)((0, opencodeV2Utils_1.readData)(payload));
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
        return (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readData)(updated));
    }
    const unrevertMatch = /^\/session\/([^/]+)\/unrevert$/.exec(path);
    if (unrevertMatch && method === 'POST') {
        const sessionID = decodeURIComponent(unrevertMatch[1]);
        await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/revert`, {
            method: 'DELETE'
        });
        const updated = await request.json(`/api/session/${encodeURIComponent(sessionID)}`);
        return (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readData)(updated));
    }
    const forkMatch = /^\/session\/([^/]+)\/fork$/.exec(path);
    if (forkMatch && method === 'POST') {
        const sessionID = decodeURIComponent(forkMatch[1]);
        const body = parseBody(options?.body);
        const payload = await request.json(`/api/session/${encodeURIComponent(sessionID)}/fork`, {
            method: 'POST',
            body: JSON.stringify((0, opencodeV2Utils_1.isNonEmptyString)(body.messageID) ? { before: body.messageID } : {})
        });
        return (0, opencodeV2Messages_1.normalizeSessionInfo)((0, opencodeV2Utils_1.readData)(payload));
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
        const prompt = (0, opencodeV2Messages_1.promptFromV1Body)(body);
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
        const prompt = (0, opencodeV2Messages_1.promptFromV1Body)(body);
        return request.json(`/api/session/${encodeURIComponent(sessionID)}/command`, {
            method: 'POST',
            body: JSON.stringify({
                name: body.command,
                text: (0, opencodeV2Utils_1.isNonEmptyString)(body.arguments) ? body.arguments : prompt.text,
                ...(prompt.files.length > 0 ? { files: prompt.files } : {}),
                delivery: (0, opencodeV2Utils_1.isNonEmptyString)(body.messageID) ? 'queue' : 'steer'
            })
        });
    }
    if (path === '/permission' && method === 'GET') {
        const payload = await request.json('/api/permission/request');
        return (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).map(opencodeV2Messages_1.normalizePermissionRequest);
    }
    const permissionReplyMatch = /^\/permission\/([^/]+)\/reply$/.exec(path);
    if (permissionReplyMatch && method === 'POST') {
        const permissionID = decodeURIComponent(permissionReplyMatch[1]);
        const body = parseBody(options?.body);
        const sessionID = query.get('sessionID') ??
            body.sessionID ??
            (await findPermissionSession(request, permissionID));
        if (!(0, opencodeV2Utils_1.isNonEmptyString)(sessionID)) {
            throw new Error(`OpenCode V2 could not resolve the session for permission ${permissionID}.`);
        }
        return request.json(`/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(permissionID)}/reply`, {
            method: 'POST',
            body: JSON.stringify({
                decision: body.reply,
                ...((0, opencodeV2Utils_1.isNonEmptyString)(body.message) ? { message: body.message } : {})
            })
        });
    }
    if (path === '/question' && method === 'GET') {
        const payload = await request.json('/api/form');
        return (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).flatMap((value) => {
            const form = (0, opencodeV2Messages_1.normalizeQuestionForm)(value);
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
        const detailPayload = await request.json(`/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}`);
        const detail = (0, opencodeV2Utils_1.readData)(detailPayload);
        const body = parseBody(options?.body);
        const form = (0, opencodeV2Form_1.parseV2Form)(detail);
        if (!form)
            throw new Error('OpenCode returned an invalid native form.');
        if (body.answer !== undefined && !(0, opencodeV2Form_1.isV2FormAnswer)(body.answer))
            throw new Error('Invalid native form answer.');
        const answer = (0, opencodeV2Form_1.isV2FormAnswer)(body.answer) ? body.answer : (0, opencodeV2Form_1.v2LegacyAnswer)(form, body.answers);
        const invalid = Object.values((0, opencodeV2Form_1.validateV2FormAnswer)(form.fields, answer))[0];
        if (invalid)
            throw new Error(invalid);
        return request.json(`/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}/reply`, {
            method: 'POST',
            body: JSON.stringify({ answer })
        });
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
        if (message)
            params.set('message', message);
        return request.json(`/api/session/${encodeURIComponent(sessionID)}/form/${encodeURIComponent(formID)}${queryString(params)}`, { method: 'DELETE' });
    }
    if (path === '/provider' && method === 'GET') {
        return (0, opencodeV2Providers_1.providerPayload)(await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, options?.forceRefresh === true));
    }
    if (path === '/provider/auth' && method === 'GET') {
        return (0, opencodeV2Providers_1.providerAuthPayload)(await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, options?.forceRefresh === true));
    }
    if (path === '/auth' && method === 'GET') {
        return (0, opencodeV2Providers_1.connectionEntries)(await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, options?.forceRefresh === true));
    }
    const authKeyMatch = /^\/auth\/([^/]+)\/key$/.exec(path);
    if (authKeyMatch && method === 'GET') {
        // 仅在用户明确拉取上游模型时供宿主调用。
        // 不把凭据值投影到 /auth、/provider 或响应缓存。
        const providerID = decodeURIComponent(authKeyMatch[1]);
        const snapshot = await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, true);
        const integration = (0, opencodeV2Providers_1.findProviderIntegration)(snapshot, providerID);
        if (!integration)
            return {};
        const integrationID = (0, opencodeV2Utils_1.readRequiredString)(integration, 'id');
        const payload = await request.json('/api/credential');
        const active = (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readData)(payload)).filter((credential) => credential.active === true && (0, opencodeV2Utils_1.readString)(credential, 'integrationID') === integrationID);
        if (active.length !== 1)
            return {};
        const value = (0, opencodeV2Utils_1.readNestedRecord)(active[0], 'value');
        return value?.type === 'key' && (0, opencodeV2Utils_1.isNonEmptyString)(value.key) ? { key: value.key } : {};
    }
    const authMatch = /^\/auth\/([^/]+)$/.exec(path);
    if (authMatch && method === 'PUT') {
        const providerID = decodeURIComponent(authMatch[1]);
        const snapshot = await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, true);
        const integration = (0, opencodeV2Providers_1.findProviderIntegration)(snapshot, providerID);
        if (!integration) {
            throw new Error(`OpenCode V2 integration ${providerID} was not found.`);
        }
        const method = (0, opencodeV2Providers_1.readIntegrationMethods)(integration).find((entry) => entry.type === 'key');
        if (!method) {
            throw new Error(`OpenCode V2 integration ${providerID} does not support API-key authentication.`);
        }
        const body = parseBody(options?.body);
        const key = (0, opencodeV2Utils_1.readString)(body, 'key');
        if (!key) {
            throw new Error('OpenCode V2 API-key authentication requires a key.');
        }
        const result = await request.json(`/api/integration/${encodeURIComponent((0, opencodeV2Utils_1.readRequiredString)(integration, 'id'))}/connect/key`, {
            method: 'POST',
            body: JSON.stringify({
                key,
                ...((0, opencodeV2Utils_1.isRecord)(body.metadata) ? { answer: body.metadata } : {}),
                label: 'API key'
            })
        });
        (0, opencodeV2Providers_1.clearProviderSnapshot)(state);
        return result;
    }
    if (authMatch && method === 'DELETE') {
        const providerID = decodeURIComponent(authMatch[1]);
        const snapshot = await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, true);
        const integration = (0, opencodeV2Providers_1.findProviderIntegration)(snapshot, providerID);
        if (!integration) {
            return undefined;
        }
        const connectionIDs = (0, opencodeV2Utils_1.readArray)(integration.connections).flatMap((connection) => {
            const record = (0, opencodeV2Utils_1.readRecord)(connection);
            return record?.type === 'credential' && (0, opencodeV2Utils_1.isNonEmptyString)(record.id) ? [record.id] : [];
        });
        for (const connectionID of connectionIDs) {
            await request.noContent(`/api/credential/${encodeURIComponent(connectionID)}`, {
                method: 'DELETE'
            });
        }
        (0, opencodeV2Providers_1.clearProviderSnapshot)(state);
        return undefined;
    }
    const oauthAuthorizeMatch = /^\/provider\/([^/]+)\/oauth\/authorize$/.exec(path);
    if (oauthAuthorizeMatch && method === 'POST') {
        const providerID = decodeURIComponent(oauthAuthorizeMatch[1]);
        const snapshot = await (0, opencodeV2Providers_1.loadProviderSnapshot)(state, request, options, defaultCwd, true);
        options?.signal?.throwIfAborted();
        const integration = (0, opencodeV2Providers_1.findProviderIntegration)(snapshot, providerID);
        if (!integration)
            throw new Error(`OpenCode V2 integration ${providerID} was not found.`);
        const body = parseBody(options?.body);
        const methodIndex = typeof body.method === 'number' ? body.method : 0;
        const authMethod = (0, opencodeV2Providers_1.readProviderAuthMethods)(integration)[methodIndex];
        if (!authMethod || authMethod.type !== 'oauth' || !(0, opencodeV2Utils_1.isNonEmptyString)(authMethod.id)) {
            throw new Error(`OpenCode V2 OAuth method ${String(methodIndex)} was not found.`);
        }
        const answer = (0, opencodeV2Form_1.isV2FormAnswer)(body.inputs) ? body.inputs : {};
        if ((0, opencodeV2Form_1.isV2FormFields)(authMethod.form)) {
            const invalid = Object.values((0, opencodeV2Form_1.validateV2FormAnswer)(authMethod.form, answer))[0];
            if (invalid)
                throw new Error(invalid);
        }
        const integrationID = (0, opencodeV2Utils_1.readRequiredString)(integration, 'id');
        const cwd = options?.cwd ?? defaultCwd;
        // Keep admission alive long enough to receive ownership of the native ID.
        // A close during this POST is followed by DELETE as soon as its ID arrives.
        const admission = new AbortController();
        const timer = setTimeout(() => admission.abort(), OAUTH_ADMISSION_TIMEOUT_MS);
        let payload;
        try {
            const admissionRequest = createRawRequest(fetcher, endpoint, { ...options, cwd, signal: admission.signal }, defaultCwd, true);
            payload = await admissionRequest.json(`/api/integration/${encodeURIComponent(integrationID)}/connect/oauth`, {
                method: 'POST', body: JSON.stringify({ methodID: authMethod.id, answer })
            });
        }
        finally {
            clearTimeout(timer);
        }
        const native = (0, opencodeV2Utils_1.readData)(payload);
        const attemptID = (0, opencodeV2Utils_1.readRequiredString)(native, 'attemptID');
        const scopeKey = oauthScopeKey(endpoint, cwd, providerID, methodIndex);
        const key = oauthAttemptKey(scopeKey, attemptID);
        const attempt = {
            key, scopeKey, providerID, methodIndex, integrationID, attemptID, endpoint: { ...endpoint }, cwd,
            controller: new AbortController(), cancelled: false
        };
        state.oauthAttempts.set(key, attempt);
        try {
            if (options?.signal?.aborted || state.disposed)
                throw (0, opencodeV2Utils_1.oauthAbortError)();
            const time = readOAuthTime(native);
            const url = (0, opencodeV2Utils_1.readRequiredString)(native, 'url');
            const mode = (0, opencodeV2Utils_1.readString)(native, 'mode');
            if (mode !== 'code' && mode !== 'auto')
                throw new Error('OpenCode returned an invalid OAuth attempt mode.');
            return { attemptID, time, url, instructions: (0, opencodeV2Utils_1.readString)(native, 'instructions'), method: mode };
        }
        catch (error) {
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
        const matches = [...state.oauthAttempts.values()].filter((attempt) => attempt.scopeKey === scopeKey && (!(0, opencodeV2Utils_1.isNonEmptyString)(body.attemptID) || attempt.attemptID === body.attemptID));
        if (matches.length !== 1) {
            if (oauthActionMatch[2] === 'cancel' && matches.length === 0)
                return true;
            throw new Error('OpenCode V2 OAuth attempt was not found or is ambiguous. Start authorization again.');
        }
        const attempt = matches[0];
        if (oauthActionMatch[2] === 'cancel') {
            await cancelOAuthAttempt(state, fetcher, attempt);
            return true;
        }
        if (attempt.callback)
            return attempt.callback;
        const promise = completeOAuthAttempt(state, fetcher, attempt, options?.signal, (0, opencodeV2Utils_1.isNonEmptyString)(body.code) ? body.code : undefined);
        attempt.callback = promise;
        return promise;
    }
    if (path === '/model' && method === 'GET') {
        const payload = await request.json('/api/model');
        return (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readNested)(payload, 'data')).map(opencodeV2Providers_1.normalizeModelEntry);
    }
    if (path === '/agent' && method === 'GET') {
        const payload = await request.json('/api/agent');
        return (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).flatMap((agent) => {
            const record = (0, opencodeV2Utils_1.readRecord)(agent);
            const id = (0, opencodeV2Utils_1.readString)(record, 'id') || (0, opencodeV2Utils_1.readString)(record, 'name');
            if (!id || record?.hidden === true) {
                return [];
            }
            return [
                {
                    id,
                    name: id,
                    displayName: (0, opencodeV2Utils_1.readString)(record, 'name'),
                    isPrimary: (0, opencodeV2Utils_1.readString)(record, 'mode') !== 'subagent',
                    description: (0, opencodeV2Utils_1.readString)(record, 'description')
                }
            ];
        });
    }
    if (path === '/command' && method === 'GET') {
        const payload = await request.json('/api/command');
        return (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data'));
    }
    if (path === '/skill' && method === 'GET') {
        const payload = await request.json('/api/skill');
        return (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).map((skill) => ({
            name: (0, opencodeV2Utils_1.readString)(skill, 'name') || (0, opencodeV2Utils_1.readString)(skill, 'id'),
            description: (0, opencodeV2Utils_1.readString)(skill, 'description'),
            location: (0, opencodeV2Utils_1.readString)(skill, 'path')
        }));
    }
    if (path === '/mcp' && method === 'GET') {
        const payload = await request.json('/api/mcp');
        return Object.fromEntries((0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).flatMap((server) => {
            const name = (0, opencodeV2Utils_1.readString)(server, 'name');
            if (!name)
                return [];
            const status = (0, opencodeV2Utils_1.readNestedRecord)(server, 'status');
            return [
                [
                    name,
                    {
                        status: (0, opencodeV2Utils_1.readString)(status, 'status') || 'unknown',
                        ...((0, opencodeV2Utils_1.isNonEmptyString)(status?.error) ? { error: status.error } : {})
                    }
                ]
            ];
        }));
    }
    const mcpMatch = /^\/mcp\/([^/]+)\/(connect|disconnect)$/.exec(path);
    if (mcpMatch && method === 'POST') {
        const server = decodeURIComponent(mcpMatch[1]);
        return request.json(`/api/experimental/mcp/${encodeURIComponent(server)}/${mcpMatch[2]}`, { method: 'POST' });
    }
    throw new Error(`Unsupported OpenCode V2 adapter request: ${method} ${pathname}`);
}
async function requestOpencodeV2NoContent(state, fetcher, endpoint, pathname, options, defaultCwd) {
    await requestOpencodeV2Json(state, fetcher, endpoint, pathname, options, defaultCwd);
}
function createRawRequest(fetcher, endpoint, options, defaultCwd, forceCwd = false) {
    const cwd = forceCwd
        ? options?.cwd ?? defaultCwd
        : options?.includeCwd === false
            ? undefined
            : options?.cwd ?? defaultCwd;
    const signal = options?.signal;
    const execute = async (pathname, init = {}) => {
        signal?.throwIfAborted();
        const headers = {
            'Content-Type': 'application/json'
        };
        if (init.accept) {
            headers.Accept = init.accept;
        }
        if (cwd) {
            headers['x-opencode-directory'] = (0, opencodeDirectory_1.encodeOpencodeDirectory)(cwd);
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
        async json(pathname, init = {}) {
            const response = await execute(pathname, init);
            if (response.status === 204) {
                return undefined;
            }
            const text = await response.text();
            if (!text.trim()) {
                return undefined;
            }
            try {
                return JSON.parse(text);
            }
            catch {
                throw new Error(`OpenCode V2 returned invalid JSON for ${pathname}.`);
            }
        },
        async noContent(pathname, init = {}) {
            const response = await execute(pathname, init);
            await response.body?.cancel().catch(() => undefined);
        }
    };
}
async function listSessions(request, options, defaultCwd) {
    const directory = options?.includeCwd === false ? undefined : options?.cwd ?? defaultCwd;
    const sessions = [];
    let cursor;
    for (let page = 0; page < 1000; page += 1) {
        const params = new URLSearchParams({
            limit: '200',
            archived: 'false'
        });
        if (!cursor) {
            params.set('order', 'desc');
        }
        else {
            params.set('cursor', cursor);
        }
        if (directory) {
            params.set('directory', directory);
        }
        const payload = await request.json(`/api/session?${params.toString()}`);
        sessions.push(...(0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readRecord)(payload)?.data));
        cursor = (0, opencodeV2Utils_1.readNestedString)((0, opencodeV2Utils_1.readRecord)(payload)?.cursor, 'next');
        if (!cursor) {
            break;
        }
    }
    return sessions.map((session) => {
        const info = (0, opencodeV2Messages_1.normalizeSessionInfo)(session);
        return {
            ...info,
            projectId: info.projectID,
            directory: info.directory,
            updated: (0, opencodeV2Utils_1.timestampToIso)((0, opencodeV2Utils_1.readNestedRecord)(session, 'time')?.updated),
            created: (0, opencodeV2Utils_1.timestampToIso)((0, opencodeV2Utils_1.readNestedRecord)(session, 'time')?.created)
        };
    });
}
async function requestAllMessages(request, sessionID) {
    const messages = [];
    let cursor;
    for (let page = 0; page < 1000; page += 1) {
        const params = new URLSearchParams({ limit: '200' });
        if (cursor) {
            params.set('cursor', cursor);
        }
        else {
            params.set('order', 'desc');
        }
        const payload = await request.json(`/api/session/${encodeURIComponent(sessionID)}/message?${params.toString()}`);
        messages.push(...(0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readRecord)(payload)?.data));
        cursor = (0, opencodeV2Utils_1.readNestedString)((0, opencodeV2Utils_1.readRecord)(payload)?.cursor, 'next');
        if (!cursor) {
            break;
        }
    }
    messages.reverse();
    return (0, opencodeV2Messages_1.normalizeSessionMessages)(messages, sessionID);
}
async function applyPromptSelection(request, sessionID, body) {
    if ((0, opencodeV2Utils_1.isNonEmptyString)(body.agent)) {
        await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/agent`, {
            method: 'POST',
            body: JSON.stringify({ agent: body.agent })
        });
    }
    const model = (0, opencodeV2Utils_1.readRecord)(body.model);
    const providerID = (0, opencodeV2Utils_1.readString)(model, 'providerID');
    const modelID = (0, opencodeV2Utils_1.readString)(model, 'modelID') || (0, opencodeV2Utils_1.readString)(model, 'id');
    if (providerID && modelID) {
        await request.noContent(`/api/session/${encodeURIComponent(sessionID)}/model`, {
            method: 'POST',
            body: JSON.stringify({
                model: {
                    providerID,
                    id: modelID,
                    ...((0, opencodeV2Utils_1.isNonEmptyString)(body.variant) ? { variant: body.variant } : {})
                }
            })
        });
    }
}
async function findPermissionSession(request, permissionID) {
    const payload = await request.json('/api/permission/request');
    const match = (0, opencodeV2Utils_1.readArray)((0, opencodeV2Utils_1.readNested)(payload, 'data')).find((item) => (0, opencodeV2Utils_1.readString)(item, 'id') === permissionID);
    return (0, opencodeV2Utils_1.readString)(match, 'sessionID') || undefined;
}
function oauthScopeKey(endpoint, cwd, providerID, methodIndex) {
    return JSON.stringify([endpoint.baseUrl, cwd ?? '', providerID, methodIndex]);
}
function oauthAttemptKey(scopeKey, attemptID) {
    return JSON.stringify([scopeKey, attemptID]);
}
function requiresProviderLocation(pathname) {
    return (pathname === '/provider' ||
        pathname === '/provider/auth' ||
        pathname === '/auth' ||
        /^\/auth\/[^/]+(?:\/key)?$/.test(pathname) ||
        /^\/provider\/[^/]+\/oauth\/(?:authorize|callback|cancel)$/.test(pathname));
}
async function cancelOAuthAttempt(state, fetcher, attempt) {
    attempt.cancelled = true;
    attempt.controller.abort();
    if (attempt.cleanup)
        return attempt.cleanup;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OAUTH_CANCEL_TIMEOUT_MS);
    const request = createRawRequest(fetcher, attempt.endpoint, { cwd: attempt.cwd, signal: controller.signal }, attempt.cwd, true);
    const promise = request.noContent(oauthAttemptPath(attempt), { method: 'DELETE' }).then(() => {
        forgetOAuthAttempt(state, attempt);
    }).finally(() => { clearTimeout(timer); attempt.cleanup = undefined; });
    attempt.cleanup = promise;
    return promise;
}
function forgetOAuthAttempt(state, attempt) {
    if (state.oauthAttempts.get(attempt.key) === attempt)
        state.oauthAttempts.delete(attempt.key);
}
function oauthAttemptPath(attempt) {
    return `/api/integration/${encodeURIComponent(attempt.integrationID)}/connect/oauth/${encodeURIComponent(attempt.attemptID)}`;
}
function readOAuthTime(value) {
    const time = (0, opencodeV2Utils_1.readNestedRecord)(value, 'time');
    const created = (0, opencodeV2Utils_1.readFinite)(time?.created);
    const expires = (0, opencodeV2Utils_1.readFinite)(time?.expires);
    if (created === undefined || expires === undefined)
        throw new Error('OpenCode returned invalid OAuth attempt timing.');
    return { created, expires };
}
async function completeOAuthAttempt(state, fetcher, attempt, callerSignal, code) {
    const signal = callerSignal
        ? AbortSignal.any([callerSignal, attempt.controller.signal]) : attempt.controller.signal;
    const request = createRawRequest(fetcher, attempt.endpoint, { cwd: attempt.cwd, signal }, attempt.cwd, true);
    const basePath = oauthAttemptPath(attempt);
    let settled = false;
    try {
        if (code)
            await request.noContent(`${basePath}/complete`, { method: 'POST', body: JSON.stringify({ code }) });
        while (true) {
            if (signal.aborted || attempt.cancelled || state.disposed)
                throw (0, opencodeV2Utils_1.oauthAbortError)();
            const payload = await request.json(basePath);
            if (signal.aborted || attempt.cancelled || state.disposed)
                throw (0, opencodeV2Utils_1.oauthAbortError)();
            const detail = (0, opencodeV2Utils_1.readData)(payload);
            const status = (0, opencodeV2Utils_1.readNestedString)(detail, 'status');
            if (status === 'complete') {
                settled = true;
                (0, opencodeV2Providers_1.clearProviderSnapshot)(state);
                return true;
            }
            if (status === 'failed' || status === 'expired') {
                settled = true;
                throw new Error(status === 'failed'
                    ? (0, opencodeV2Utils_1.readNestedString)(detail, 'message') || 'OpenCode OAuth authorization failed.'
                    : 'OpenCode OAuth authorization expired. Start authorization again.');
            }
            if (status !== 'pending')
                throw new Error('OpenCode returned an invalid OAuth attempt status.');
            const time = readOAuthTime(detail);
            if (Date.now() >= time.expires)
                throw new Error('OpenCode OAuth authorization expired. Start authorization again.');
            await (0, opencodeV2Utils_1.delay)(Math.min(OAUTH_POLL_INTERVAL_MS, time.expires - Date.now()), signal);
        }
    }
    catch (error) {
        const aborted = signal.aborted || attempt.cancelled || state.disposed;
        if (!settled) {
            await cancelOAuthAttempt(state, fetcher, attempt).catch((cleanupError) => {
                console.warn('[opencode-ui] OAuth attempt cleanup failed:', cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
            });
        }
        throw aborted ? (0, opencodeV2Utils_1.oauthAbortError)() : error;
    }
    finally {
        if (settled)
            forgetOAuthAttempt(state, attempt);
    }
}
async function disposeOpencodeV2Adapter(state, fetcher) {
    state.disposed = true;
    await Promise.allSettled([...state.oauthAttempts.values()].map((attempt) => cancelOAuthAttempt(state, fetcher, attempt)));
    (0, opencodeV2Providers_1.clearProviderSnapshot)(state);
}
function parseInternalPath(pathname) {
    return new URL(pathname, 'http://opencode.local');
}
function queryString(params) {
    const value = params.toString();
    return value ? `?${value}` : '';
}
function parseBody(value) {
    if (!value?.trim())
        return {};
    try {
        return (0, opencodeV2Utils_1.readRecord)(JSON.parse(value)) ?? {};
    }
    catch {
        throw new Error('OpenCode V2 request body must be valid JSON.');
    }
}
//# sourceMappingURL=opencodeV2Adapter.js.map