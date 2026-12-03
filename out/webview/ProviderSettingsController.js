"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderSettingsController = void 0;
const vscode = __importStar(require("vscode"));
const node_crypto_1 = require("node:crypto");
const diagnostics_1 = require("../diagnostics");
const serveManager_1 = require("../bridge/serveManager");
const providerCatalog_1 = require("../providerCatalog");
const providerSettings_1 = require("../providerSettings");
const providerUpstreamModels_1 = require("../providerUpstreamModels");
const sidebarHelpers_1 = require("./sidebarHelpers");
class ProviderSettingsController {
    constructor(host) {
        this.host = host;
        this.sources = new Map();
        this.oauthFlows = new Map();
    }
    dispose() {
        for (const flow of this.oauthFlows.values())
            flow.controller.abort();
        this.oauthFlows.clear();
        this.sources.clear();
    }
    async handleProviderSettingsGetRequest(webview, requestId, scope, forceRefresh, sourceId) {
        try {
            const snapshot = await this.buildProviderSettingsSnapshot(scope, forceRefresh, sourceId);
            this.host.respond(webview, {
                type: "provider.settings.get.response",
                requestId,
                ok: true,
                payload: snapshot,
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "读取 provider 配置失败。");
        }
    }
    async handleProviderSettingsModelsRequest(webview, requestId, providerId, forceRefresh) {
        try {
            const catalog = await this.host.getProviderSettingsCatalog(forceRefresh);
            this.host.respond(webview, {
                type: "provider.settings.models.response",
                requestId,
                ok: true,
                payload: {
                    providerId,
                    models: catalog.modelsByProvider.get(providerId) ?? [],
                },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "读取 provider 模型目录失败。");
        }
    }
    async handleProviderSettingsUpstreamModelsRequest(webview, requestId, scope, draft, endpoint, sourceId) {
        try {
            const cwd = this.host.getDefaultCwd();
            const runtime = await this.host.getRuntime(cwd);
            this.assertProviderSettingsWorkspace(cwd);
            const configVersion = runtime.apiVersion === "v2" ? "v2" : "v1";
            const catalog = await this.host.getProviderSettingsCatalog(false);
            this.assertProviderSettingsWorkspace(cwd);
            const result = await (0, providerUpstreamModels_1.fetchProviderUpstreamModels)(scope, draft, endpoint, {
                ...this.getProviderSettingsPathContext(configVersion, scope, sourceId),
                configuredBaseURL: catalog.entries.find((entry) => entry.id === (draft.originalId ?? draft.id))?.api,
                resolveStoredApiKey: async (providerId) => {
                    this.assertProviderSettingsWorkspace(cwd);
                    const credential = await this.host.requestServeJson(`/auth/${encodeURIComponent(providerId)}/key`, { endpoint: runtime, cwd });
                    this.assertProviderSettingsWorkspace(cwd);
                    return credential?.key;
                },
            });
            this.assertProviderSettingsWorkspace(cwd);
            this.host.respond(webview, {
                type: "provider.settings.upstreamModels.response",
                requestId,
                ok: true,
                payload: {
                    providerId: draft.id,
                    endpoint: result.endpoint,
                    models: result.models,
                },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "拉取上游模型失败。");
        }
    }
    async handleProviderSettingsSaveRequest(webview, requestId, scope, revision, draft, sourceId) {
        try {
            await (0, providerSettings_1.saveProviderConfigDraft)(scope, revision, draft, this.getProviderSettingsPathContext(await this.host.isV2Runtime() ? "v2" : "v1", scope, sourceId));
            try {
                await this.host.syncProviderCredential(draft);
            }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                throw new Error(`配置文件已保存，但 credential 更新失败：${detail}`);
            }
            try {
                await this.host.reloadServeConfiguration();
            }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                throw new Error(`配置文件已保存，但 OpenCode 重新载入配置失败：${detail}`);
            }
            this.host.invalidateProviderCaches();
            const snapshot = await this.buildProviderSettingsSnapshot(scope, true, sourceId);
            this.host.respond(webview, {
                type: "provider.settings.save.response",
                requestId,
                ok: true,
                payload: snapshot,
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "保存 provider 配置失败。");
        }
    }
    async handleProviderSettingsDeleteRequest(webview, requestId, scope, revision, providerId, sourceId) {
        try {
            await (0, providerSettings_1.deleteProviderConfigDraft)(scope, revision, providerId, this.getProviderSettingsPathContext(await this.host.isV2Runtime() ? "v2" : "v1", scope, sourceId));
            await this.host.reloadServeConfiguration();
            this.host.invalidateProviderCaches();
            const snapshot = await this.buildProviderSettingsSnapshot(scope, true, sourceId);
            this.host.respond(webview, {
                type: "provider.settings.delete.response",
                requestId,
                ok: true,
                payload: snapshot,
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "删除 provider 配置失败。");
        }
    }
    async handleProviderSettingsOpenConfigRequest(webview, requestId, scope, sourceId) {
        try {
            const document = await (0, providerSettings_1.ensureProviderConfigFile)(scope, this.getProviderSettingsPathContext(await this.host.isV2Runtime() ? "v2" : "v1", scope, sourceId));
            const textDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(document.path));
            await vscode.window.showTextDocument(textDocument, {
                preview: false,
                preserveFocus: false,
            });
            this.host.respond(webview, {
                type: "provider.settings.openConfig.response",
                requestId,
                ok: true,
                payload: { scope, path: document.path },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "打开 provider 配置失败。");
        }
    }
    async handleProviderAuthApiRequest(webview, requestId, providerId, key, metadata) {
        try {
            const body = {
                type: "api",
                key,
                ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
            };
            await this.host.requestServeNoContent(`/auth/${encodeURIComponent(providerId)}`, {
                method: "PUT",
                body: JSON.stringify(body),
                includeCwd: false,
            });
            this.host.invalidateProviderCaches();
            this.host.respond(webview, {
                type: "provider.auth.api.response",
                requestId,
                ok: true,
                payload: { providerId },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "保存 Provider API key 失败。");
        }
    }
    async handleProviderAuthOAuthAuthorizeRequest(webview, requestId, providerId, method, inputs, flowId = requestId) {
        if (this.host.isDisposed())
            return;
        const previous = this.oauthFlows.get(flowId);
        if (previous) {
            void this.cancelProviderOAuthFlow(previous).catch((error) => (0, diagnostics_1.logWarn)(`取消旧 Provider OAuth 登录失败：${error instanceof Error ? error.message : String(error)}`));
        }
        const flow = {
            flowId, providerId, method, webview,
            controller: new AbortController(), cwd: this.host.getDefaultCwd() ?? "",
        };
        this.oauthFlows.set(flowId, flow);
        try {
            flow.endpoint = await (0, serveManager_1.ensureServeRunning)(flow.cwd || undefined);
            if (!this.isCurrentProviderOAuthFlow(flow))
                return;
            const authorization = await this.host.requestServeJson(`/provider/${encodeURIComponent(providerId)}/oauth/authorize`, {
                method: "POST",
                body: JSON.stringify({ method, inputs }),
                cwd: flow.cwd,
                endpoint: flow.endpoint,
                signal: flow.controller.signal,
            });
            if (!authorization) {
                throw new Error("OpenCode 未返回 OAuth 授权信息。");
            }
            flow.authorization = authorization;
            if (!this.isCurrentProviderOAuthFlow(flow)) {
                await this.cancelProviderOAuthFlow(flow);
                return;
            }
            await this.openProviderAuthUrl(authorization.url);
            if (!this.isCurrentProviderOAuthFlow(flow))
                return;
            this.host.respond(webview, {
                type: "provider.auth.oauth.authorize.response",
                requestId,
                ok: true,
                payload: { providerId, method, authorization, flowId },
            });
        }
        catch (error) {
            const active = this.isCurrentProviderOAuthFlow(flow);
            await this.cancelProviderOAuthFlow(flow).catch((cleanupError) => (0, diagnostics_1.logWarn)(`清理 Provider OAuth 登录失败：${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`));
            if (!active)
                return;
            this.host.respondError(webview, requestId, error, "启动 Provider OAuth 登录失败。");
        }
    }
    async handleProviderAuthOAuthCallbackRequest(webview, requestId, providerId, method, code, flowId, attemptID) {
        let flow;
        try {
            flow = this.findProviderOAuthFlow(webview, providerId, method, flowId, attemptID);
            if (!flow || !flow.authorization || !this.isCurrentProviderOAuthFlow(flow)) {
                throw new Error("Provider OAuth 登录已结束，请重新启动授权。");
            }
            const authorization = flow.authorization;
            await this.host.requestServeJson(`/provider/${encodeURIComponent(providerId)}/oauth/callback`, {
                method: "POST",
                body: JSON.stringify({ method, ...(code ? { code } : {}),
                    ...(authorization.attemptID ? { attemptID: authorization.attemptID } : {}) }),
                cwd: flow.cwd,
                endpoint: flow.endpoint,
                signal: flow.controller.signal,
            });
            if (!this.isCurrentProviderOAuthFlow(flow))
                return;
            this.oauthFlows.delete(flow.flowId);
            this.host.invalidateProviderCaches();
            this.host.respond(webview, {
                type: "provider.auth.oauth.callback.response",
                requestId,
                ok: true,
                payload: { providerId, flowId: flow.flowId, attemptID: authorization.attemptID },
            });
        }
        catch (error) {
            if (flow) {
                const active = this.isCurrentProviderOAuthFlow(flow);
                await this.cancelProviderOAuthFlow(flow).catch((cleanupError) => (0, diagnostics_1.logWarn)(`清理 Provider OAuth 登录失败：${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`));
                if (!active)
                    return;
            }
            if (this.host.isDisposed())
                return;
            this.host.respondError(webview, requestId, error, "完成 Provider OAuth 登录失败。");
        }
    }
    isCurrentProviderOAuthFlow(flow) {
        return !this.host.isDisposed() && !flow.controller.signal.aborted
            && this.oauthFlows.get(flow.flowId) === flow;
    }
    findProviderOAuthFlow(webview, providerId, method, flowId, attemptID) {
        const flows = flowId ? [this.oauthFlows.get(flowId)] : [...this.oauthFlows.values()];
        const matches = flows.filter((flow) => flow !== undefined
            && flow.webview === webview && flow.providerId === providerId && flow.method === method
            && (!attemptID || flow.authorization?.attemptID === attemptID));
        return matches.length === 1 ? matches[0] : undefined;
    }
    async cancelProviderOAuthFlow(flow) {
        flow.controller.abort();
        if (this.oauthFlows.get(flow.flowId) === flow)
            this.oauthFlows.delete(flow.flowId);
        if (flow.endpoint?.apiVersion === "v2" && flow.authorization?.attemptID) {
            await this.host.requestServeJson(`/provider/${encodeURIComponent(flow.providerId)}/oauth/cancel`, {
                method: "POST", cwd: flow.cwd, endpoint: flow.endpoint,
                signal: AbortSignal.timeout(6000),
                body: JSON.stringify({ method: flow.method, attemptID: flow.authorization.attemptID }),
            });
        }
    }
    async handleProviderAuthOAuthCancelRequest(webview, requestId, providerId, method, flowId, attemptID) {
        try {
            const flow = this.findProviderOAuthFlow(webview, providerId, method, flowId, attemptID);
            if (!flow && this.oauthFlows.has(flowId)) {
                throw new Error("Provider OAuth 登录标识不匹配。");
            }
            if (flow)
                await this.cancelProviderOAuthFlow(flow);
            if (this.host.isDisposed())
                return;
            this.host.respond(webview, {
                type: "provider.auth.oauth.cancel.response", requestId, ok: true,
                payload: { providerId, flowId },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "取消 Provider OAuth 登录失败。");
        }
    }
    async handleProviderAuthDisconnectRequest(webview, requestId, providerId) {
        try {
            await this.host.requestServeNoContent(`/auth/${encodeURIComponent(providerId)}`, {
                method: "DELETE",
                includeCwd: false,
            });
            this.host.invalidateProviderCaches();
            this.host.respond(webview, {
                type: "provider.auth.disconnect.response",
                requestId,
                ok: true,
                payload: { providerId },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "移除 Provider 登录凭据失败。");
        }
    }
    async handleProviderAuthOpenExternalRequest(webview, requestId, url) {
        try {
            await this.openProviderAuthUrl(url);
            this.host.respond(webview, {
                type: "provider.auth.openExternal.response",
                requestId,
                ok: true,
                payload: { url },
            });
        }
        catch (error) {
            this.host.respondError(webview, requestId, error, "打开 Provider 授权链接失败。");
        }
    }
    async openProviderAuthUrl(value) {
        let url;
        try {
            url = new URL(value);
        }
        catch {
            throw new Error("OpenCode 返回了无效的授权链接。");
        }
        if (url.protocol !== "https:" && url.protocol !== "http:") {
            throw new Error("只允许打开 HTTP 或 HTTPS 授权链接。");
        }
        const opened = await vscode.env.openExternal(vscode.Uri.parse(url.toString(), true));
        if (!opened) {
            throw new Error("系统未能打开默认浏览器。");
        }
    }
    getProviderSettingsPathContext(configVersion, scope, sourceId) {
        const cwd = this.host.getDefaultCwd();
        const source = sourceId ? this.sources.get(sourceId) : undefined;
        if (sourceId && (!source || source.cwd !== cwd || source.scope !== scope)) {
            throw new Error("配置来源已失效或不属于当前工作区与作用域。请刷新设置后再操作。");
        }
        return {
            workspaceFolder: cwd,
            ...(configVersion ? { configVersion } : {}),
            ...(source ? { sourcePath: source.path } : {}),
        };
    }
    assertProviderSettingsWorkspace(cwd) {
        if (this.host.isDisposed() || cwd !== this.host.getDefaultCwd()) {
            throw new Error("工作区已改变，请重新打开模型配置。");
        }
    }
    async buildProviderSettingsSnapshot(scope, forceRefresh, sourceId) {
        const cwd = this.host.getDefaultCwd();
        const configVersion = await this.host.isV2Runtime(cwd) ? "v2" : "v1";
        this.assertProviderSettingsWorkspace(cwd);
        const [document, catalog, storedCredentials] = await Promise.all([
            (0, providerSettings_1.readProviderConfigDocument)(scope, this.getProviderSettingsPathContext(configVersion, scope, sourceId)),
            this.host.getProviderSettingsCatalog(forceRefresh),
            this.host.loadStoredProviderCredentials(),
        ]);
        this.assertProviderSettingsWorkspace(cwd);
        const discoveredSources = document.sources ?? [{ path: document.path, providerIds: [] }];
        for (const [id, source] of this.sources) {
            if (source.cwd !== cwd || (source.scope === scope && !discoveredSources.some((item) => item.path === source.path))) {
                this.sources.delete(id);
            }
        }
        const sources = discoveredSources.map((source) => {
            const existing = [...this.sources].find(([, cached]) => cached.cwd === cwd && cached.scope === scope && cached.path === source.path);
            const id = existing?.[0] ?? (0, node_crypto_1.randomUUID)();
            this.sources.set(id, { scope, cwd, path: source.path });
            return { id, path: source.path, providerIds: [...source.providerIds] };
        });
        while (this.sources.size > 128) {
            const oldest = this.sources.keys().next().value;
            if (!oldest)
                break;
            this.sources.delete(oldest);
        }
        const providerIdentities = new Map(catalog.entries.map((entry) => [entry.id, { id: entry.id, label: entry.label }]));
        const configuredProviders = {
            ...((0, sidebarHelpers_1.isRecord)(document.config.provider)
                ? document.config.provider
                : {}),
            ...((0, sidebarHelpers_1.isRecord)(document.config.providers)
                ? document.config.providers
                : {}),
        };
        for (const [id, value] of Object.entries(configuredProviders)) {
            const provider = (0, sidebarHelpers_1.isRecord)(value) ? value : undefined;
            providerIdentities.set(id, {
                id,
                label: typeof provider?.name === "string" && provider.name.trim() ? provider.name : id,
            });
        }
        const storedCredentialProviderIds = (0, providerCatalog_1.resolveStoredCredentialProviderIds)(storedCredentials, [...providerIdentities.values()]);
        const storedCredentialTypes = (0, providerCatalog_1.resolveStoredCredentialTypes)(storedCredentials, [...providerIdentities.values()]);
        const configured = (0, providerSettings_1.providerConfigToDrafts)(document.config, {
            connectedProviderIds: catalog.connectedProviderIds,
            storedCredentialProviderIds,
            knownProviderIds: catalog.builtInProviderIds,
            configVersion,
        });
        const catalogEntries = catalog.entries.map((entry) => ({
            ...entry,
            credentialStored: storedCredentialProviderIds.has(entry.id),
            credentialType: storedCredentialTypes.get(entry.id) ?? null,
        }));
        return {
            scope,
            path: document.path,
            exists: document.exists,
            revision: document.revision,
            workspaceAvailable: document.workspaceAvailable,
            customConfigPath: document.customConfigPath,
            sources,
            sourceId: sources.find((source) => source.path === document.path)?.id,
            catalog: (0, providerCatalog_1.mergeConfiguredCatalogEntries)(catalogEntries, configured),
            configured,
        };
    }
}
exports.ProviderSettingsController = ProviderSettingsController;
//# sourceMappingURL=ProviderSettingsController.js.map