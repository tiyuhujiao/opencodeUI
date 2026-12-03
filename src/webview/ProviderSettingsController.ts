import * as vscode from 'vscode'
import { randomUUID } from 'node:crypto'
import { logWarn } from '../diagnostics'
import { ensureServeRunning } from '../bridge/serveManager'
import type { OpencodeServeEndpoint, OpencodeServeRequestOptions } from '../bridge/opencodeServeClient'
import { parseAuthList } from '../bridge/parsers'
import type { ExtensionResponseMessage, ModelSummary, ProviderAuthAuthorization, ProviderSettingsDraft, ProviderSettingsScope, ProviderSettingsSnapshot } from '../shared/protocol'
import type { V2FormAnswer } from '../shared/opencodeV2Form'
import { mergeConfiguredCatalogEntries, resolveStoredCredentialProviderIds, resolveStoredCredentialTypes, type NormalizedProviderCatalog } from '../providerCatalog'
import { deleteProviderConfigDraft, ensureProviderConfigFile, providerConfigToDrafts, readProviderConfigDocument, saveProviderConfigDraft, type ProviderSettingsPathOptions } from '../providerSettings'
import { fetchProviderUpstreamModels } from '../providerUpstreamModels'
import { isRecord, type CachedModelEntry } from './sidebarHelpers'

type ProviderSettingsSourceRecord = { scope: ProviderSettingsScope; cwd: string | undefined; path: string }

export type ProviderOAuthFlow = {
  flowId: string
  providerId: string
  method: number
  webview: vscode.Webview
  controller: AbortController
  cwd: string
  endpoint?: OpencodeServeEndpoint
  authorization?: ProviderAuthAuthorization
}

export type ProviderSettingsControllerHost = {
  getDefaultCwd(): string | undefined
  isDisposed(): boolean
  isV2Runtime(cwd?: string): Promise<boolean>
  getRuntime(cwd?: string): Promise<OpencodeServeEndpoint>
  requestServeJson<T = unknown>(pathname: string, options?: OpencodeServeRequestOptions): Promise<T>
  requestServeNoContent(pathname: string, options?: OpencodeServeRequestOptions): Promise<void>
  getProviderSettingsCatalog(forceRefresh: boolean): Promise<NormalizedProviderCatalog>
  loadStoredProviderCredentials(): Promise<ReturnType<typeof parseAuthList>>
  getModelsPayload(providerId?: string, forceRefresh?: boolean): Promise<ModelSummary[]>
  getAllModelsPayload(forceRefresh?: boolean): Promise<CachedModelEntry[]>
  syncProviderCredential(draft: ProviderSettingsDraft): Promise<void>
  invalidateProviderCaches(): void
  reloadServeConfiguration(): Promise<void>
  respond(webview: vscode.Webview, message: ExtensionResponseMessage): void
  respondError(webview: vscode.Webview, requestId: string, error: unknown, fallback: string): void
}

export class ProviderSettingsController {
  public readonly sources = new Map<string, ProviderSettingsSourceRecord>()
  public readonly oauthFlows = new Map<string, ProviderOAuthFlow>()

  public constructor(private readonly host: ProviderSettingsControllerHost) {}

  public dispose(): void {
    for (const flow of this.oauthFlows.values()) flow.controller.abort()
    this.oauthFlows.clear()
    this.sources.clear()
  }

public async handleProviderSettingsGetRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		forceRefresh: boolean,
		sourceId?: string,
	): Promise<void> {
		try {
			const snapshot = await this.buildProviderSettingsSnapshot(scope, forceRefresh, sourceId);
			this.host.respond(webview, {
				type: "provider.settings.get.response",
				requestId,
				ok: true,
				payload: snapshot,
			});
		} catch (error) {
			this.host.respondError(webview, requestId, error, "读取 provider 配置失败。");
		}
	}

public async handleProviderSettingsModelsRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		forceRefresh: boolean,
	): Promise<void> {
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "读取 provider 模型目录失败。");
		}
	}

public async handleProviderSettingsUpstreamModelsRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		draft: ProviderSettingsDraft,
		endpoint: string,
		sourceId?: string,
	): Promise<void> {
		try {
			const cwd = this.host.getDefaultCwd();
			const runtime = await this.host.getRuntime(cwd);
			this.assertProviderSettingsWorkspace(cwd);
			const configVersion = runtime.apiVersion === "v2" ? "v2" : "v1";
			const catalog = await this.host.getProviderSettingsCatalog(false);
			this.assertProviderSettingsWorkspace(cwd);
			const result = await fetchProviderUpstreamModels(scope, draft, endpoint, {
				...this.getProviderSettingsPathContext(configVersion, scope, sourceId),
				configuredBaseURL: catalog.entries.find((entry) => entry.id === (draft.originalId ?? draft.id))?.api,
				resolveStoredApiKey: async (providerId) => {
					this.assertProviderSettingsWorkspace(cwd);
					const credential = await this.host.requestServeJson<{ key?: string }>(
						`/auth/${encodeURIComponent(providerId)}/key`,
						{ endpoint: runtime, cwd },
					);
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "拉取上游模型失败。");
		}
	}

public async handleProviderSettingsSaveRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		revision: string,
		draft: ProviderSettingsDraft,
		sourceId?: string,
	): Promise<void> {
		try {
			await saveProviderConfigDraft(
				scope,
				revision,
				draft,
				this.getProviderSettingsPathContext(
					await this.host.isV2Runtime() ? "v2" : "v1",
					scope,
					sourceId,
				),
			);
			try {
				await this.host.syncProviderCredential(draft);
			} catch (error) {
				const detail = error instanceof Error ? error.message : String(error);
				throw new Error(`配置文件已保存，但 credential 更新失败：${detail}`);
			}
			try {
				await this.host.reloadServeConfiguration();
			} catch (error) {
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "保存 provider 配置失败。");
		}
	}

public async handleProviderSettingsDeleteRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		revision: string,
		providerId: string,
		sourceId?: string,
	): Promise<void> {
		try {
			await deleteProviderConfigDraft(
				scope,
				revision,
				providerId,
				this.getProviderSettingsPathContext(
					await this.host.isV2Runtime() ? "v2" : "v1",
					scope,
					sourceId,
				),
			);
			await this.host.reloadServeConfiguration();
			this.host.invalidateProviderCaches();
			const snapshot = await this.buildProviderSettingsSnapshot(scope, true, sourceId);
			this.host.respond(webview, {
				type: "provider.settings.delete.response",
				requestId,
				ok: true,
				payload: snapshot,
			});
		} catch (error) {
			this.host.respondError(webview, requestId, error, "删除 provider 配置失败。");
		}
	}

public async handleProviderSettingsOpenConfigRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		sourceId?: string,
	): Promise<void> {
		try {
			const document = await ensureProviderConfigFile(
				scope,
				this.getProviderSettingsPathContext(await this.host.isV2Runtime() ? "v2" : "v1", scope, sourceId),
			);
			const textDocument = await vscode.workspace.openTextDocument(
				vscode.Uri.file(document.path),
			);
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "打开 provider 配置失败。");
		}
	}

public async handleProviderAuthApiRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		key: string,
		metadata: V2FormAnswer,
	): Promise<void> {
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "保存 Provider API key 失败。");
		}
	}

public async handleProviderAuthOAuthAuthorizeRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		method: number,
		inputs: V2FormAnswer,
		flowId = requestId,
	): Promise<void> {
		if (this.host.isDisposed()) return;
		const previous = this.oauthFlows.get(flowId);
		if (previous) {
			void this.cancelProviderOAuthFlow(previous).catch((error) =>
				logWarn(`取消旧 Provider OAuth 登录失败：${error instanceof Error ? error.message : String(error)}`),
			);
		}
		const flow: ProviderOAuthFlow = {
			flowId, providerId, method, webview,
			controller: new AbortController(), cwd: this.host.getDefaultCwd() ?? "",
		};
		this.oauthFlows.set(flowId, flow);
		try {
			flow.endpoint = await ensureServeRunning(flow.cwd || undefined);
			if (!this.isCurrentProviderOAuthFlow(flow)) return;
			const authorization = await this.host.requestServeJson<ProviderAuthAuthorization | null>(
				`/provider/${encodeURIComponent(providerId)}/oauth/authorize`,
				{
					method: "POST",
					body: JSON.stringify({ method, inputs }),
					cwd: flow.cwd,
					endpoint: flow.endpoint,
					signal: flow.controller.signal,
				},
			);
			if (!authorization) {
				throw new Error("OpenCode 未返回 OAuth 授权信息。");
			}
			flow.authorization = authorization;
			if (!this.isCurrentProviderOAuthFlow(flow)) {
				await this.cancelProviderOAuthFlow(flow);
				return;
			}
			await this.openProviderAuthUrl(authorization.url);
			if (!this.isCurrentProviderOAuthFlow(flow)) return;
			this.host.respond(webview, {
				type: "provider.auth.oauth.authorize.response",
				requestId,
				ok: true,
				payload: { providerId, method, authorization, flowId },
			});
		} catch (error) {
			const active = this.isCurrentProviderOAuthFlow(flow);
			await this.cancelProviderOAuthFlow(flow).catch((cleanupError) =>
				logWarn(`清理 Provider OAuth 登录失败：${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`),
			);
			if (!active) return;
			this.host.respondError(webview, requestId, error, "启动 Provider OAuth 登录失败。");
		}
	}

public async handleProviderAuthOAuthCallbackRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		method: number,
		code?: string,
		flowId?: string,
		attemptID?: string,
	): Promise<void> {
		let flow: ProviderOAuthFlow | undefined;
		try {
			flow = this.findProviderOAuthFlow(webview, providerId, method, flowId, attemptID);
			if (!flow || !flow.authorization || !this.isCurrentProviderOAuthFlow(flow)) {
				throw new Error("Provider OAuth 登录已结束，请重新启动授权。");
			}
			const authorization = flow.authorization;
			await this.host.requestServeJson<boolean>(
				`/provider/${encodeURIComponent(providerId)}/oauth/callback`,
				{
					method: "POST",
					body: JSON.stringify({ method, ...(code ? { code } : {}),
						...(authorization.attemptID ? { attemptID: authorization.attemptID } : {}) }),
					cwd: flow.cwd,
					endpoint: flow.endpoint,
					signal: flow.controller.signal,
				},
			);
			if (!this.isCurrentProviderOAuthFlow(flow)) return;
			this.oauthFlows.delete(flow.flowId);
			this.host.invalidateProviderCaches();
			this.host.respond(webview, {
				type: "provider.auth.oauth.callback.response",
				requestId,
				ok: true,
				payload: { providerId, flowId: flow.flowId, attemptID: authorization.attemptID },
			});
		} catch (error) {
			if (flow) {
				const active = this.isCurrentProviderOAuthFlow(flow);
				await this.cancelProviderOAuthFlow(flow).catch((cleanupError) =>
					logWarn(`清理 Provider OAuth 登录失败：${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`),
				);
				if (!active) return;
			}
			if (this.host.isDisposed()) return;
			this.host.respondError(webview, requestId, error, "完成 Provider OAuth 登录失败。");
		}
	}

  public isCurrentProviderOAuthFlow(flow: ProviderOAuthFlow): boolean {
		return !this.host.isDisposed() && !flow.controller.signal.aborted
			&& this.oauthFlows.get(flow.flowId) === flow;
	}

  public findProviderOAuthFlow(
		webview: vscode.Webview, providerId: string, method: number,
		flowId?: string, attemptID?: string,
	): ProviderOAuthFlow | undefined {
		const flows = flowId ? [this.oauthFlows.get(flowId)] : [...this.oauthFlows.values()];
		const matches = flows.filter((flow): flow is ProviderOAuthFlow => flow !== undefined
			&& flow.webview === webview && flow.providerId === providerId && flow.method === method
			&& (!attemptID || flow.authorization?.attemptID === attemptID));
		return matches.length === 1 ? matches[0] : undefined;
	}

  public async cancelProviderOAuthFlow(flow: ProviderOAuthFlow): Promise<void> {
		flow.controller.abort();
		if (this.oauthFlows.get(flow.flowId) === flow) this.oauthFlows.delete(flow.flowId);
		if (flow.endpoint?.apiVersion === "v2" && flow.authorization?.attemptID) {
			await this.host.requestServeJson<boolean>(`/provider/${encodeURIComponent(flow.providerId)}/oauth/cancel`, {
				method: "POST", cwd: flow.cwd, endpoint: flow.endpoint,
				signal: AbortSignal.timeout(6_000),
				body: JSON.stringify({ method: flow.method, attemptID: flow.authorization.attemptID }),
			});
		}
	}

public async handleProviderAuthOAuthCancelRequest(
		webview: vscode.Webview, requestId: string, providerId: string, method: number,
		flowId: string, attemptID?: string,
	): Promise<void> {
		try {
			const flow = this.findProviderOAuthFlow(webview, providerId, method, flowId, attemptID);
			if (!flow && this.oauthFlows.has(flowId)) {
				throw new Error("Provider OAuth 登录标识不匹配。");
			}
			if (flow) await this.cancelProviderOAuthFlow(flow);
			if (this.host.isDisposed()) return;
			this.host.respond(webview, {
				type: "provider.auth.oauth.cancel.response", requestId, ok: true,
				payload: { providerId, flowId },
			});
		} catch (error) {
			this.host.respondError(webview, requestId, error, "取消 Provider OAuth 登录失败。");
		}
	}

public async handleProviderAuthDisconnectRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
	): Promise<void> {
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
		} catch (error) {
			this.host.respondError(webview, requestId, error, "移除 Provider 登录凭据失败。");
		}
	}

public async handleProviderAuthOpenExternalRequest(
		webview: vscode.Webview,
		requestId: string,
		url: string,
	): Promise<void> {
		try {
			await this.openProviderAuthUrl(url);
			this.host.respond(webview, {
				type: "provider.auth.openExternal.response",
				requestId,
				ok: true,
				payload: { url },
			});
		} catch (error) {
			this.host.respondError(webview, requestId, error, "打开 Provider 授权链接失败。");
		}
	}

  public async openProviderAuthUrl(value: string): Promise<void> {
		let url: URL;
		try {
			url = new URL(value);
		} catch {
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

  public getProviderSettingsPathContext(
		configVersion?: "v1" | "v2",
		scope?: ProviderSettingsScope,
		sourceId?: string,
	): ProviderSettingsPathOptions {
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

  public assertProviderSettingsWorkspace(cwd: string | undefined): void {
		if (this.host.isDisposed() || cwd !== this.host.getDefaultCwd()) {
			throw new Error("工作区已改变，请重新打开模型配置。");
		}
	}

  public async buildProviderSettingsSnapshot(
		scope: ProviderSettingsScope,
		forceRefresh: boolean,
		sourceId?: string,
	): Promise<ProviderSettingsSnapshot> {
		const cwd = this.host.getDefaultCwd();
		const configVersion = await this.host.isV2Runtime(cwd) ? "v2" : "v1";
		this.assertProviderSettingsWorkspace(cwd);
		const [document, catalog, storedCredentials] = await Promise.all([
			readProviderConfigDocument(
				scope,
				this.getProviderSettingsPathContext(configVersion, scope, sourceId),
			),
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
			const id = existing?.[0] ?? randomUUID();
			this.sources.set(id, { scope, cwd, path: source.path });
			return { id, path: source.path, providerIds: [...source.providerIds] };
		});
		while (this.sources.size > 128) {
			const oldest = this.sources.keys().next().value;
			if (!oldest) break;
			this.sources.delete(oldest);
		}
		const providerIdentities = new Map(
			catalog.entries.map((entry) => [entry.id, { id: entry.id, label: entry.label }]),
		);
		const configuredProviders = {
			...(
				isRecord(document.config.provider)
					? document.config.provider
					: {}
			),
			...(
				isRecord(document.config.providers)
					? document.config.providers
					: {}
			),
		};
		for (const [id, value] of Object.entries(configuredProviders)) {
			const provider = isRecord(value) ? value : undefined;
			providerIdentities.set(id, {
				id,
				label: typeof provider?.name === "string" && provider.name.trim() ? provider.name : id,
			});
		}
		const storedCredentialProviderIds = resolveStoredCredentialProviderIds(
			storedCredentials,
			[...providerIdentities.values()],
		);
		const storedCredentialTypes = resolveStoredCredentialTypes(
			storedCredentials,
			[...providerIdentities.values()],
		);
		const configured = providerConfigToDrafts(document.config, {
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
			catalog: mergeConfiguredCatalogEntries(catalogEntries, configured),
			configured,
		};
	}
}
