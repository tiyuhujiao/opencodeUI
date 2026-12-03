import * as vscode from "vscode";
import { tmpdir } from "node:os";
import * as fs from "node:fs";
import * as path from "node:path";
import { PlanWorkflow, type VerifiedPlanSource, type PlanEditorBuffer } from "../planWorkflow";
import {
	formatApprovedPlanPrompt,
	getPlanText,
	isCompletedPlanSource,
	isPlanRunRecord,
	type PlanExecutionContext,
	type PlanExecutionOptions,
	type PlanPreparation,
	type PlanRunRecord,
	type PlanSummary,
} from "../shared/plans";
import {
	agentList,
	authList,
	exportSessionToJsonText,
	modelsList,
	modelsVerbose,
	OpencodeCliError,
	opencodeVersion,
	sessionDelete,
	sessionListJson,
} from "../bridge/opencodeCli";
import {
	disposeServeManager,
	ensureServeRunning,
	restartServeForConfigChange,
} from "../bridge/serveManager";
import {
	OpencodeServeClient,
	type OpencodeServeEndpoint,
	type OpencodeServeRequestOptions,
} from "../bridge/opencodeServeClient";
import {
	resolveOpencodeBinary,
	withOpencodeBinInPath,
} from "../bridge/opencodeEnv";
import {
	buildOpencodeCompatibility,
	parseOpencodeVersionOutput,
} from "../bridge/opencodeCompatibility";
import { logError, logInfo, logWarn } from "../diagnostics";
import {
	liveMessagesToTranscript,
	buildProviderSummaries,
	extractConfiguredModelMetadata,
	extractConfiguredProviderLabels,
	extractModelDefinitionMetadata,
	parseAuthList,
	parseAgentList,
	parseModelsList,
	parseModelsVerbose,
	parseSessionListJson,
	filterSessionsByDirectory,
	mergeSessionsById,
	sortSessionsByUpdatedDesc,
	type SessionListItem,
} from "../bridge/parsers";
import {
	getRequestIdFromUnknown,
	isWebviewRequestMessage,
	isWhitelistedWebviewRequestType,
	type ExtensionResponseMessage,
	type AgentSummary,
	type HostKind,
	type ComposerMcpServerSummary,
	type ComposerSkillSummary,
	type WorkspaceResourceSummary,
	type ModelSummary,
	type OpencodeCompatibility,
	type ProviderSettingsDraft,	type ProviderSettingsScope,
	type ProviderSettingsSnapshot,
	type RunPromptPayload,
	type RunStreamEvent,
	type TranscriptMessage,
	type ActiveRunSnapshot,
	type TerminalRunSnapshot,
} from "../shared/protocol";
import { applyRunEventToTranscript } from "../shared/runTranscript";
import { mapAgentSummaries } from "../shared/agentSummary";
import type { V2FormAnswer } from "../shared/opencodeV2Form";
import type { EditorTaskDraft } from "../shared/editorContext";
import type {
	ResourceAgentMode,
	ResourceConfigurationKind,
	ResourceConfigurationSnapshot,
	ResourceConfigurationSource,
	ResourceDefinitionKind,
} from "../shared/resourceConfiguration";
import {
	assertResourceConfigurationSource,
	createResourceDefinition,
	listResourceConfiguration,
	resolveResourceConfigurationSource,
	validateResourceConfiguration,
	type NativeResourceConfigSource,
	type ResourceConfigurationOptions,
} from "../resourceConfiguration";
import {
	BLOCKER_POLL_INTERVAL_MS,
	armServeStreamTurn,
	canCompleteServeStreamTurn,
	createServeStreamState,
	delay,
	dispatchServeEvent,
	dispatchV2ServeEvent,
	hasPendingServeBlockers,
	isRunBlockerSession,
	isSessionIdleStatus,
	pollServeBlockers,
	recoverV2TurnTerminal,
	settleServeBlocker,
	type PendingPermissionEvent,
	type PendingQuestionEvent,
	type RunLifecycleAdapter,
	type ServeStreamState,
} from "./runLifecycle";
import { resolveNewSessionTitle } from "./sessionTitle";
import { SessionHistory } from "./sessionHistory";
import { SessionSearch } from "./sessionSearch";
import {
	MAX_PROMPT_QUEUE_ITEMS,
	adoptQueuedCommandMessage,
	createQueuedPrompt,
	removeQueuedPrompt,
	toRunQueueState,
	updateQueuedPromptMessage,
	type QueuedPromptEntry,
} from "./promptQueue";
import {
	type InlineDiffController,
	type InlineDiffRun,
	type InlineDiffSnapshot,
} from "../inlineDiff";
import {
	formatSessionMarkdown,
	resolveSessionExportPath,
} from "../sessionMarkdown";
import {	shouldDeleteStoredProviderCredential,
	type ProviderSettingsPathOptions,
} from "../providerSettings";
import {	normalizeProviderCatalog,	type NormalizedProviderCatalog,
} from "../providerCatalog";
import {
	ProviderSettingsController,
	type ProviderOAuthFlow,
} from "./ProviderSettingsController";

import {
  applyRevertToExportMessages,
  buildPromptParts,
  buildWorkspaceSearchGlobs,
  createInactiveInlineDiffController,
  decodeTempfileImage,
  detectImageMimeType,
  hasModelThinkingCapability,
  isBareWorkspaceFilename,
  escapeGlobSegment,
  isCompatibleImageMime,
  isRecord,
  isSessionNotFoundError,
  normalizeComposerCommands,
  normalizeComposerMcpServers,
  normalizeComposerSkills,
  parseSessionMessageRecords,
  planPathKey,
  readCachedModelEntries,
  readSessionListItem,
  resolveOpencodeConfigPath,
  sanitizeTempfileName,
  scoreWorkspaceResource,
  splitModel,
  uniqueProviderIds,
  uniqueWorkspaceResources,
  type CachedModelEntry,
  type CachedModelsPayload,
  type SessionInfoResponse
} from './sidebarHelpers'
export {
  buildPromptParts,
  buildWorkspaceSearchGlobs,
  detectImageMimeType,
  normalizePromptFilePath
} from './sidebarHelpers'
export { summarizeSessionTitle } from "./sessionTitle";

const SESSION_LIST_CACHE_TTL_MS = 15_000;
const MODELS_CACHE_TTL_MS = 15 * 60_000;
const PROVIDER_SETTINGS_CATALOG_TTL_MS = 5 * 60_000;
const OPENCODE_COMPATIBILITY_CACHE_TTL_MS = 15 * 60_000;
const OPENCODE_COMPATIBILITY_FAILURE_TTL_MS = 2 * 60_000;
const HIDDEN_WEBVIEW_RETENTION_MS = 2 * 60_000;
const TEMPFILE_TTL_MS = 30 * 60_000;
const MCP_TRANSITION_POLL_DELAYS_MS = [0, 250, 500, 750, 1_000, 1_500, 2_000, 2_500, 3_000] as const;
const STREAM_CONNECTION_TIMEOUT_MS = 10_000;
const PLAN_RUNS_WORKSPACE_KEY = "opencodeUI.planRuns";

type RunAdmissionOptions = {
	preparation: PlanPreparation;
	verify: () => Promise<void>;
};

type RunStartReservation = {
	requestId: string;
	controller: AbortController;
};

class EmittedRunError extends Error {
	public constructor(message: string) {
		super(message);
		this.name = "EmittedRunError";
	}
}

/**
 * `opencode agent list` on the legacy CLI prints the internal helper agents alongside the
 * real ones; the CLI picker hides them, and so does the extension. V2 servers flag hidden
 * agents themselves, so this list only applies to the v1 fallback path.
 */
const LEGACY_HIDDEN_AGENT_NAMES = new Set(["compaction", "summary", "title"]);

export class SidebarProvider
	implements vscode.WebviewViewProvider, vscode.Disposable
{
	private static readonly WORKSPACE_KEY_LAST_SELECTED_MODEL =
		"opencodeUI.lastSelectedModel";
	private static readonly WORKSPACE_KEY_LAST_SELECTED_AGENT =
		"opencodeUI.lastSelectedAgent";

	private view?: vscode.WebviewView;
	private runEventWebview?: vscode.Webview;
	private hiddenViewExpiryTimer?: NodeJS.Timeout;
	private expiredHiddenView?: vscode.WebviewView;
	private lastTerminalRun?: TerminalRunSnapshot;
	private currentRun?: {
		requestId: string;
		revision: number;
		controller: AbortController;
		startedAt: number;
		promptText: string;
		placeholderTitle: string;
		startedNewSession: boolean;
		recoveryTranscript: TranscriptMessage[];
		recoveryAssistantIndex: number;
		sessionId?: string;
		eventAbort?: AbortController;
		blockerPoll?: NodeJS.Timeout;
		pendingPermission?: PendingPermissionEvent;
		pendingQuestion?: PendingQuestionEvent;
		inlineDiffRun?: InlineDiffRun;
		queue: QueuedPromptEntry[];
		initialPromptSubmitted: boolean;
		messageBaselineIds?: Set<string>;
		streamState?: ServeStreamState;
		planExecution?: PlanExecutionContext;
	};
	private readonly sessionHistory: SessionHistory;
	private readonly sessionSearch: SessionSearch;
	private sessionListCache?: {
		cwd?: string;
		loadedAt: number;
		sessions: SessionListItem[];
	};
	private activeSessionSearchController?: AbortController;
	private readonly modelsCache = new Map<string, CachedModelsPayload>();
	private readonly modelsInFlight = new Map<
		string,
		Promise<CachedModelEntry[]>
	>();
	private providerSettingsCatalogCache?: {
		loadedAt: number;
		catalog: NormalizedProviderCatalog;
	};
	private providerSettingsCatalogInFlight?: Promise<NormalizedProviderCatalog>;
	private readonly providerSettingsController: ProviderSettingsController;
	public readonly providerSettingsSources: ProviderSettingsController["sources"];
	private opencodeCompatibilityCache?: {
		binary: string;
		value: OpencodeCompatibility;
		expiresAt: number;
	};
	private opencodeCompatibilityInFlight?: {
		binary: string;
		promise: Promise<OpencodeCompatibility>;
	};
	private readonly tempFiles = new Map<string, NodeJS.Timeout>();
	private readonly inlineDiff: InlineDiffController;
	private readonly inlineDiffStateSubscription: vscode.Disposable;
	private readonly serveClient: OpencodeServeClient;
	public readonly providerOAuthFlows: ProviderSettingsController["oauthFlows"];
	private disposed = false;
	private readonly editorDrafts = new Map<string, EditorTaskDraft>();
	private editorDraftWebview?: vscode.Webview;
	private readonly resourceConfigurationSnapshots = new Map<
		ResourceConfigurationKind,
		ResourceConfigurationSnapshot
	>();
	private readonly resourceConfigurationListGenerations = new Map<
		ResourceConfigurationKind,
		number
	>();
	private resourceConfigurationMutationPending = false;
	private planMutationPending = false;
	private runStartReservation?: RunStartReservation;
	private readonly planWorkflow: PlanWorkflow;
	private readonly planEditorLifetimes = new Map<string, symbol>();
	private planEditorTabSubscription?: vscode.Disposable;
	private readonly planRunRecords = new Map<string, PlanRunRecord>();
	private planRunPersistence: Promise<void> = Promise.resolve();

	public constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly workspaceState: vscode.Memento,
		private readonly hostKind: HostKind,
		private readonly remoteName?: string,
		inlineDiff?: InlineDiffController,
	) {
		this.serveClient = new OpencodeServeClient({
			ensureRuntime: (cwd) => ensureServeRunning(cwd),
			getDefaultCwd: () => this.getDefaultCwd(),
		});
		this.providerSettingsController = new ProviderSettingsController({
			getDefaultCwd: () => this.getDefaultCwd(),
			isDisposed: () => this.disposed,
			isV2Runtime: (cwd) => this.isV2Runtime(cwd),
			getRuntime: (cwd) => this.serveClient.getRuntime(cwd),
			requestServeJson: <T>(pathname: string, options?: OpencodeServeRequestOptions) =>
				this.requestServeJson<T>(pathname, options),
			requestServeNoContent: (pathname, options) =>
				this.requestServeNoContent(pathname, options),
			getProviderSettingsCatalog: (forceRefresh) =>
				this.getProviderSettingsCatalog(forceRefresh),
			loadStoredProviderCredentials: () => this.loadStoredProviderCredentials(),
			getModelsPayload: (providerId, forceRefresh) =>
				this.getModelsPayload(providerId, forceRefresh),
			getAllModelsPayload: (forceRefresh) =>
				this.getAllModelsPayload(forceRefresh),
			syncProviderCredential: (draft) => this.syncProviderCredential(draft),
			invalidateProviderCaches: () => this.invalidateProviderCaches(),
			reloadServeConfiguration: () => this.reloadServeConfiguration(),
			respond: (webview, message) => this.respond(webview, message),
			respondError: (webview, requestId, error, fallback) =>
				this.respondError(webview, requestId, error, fallback),
		});
		this.providerSettingsSources = this.providerSettingsController.sources;
		this.providerOAuthFlows = this.providerSettingsController.oauthFlows;
		this.sessionHistory = new SessionHistory({
			loadExport: (sessionId) => this.exportSessionWithFallback(sessionId),
		});
		this.sessionSearch = new SessionSearch({
			loadMessages: (sessionId, signal) =>
				this.getSessionMessagesForRead(sessionId, signal),
			loadRevert: async (sessionId, signal) =>
				(await this.getSessionInfoForRead(sessionId, signal)).revert ?? undefined,
			warn: logWarn,
		});
		this.inlineDiff = inlineDiff ?? createInactiveInlineDiffController();
		this.inlineDiffStateSubscription = this.inlineDiff.onDidChange((snapshot) =>
			this.postInlineDiffState(snapshot),
		);
		this.planWorkflow = new PlanWorkflow({
			workspaceFolder: () => this.getPlanWorkspaceFolder(),
			canCreate: () => !this.disposed && this.isSupportedHost() && vscode.workspace.isTrusted === true,
			readSource: (sessionId, messageId) => this.readVerifiedPlanSource(sessionId, messageId),
			readBuffer: (filePath) => this.readPlanEditorBuffer(filePath),
			validateOptions: (options, plan) => this.validatePlanExecutionOptions(options, plan),
		});
		const stored = this.workspaceState.get<Record<string, unknown>>(PLAN_RUNS_WORKSPACE_KEY);
		if (stored && typeof stored === "object") {
			for (const [id, record] of Object.entries(stored).slice(-200)) {
				if (isPlanRunRecord(record)) this.planRunRecords.set(id, { ...record });
			}
		}
	}

	public dispose(): void {
		this.disposed = true;
		this.editorDrafts.clear();
		this.editorDraftWebview = undefined;
		this.resourceConfigurationSnapshots.clear();
		this.resourceConfigurationListGenerations.clear();
		this.planWorkflow.dispose();
		this.planEditorTabSubscription?.dispose();
		this.planEditorLifetimes.clear();
		this.runStartReservation?.controller.abort();
		this.runStartReservation = undefined;
		this.providerSettingsController.dispose();
		this.serveClient.dispose();
		this.activeSessionSearchController?.abort();
		this.activeSessionSearchController = undefined;
		this.sessionSearch.clear();
		this.cancelHiddenViewExpiry();
		this.expiredHiddenView = undefined;
		this.inlineDiffStateSubscription.dispose();
		this.inlineDiff.dispose();
		this.cleanupAllTempFiles();
	}

	private isSupportedHost(): boolean {
		return this.hostKind !== "unsupported";
	}

	private getDefaultCwd(): string | undefined {
		try {
			return vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
		} catch {
			return undefined;
		}
	}

	private resolveWorkspaceFilePath(filePath: string): string {
		const trimmed = filePath.trim();
		if (!trimmed) {
			throw new Error("文件路径为空。");
		}

		const folders = vscode.workspace.workspaceFolders ?? [];
		if (folders.length === 0) {
			throw new Error("当前没有打开的工作区，无法解析相对文件路径。");
		}

		const isAbsolute =
			path.isAbsolute(trimmed) ||
			path.win32.isAbsolute(trimmed) ||
			path.posix.isAbsolute(trimmed);
		const candidates = isAbsolute
			? [trimmed]
			: folders.flatMap((folder) => {
				const relative = this.stripWorkspaceFolderPrefix(trimmed, folder);
				return [path.resolve(folder.uri.fsPath, relative)];
			});
		const resolved = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
		if (!resolved || !this.isWorkspacePath(resolved)) {
			throw new Error("只能打开当前 VS Code 工作区内的文件。");
		}
		return resolved;
	}

	private async resolveWorkspaceFileReference(filePath: string): Promise<string> {
		const directPath = this.resolveWorkspaceFilePath(filePath);
		if (fs.existsSync(directPath)) {
			return directPath;
		}

		const trimmed = filePath.trim();
		if (!isBareWorkspaceFilename(trimmed)) {
			return directPath;
		}

		const matches = await vscode.workspace.findFiles(
			`**/${escapeGlobSegment(trimmed)}`,
			undefined,
			21,
		);
		const workspaceMatches = matches.filter((uri) => vscode.workspace.getWorkspaceFolder(uri));
		if (workspaceMatches.length === 0) {
			throw new Error(`工作区中找不到文件：${trimmed}`);
		}
		if (workspaceMatches.length === 1) {
			return workspaceMatches[0].fsPath;
		}

		const selected = await vscode.window.showQuickPick(
			workspaceMatches.map((uri) => ({
				label: vscode.workspace.asRelativePath(uri, false),
				description: vscode.workspace.getWorkspaceFolder(uri)?.name,
				uri,
			})),
			{
				title: `打开 ${trimmed}`,
				placeHolder: "工作区中有多个同名文件，请选择要打开的路径",
			},
		);
		if (!selected) {
			throw new Error(`未选择要打开的文件：${trimmed}`);
		}
		return selected.uri.fsPath;
	}

	private stripWorkspaceFolderPrefix(value: string, folder: vscode.WorkspaceFolder): string {
		const normalized = value.replace(/\\/g, "/");
		const prefix = `${folder.name}/`;
		return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : value;
	}

	private isWorkspacePath(filePath: string): boolean {
		const candidate = path.resolve(filePath);
		return (vscode.workspace.workspaceFolders ?? []).some((folder) => {
			const root = path.resolve(folder.uri.fsPath);
			const relative = path.relative(root, candidate);
			return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
		});
	}

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.cancelHiddenViewExpiry();
		this.editorDraftWebview = undefined;
		this.view = webviewView;
		this.runEventWebview = undefined;
		this.expiredHiddenView = undefined;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
		};

		// Register message handler before setting HTML.
		// The webview app sends `webview.ready` immediately on load; if the handler
		// is attached after html assignment, the first message can be lost.
		webviewView.webview.onDidReceiveMessage((message: unknown) => {
			this.handleWebviewMessage(webviewView.webview, message);
		});
		const visibilityDisposable = (
			webviewView as vscode.WebviewView & {
				onDidChangeVisibility?: (listener: () => void) => vscode.Disposable;
			}
		).onDidChangeVisibility?.(() => {
			if (this.view !== webviewView) {
				return;
			}
			if (!webviewView.visible) {
				this.scheduleHiddenViewExpiry(webviewView);
				return;
			}

			this.cancelHiddenViewExpiry();
			if (this.expiredHiddenView === webviewView) {
				this.expiredHiddenView = undefined;
				this.runEventWebview = undefined;
				this.editorDraftWebview = undefined;
				webviewView.webview.html = this.getHtml(webviewView.webview);
				return;
			}

			this.runEventWebview = webviewView.webview;
			this.postRunSnapshot(webviewView.webview);
		});

		webviewView.onDidDispose(() => {
			if (this.editorDraftWebview === webviewView.webview) this.editorDraftWebview = undefined;
			visibilityDisposable?.dispose();
			if (this.view === webviewView) {
				this.cancelHiddenViewExpiry();
				this.expiredHiddenView = undefined;
				this.view = undefined;
			}
			if (this.runEventWebview === webviewView.webview) {
				this.runEventWebview = undefined;
			}
		});

		webviewView.webview.html = this.getHtml(webviewView.webview);
	}

	public async composeEditorTask(draft: EditorTaskDraft): Promise<void> {
		if (this.disposed) return;
		if (this.editorDrafts.size >= 10) {
			throw new Error("OpenCode UI has too many pending drafts. / 待接收草稿过多，请先打开侧栏。");
		}
		this.editorDrafts.set(`editor-draft-${this.getNonce()}`, draft);
		await vscode.commands.executeCommand("workbench.view.extension.opencodeUI");
		this.view?.show?.(false);
		if (this.editorDraftWebview && this.editorDraftWebview === this.view?.webview) {
			this.postEditorDrafts(this.editorDraftWebview);
		}
	}

	private postEditorDrafts(webview: vscode.Webview): void {
		for (const [requestId, payload] of this.editorDrafts) {
			this.respond(webview, { type: "composer.draft", requestId, ok: true, payload });
		}
	}

	public refresh(): void {
		if (this.view) {
			this.editorDraftWebview = undefined;
			this.cancelHiddenViewExpiry();
			this.expiredHiddenView = undefined;
			this.runEventWebview = undefined;
			this.view.webview.html = this.getHtml(this.view.webview);
			if (!this.view.visible) {
				this.scheduleHiddenViewExpiry(this.view);
			}
		}
	}

	private scheduleHiddenViewExpiry(webviewView: vscode.WebviewView): void {
		this.cancelHiddenViewExpiry();
		this.hiddenViewExpiryTimer = setTimeout(() => {
			this.hiddenViewExpiryTimer = undefined;
			if (this.view !== webviewView || webviewView.visible) {
				return;
			}

			this.expiredHiddenView = webviewView;
			this.editorDraftWebview = undefined;
			if (this.runEventWebview === webviewView.webview) {
				this.runEventWebview = undefined;
			}
			this.clearHiddenViewCaches();
			webviewView.webview.html = "";
			if (!this.currentRun) {
				disposeServeManager();
			}
		}, HIDDEN_WEBVIEW_RETENTION_MS);
	}

	private cancelHiddenViewExpiry(): void {
		if (!this.hiddenViewExpiryTimer) {
			return;
		}
		clearTimeout(this.hiddenViewExpiryTimer);
		this.hiddenViewExpiryTimer = undefined;
	}

	private clearHiddenViewCaches(): void {
		this.activeSessionSearchController?.abort();
		this.activeSessionSearchController = undefined;
		this.sessionHistory.clear();
		this.sessionSearch.clear();
		this.sessionListCache = undefined;
		this.modelsCache.clear();
		this.providerSettingsCatalogCache = undefined;
		this.opencodeCompatibilityCache = undefined;
	}

	private getNonce(): string {
		return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
	}

	private respond(
		webview: vscode.Webview,
		message: ExtensionResponseMessage,
	): void {
		void webview.postMessage(message);
	}

	private respondError(
		webview: vscode.Webview,
		requestId: string,
		error: unknown,
		fallback: string,
	): void {
		const errorMessage =
			error instanceof Error && error.message.trim().length > 0
				? error.message.trim()
				: fallback;
		logError(`${requestId}: ${errorMessage}`);
		this.respond(webview, {
			type: "webview.error",
			requestId,
			ok: false,
			error: errorMessage,
		});
	}

	private handleWebviewMessage(
		webview: vscode.Webview,
		message: unknown,
	): void {
		try {
			const requestId = getRequestIdFromUnknown(message);

			if (!isWebviewRequestMessage(message)) {
				const type =
					typeof message === "object" && message !== null
						? (message as { type?: unknown }).type
						: undefined;
				if (requestId && isWhitelistedWebviewRequestType(type)) {
					this.respond(webview, {
						type: "webview.error",
						requestId,
						ok: false,
						error: "Invalid message shape",
					});
				}
				return;
			}

			switch (message.type) {
				case "composer.draft.ack":
					if (webview === this.view?.webview) this.editorDrafts.delete(message.requestId);
					return;
				case "webview.ready": {
					void this.handleWebviewReadyRequest(
						webview,
						message.requestId,
						message.payload?.selectedSessionId,
					);
					return;
				}
				case "sessions.list":
					void this.handleSessionsListRequest(webview, message.requestId);
					return;
				case "sessions.search":
					void this.handleSessionsSearchRequest(
						webview,
						message.requestId,
						message.payload.query,
					);
					return;
				case "session.export":
					void this.handleSessionExportRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "session.export.markdown":
					void this.handleSessionMarkdownExportRequest(
						webview,
						message.requestId,
						message.payload,
					);
					return;
				case "subtask.transcript":
					void this.handleSubtaskTranscriptRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "session.timeline":
					void this.handleSessionTimelineRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "session.undo":
					void this.handleSessionUndoRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "session.revert":
					void this.handleSessionRevertRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
						message.payload.messageId,
					);
					return;
				case "session.redo":
					void this.handleSessionRedoRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "session.fork":
					void this.handleSessionForkRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
						message.payload.messageId,
					);
					return;
				case "session.delete":
					void this.handleSessionDeleteRequest(
						webview,
						message.requestId,
						message.payload.sessionId,
					);
					return;
				case "permission.reply":
					void this.handlePermissionReplyRequest(
						webview,
						message.requestId,
						message.payload.permissionId,
						message.payload.reply,
						message.payload.message,
					);
					return;
				case "question.reply":
					void this.handleQuestionReplyRequest(
						webview,
						message.requestId,
						message.payload.questionId,
						message.payload.answer ?? message.payload.answers,
					);
					return;
				case "question.reject":
					void this.handleQuestionRejectRequest(
						webview,
						message.requestId,
						message.payload.questionId,
					);
					return;
				case "file.open":
					void this.handleFileOpenRequest(
						webview,
						message.requestId,
						message.payload.path,
						message.payload.line,
						message.payload.column,
					);
					return;
				case "inlineDiff.open":
					void this.handleInlineDiffOpenRequest(
						webview,
						message.requestId,
						message.payload.fileId,
					);
					return;
				case "inlineDiff.resolve":
					void this.handleInlineDiffResolveRequest(
						webview,
						message.requestId,
						message.payload,
					);
					return;
				case "inlineDiff.dismiss":
					this.handleInlineDiffDismissRequest(
						webview,
						message.requestId,
						message.payload.fileId,
					);
					return;
				case "tempfile.write":
					void this.handleTempfileWriteRequest(
						webview,
						message.requestId,
						message.payload.fileName,
						message.payload.bytesBase64,
						message.payload.mimeType,
					);
					return;
				case "models.list":
					void this.handleModelsListRequest(
						webview,
						message.requestId,
						message.payload?.forceRefresh === true,
					);
					return;
				case "providers.list":
					void this.handleProvidersListRequest(
						webview,
						message.requestId,
						message.payload?.forceRefresh === true,
					);
					return;
				case "models.list.byProvider":
					void this.handleModelsListByProviderRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.forceRefresh === true,
					);
					return;
				case "provider.settings.get":
					void this.handleProviderSettingsGetRequest(
						webview,
						message.requestId,
						message.payload.scope,
						message.payload.forceRefresh === true,
						message.payload.sourceId,
					);
					return;
				case "provider.settings.models":
					void this.handleProviderSettingsModelsRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.forceRefresh === true,
					);
					return;
				case "provider.settings.upstreamModels":
					void this.handleProviderSettingsUpstreamModelsRequest(
						webview,
						message.requestId,
						message.payload.scope,
						message.payload.draft,
						message.payload.endpoint,
						message.payload.sourceId,
					);
					return;
				case "provider.settings.save":
					void this.handleProviderSettingsSaveRequest(
						webview,
						message.requestId,
						message.payload.scope,
						message.payload.revision,
						message.payload.draft,
						message.payload.sourceId,
					);
					return;
				case "provider.settings.delete":
					void this.handleProviderSettingsDeleteRequest(
						webview,
						message.requestId,
						message.payload.scope,
						message.payload.revision,
						message.payload.providerId,
						message.payload.sourceId,
					);
					return;
				case "provider.settings.openConfig":
					void this.handleProviderSettingsOpenConfigRequest(
						webview,
						message.requestId,
						message.payload.scope,
						message.payload.sourceId,
					);
					return;
				case "provider.auth.api":
					void this.handleProviderAuthApiRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.key,
						message.payload.metadata,
					);
					return;
				case "provider.auth.oauth.authorize":
					void this.handleProviderAuthOAuthAuthorizeRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.method,
						message.payload.inputs,
						message.payload.flowId,
					);
					return;
				case "provider.auth.oauth.callback":
					void this.handleProviderAuthOAuthCallbackRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.method,
						message.payload.code,
						message.payload.flowId,
						message.payload.attemptID,
					);
					return;
				case "provider.auth.oauth.cancel":
					void this.handleProviderAuthOAuthCancelRequest(
						webview,
						message.requestId,
						message.payload.providerId,
						message.payload.method,
						message.payload.flowId,
						message.payload.attemptID,
					);
					return;
				case "provider.auth.disconnect":
					void this.handleProviderAuthDisconnectRequest(
						webview,
						message.requestId,
						message.payload.providerId,
					);
					return;
				case "provider.auth.openExternal":
					void this.handleProviderAuthOpenExternalRequest(
						webview,
						message.requestId,
						message.payload.url,
					);
					return;
				case "agents.list":
					void this.handleAgentsListRequest(webview, message.requestId);
					return;
				case "composer.resources.list":
					void this.handleComposerResourcesListRequest(
						webview,
						message.requestId,
					);
					return;
				case "plans.list":
					void this.handlePlansListRequest(webview, message.requestId);
					return;
				case "plans.source":
					void this.handlePlansSourceRequest(webview, message.requestId, message.payload.sessionId, message.payload.messageId);
					return;
				case "plans.create":
					void this.handlePlansCreateRequest(webview, message.requestId, message.payload.sourceId, message.payload.title);
					return;
				case "plans.open":
					void this.handlePlansOpenRequest(webview, message.requestId, message.payload.id);
					return;
				case "plans.prepare":
					void this.handlePlansPrepareRequest(webview, message.requestId, message.payload.id, message.payload.options);
					return;
				case "plans.execute":
					void this.handlePlansExecuteRequest(webview, message.requestId, message.payload.preparationId);
					return;
				case "resources.config.list":
					void this.handleResourceConfigurationListRequest(
						webview,
						message.requestId,
						message.payload.kind,
					);
					return;
				case "resources.config.open":
					void this.handleResourceConfigurationOpenRequest(
						webview,
						message.requestId,
						message.payload.kind,
						message.payload.sourceId,
						message.payload.line,
						message.payload.column,
					);
					return;
				case "resources.config.create":
					void this.handleResourceConfigurationCreateRequest(
						webview,
						message.requestId,
						message.payload.kind,
						message.payload.scope,
						message.payload.name,
						message.payload.mode,
					);
					return;
				case "resources.config.validate":
					void this.handleResourceConfigurationValidateRequest(
						webview,
						message.requestId,
						message.payload.kind,
						message.payload.sourceId,
					);
					return;
				case "mcp.setEnabled":
					void this.handleMcpSetEnabledRequest(
						webview,
						message.requestId,
						message.payload.name,
						message.payload.enabled,
					);
					return;
				case "workspace.resources.search":
					void this.handleWorkspaceResourcesSearchRequest(
						webview,
						message.requestId,
						message.payload.query,
					);
					return;
				case "workspace.resources.resolve":
					void this.handleWorkspaceResourcesResolveRequest(
						webview,
						message.requestId,
						message.payload.values,
					);
					return;
				case "selfcheck.run":
					void this.handleSelfcheckRunRequest(webview, message.requestId);
					return;
				case "run.start":
					void this.handleRunStartRequest(
						webview,
						message.requestId,
						message.payload,
					);
					return;
				case "run.queue.add":
					this.handleRunQueueAddRequest(
						webview,
						message.requestId,
						message.payload,
					);
					return;
				case "run.queue.update":
					this.handleRunQueueUpdateRequest(
						webview,
						message.requestId,
						message.payload.id,
						message.payload.message,
					);
					return;
				case "run.queue.remove":
					this.handleRunQueueRemoveRequest(
						webview,
						message.requestId,
						message.payload.id,
					);
					return;
				case "run.stop":
					void this.handleRunStopRequest(webview, message.requestId);
					return;
			}
		} catch (error) {
			const requestId = getRequestIdFromUnknown(message);
			if (!requestId) {
				return;
			}
			this.respondError(webview, requestId, error, "处理消息失败。");
		}
	}

	private async handleWebviewReadyRequest(
		webview: vscode.Webview,
		requestId: string,
		selectedSessionId?: string,
	): Promise<void> {
		if (this.view?.webview === webview) {
			this.editorDraftWebview = webview;
			this.postEditorDrafts(webview);
		}
		const lastSelectedModel = this.workspaceState.get<string>(
			SidebarProvider.WORKSPACE_KEY_LAST_SELECTED_MODEL,
		);
		const lastSelectedAgent = this.workspaceState.get<string>(
			SidebarProvider.WORKSPACE_KEY_LAST_SELECTED_AGENT,
		);
		let opencode: OpencodeCompatibility | undefined;
		if (this.isSupportedHost()) {
			const env = withOpencodeBinInPath();
			const binary = resolveOpencodeBinary(env);
			const health = await this.checkServeHealth();
			opencode = health.ok && health.version
				? await this.getOpencodeCompatibility(env, this.getDefaultCwd(), health.version)
				: this.getCachedOpencodeCompatibility(binary);
		}
		if (opencode?.warning) {
			logWarn(opencode.warning);
		} else if (opencode?.version) {
			logInfo(`opencode ${opencode.version} detected at ${opencode.binary}`);
		}

		const activeRun = this.getActiveRunSnapshot();
		const terminalRun =
			!activeRun &&
			this.lastTerminalRun &&
			(!selectedSessionId || this.lastTerminalRun.sessionId === selectedSessionId)
				? this.cloneTerminalRunSnapshot(this.lastTerminalRun)
				: undefined;
		this.respond(webview, {
			type: "webview.ready.ack",
			requestId,
			ok: true,
			payload: {
				hostKind: this.hostKind,
				isSupportedHost: this.isSupportedHost(),
				remoteName: this.remoteName,
				workspaceFolderPath: this.getDefaultCwd(),
				lastSelectedModel,
				lastSelectedAgent,
				opencode,
				queue: this.getRunQueueState(),
				...(activeRun ? { activeRun } : {}),
				...(terminalRun ? { terminalRun } : {}),
			},
		});
		if (this.view?.webview === webview) {
			this.runEventWebview = webview;
		}
		this.postInlineDiffState(this.inlineDiff.getSnapshot(), webview);
	}

	private postRunSnapshot(webview: vscode.Webview): void {
		const activeRun = this.getActiveRunSnapshot();
		const terminalRun = !activeRun && this.lastTerminalRun
			? this.cloneTerminalRunSnapshot(this.lastTerminalRun)
			: undefined;
		this.respond(webview, {
			type: "run.snapshot",
			requestId: `run-snapshot-${Date.now().toString(36)}`,
			ok: true,
			payload: {
				queue: this.getRunQueueState(),
				...(activeRun ? { activeRun } : {}),
				...(terminalRun ? { terminalRun } : {}),
			},
		});
	}

	private getActiveRunSnapshot(): ActiveRunSnapshot | undefined {
		const run = this.currentRun;
		if (!run) {
			return undefined;
		}

		return {
			requestId: run.requestId,
			revision: run.revision,
			...(run.sessionId ? { sessionId: run.sessionId } : {}),
			startedAt: run.startedAt,
			promptText: run.promptText,
			placeholderTitle: run.placeholderTitle,
			startedNewSession: run.startedNewSession,
			transcript: run.recoveryTranscript.map((message) => ({
				...message,
				parts: message.parts.map((part) => ({ ...part })),
				...(message.contextUsage
					? { contextUsage: { ...message.contextUsage } }
					: {}),
				...(message.messageUsage
					? { messageUsage: message.messageUsage.map((usage) => ({ ...usage })) }
					: {}),
			})),
			assistantIndex: run.recoveryAssistantIndex,
			...(run.planExecution ? { planExecution: {
				...run.planExecution, options: { ...run.planExecution.options },
			} } : {}),
			...(run.pendingPermission
				? {
						pendingPermission: {
							...run.pendingPermission,
							patterns: [...run.pendingPermission.patterns],
						},
					}
				: {}),
			...(run.pendingQuestion
				? {
						pendingQuestion: {
							...run.pendingQuestion,
							questions: run.pendingQuestion.questions.map((question) => ({
								...question,
								options: question.options.map((option) => ({ ...option })),
							})),
						},
					}
				: {}),
		};
	}

	private cloneTerminalRunSnapshot(
		snapshot: TerminalRunSnapshot,
	): TerminalRunSnapshot {
		return {
			...snapshot,
			...(snapshot.planExecution ? { planExecution: {
				...snapshot.planExecution, options: { ...snapshot.planExecution.options },
			} } : {}),
			transcript: snapshot.transcript.map((message) => ({
				...message,
				parts: message.parts.map((part) => ({ ...part })),
				...(message.contextUsage
					? { contextUsage: { ...message.contextUsage } }
					: {}),
				...(message.messageUsage
					? { messageUsage: message.messageUsage.map((usage) => ({ ...usage })) }
					: {}),
			})),
		};
	}

	private async handleSessionsListRequest(
		webview: vscode.Webview,
		requestId: string,
	): Promise<void> {
		try {
			const parsed = await this.getSessionListForCurrentScopes(true);
			const sessions = sortSessionsByUpdatedDesc(parsed).map((session) => ({
				id: session.id,
				title: session.title,
				updated: session.updated,
			}));

			this.respond(webview, {
				type: "sessions.list.response",
				requestId,
				ok: true,
				payload: { sessions },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "获取 sessions 失败。");
		}
	}

	private async handleSessionsSearchRequest(
		webview: vscode.Webview,
		requestId: string,
		query: string,
	): Promise<void> {
		this.activeSessionSearchController?.abort();
		const controller = new AbortController();
		this.activeSessionSearchController = controller;
		const { signal } = controller;
		try {
			const normalizedQuery = query.trim();
			if (!normalizedQuery) {
				this.respond(webview, {
					type: "sessions.search.response",
					requestId,
					ok: true,
					payload: { query, hits: [] },
				});
				return;
			}

			const sessions = await this.getSessionListForCurrentScopes();
			const sortedSessions = sortSessionsByUpdatedDesc(sessions);
			const listedSessionIds = new Set(sortedSessions.map((session) => session.id));
			this.sessionSearch.retainSessions(listedSessionIds);
			const hits = await this.sessionSearch.search(
				sortedSessions,
				normalizedQuery,
				signal,
			);
			if (signal.aborted) {
				return;
			}

			this.respond(webview, {
				type: "sessions.search.response",
				requestId,
				ok: true,
				payload: { query, hits },
			});
		} catch (error) {
			if (signal.aborted) {
				return;
			}
			this.respondError(webview, requestId, error, "搜索历史会话失败。");
		} finally {
			if (this.activeSessionSearchController === controller) {
				this.activeSessionSearchController = undefined;
			}
		}
	}

	private async getSessionListForCurrentScopes(forceRefresh = false): Promise<SessionListItem[]> {
		const cwd = this.getDefaultCwd();
		const cached = this.sessionListCache;
		if (!forceRefresh && cached && cached.cwd === cwd && Date.now() - cached.loadedAt < SESSION_LIST_CACHE_TTL_MS) {
			return cached.sessions;
		}
		if (await this.isV2Runtime(cwd)) {
			const rawSessions = await this.requestServeJson<unknown>("/session");
			const allSessions = Array.isArray(rawSessions)
				? rawSessions.flatMap(readSessionListItem)
				: [];
			const sessions = cwd
				? filterSessionsByDirectory(allSessions, cwd)
				: allSessions;
			this.sessionListCache = { cwd, loadedAt: Date.now(), sessions };
			return sessions;
		}
		const scopedListTasks: Array<Promise<SessionListItem[]>> = [];
		let firstError: unknown;

		if (cwd) {
			scopedListTasks.push(
				(async () => {
					const result = await sessionListJson({ cwd });
					return parseSessionListJson(result.stdout);
				})(),
			);
		}

		scopedListTasks.push(
			(async () => {
				const result = await sessionListJson();
				return parseSessionListJson(result.stdout);
			})(),
		);

		const results = await Promise.allSettled(scopedListTasks);
		const scopedLists: SessionListItem[][] = [];
		for (const result of results) {
			if (result.status === "fulfilled") {
				scopedLists.push(result.value);
			} else if (!firstError) {
				firstError = result.reason;
			}
		}

		if (scopedLists.length === 0) {
			throw firstError instanceof Error
				? firstError
				: new Error("获取 sessions 失败。");
		}

		const merged = mergeSessionsById(scopedLists);
		const sessions = cwd ? filterSessionsByDirectory(merged, cwd) : merged;
		this.sessionListCache = { cwd, loadedAt: Date.now(), sessions };
		return sessions;
	}

	private async handleSessionExportRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const [cachedExport, sessionInfo] = await Promise.all([
				this.sessionHistory.getExportData(sessionId),
				this.getSessionInfoForRead(sessionId),
			]);
			const messages = this.sessionHistory.getTranscript(
				cachedExport,
				sessionInfo,
			);

			this.respond(webview, {
				type: "session.export.response",
				requestId,
				ok: true,
				payload: { messages },
			});
		} catch (error) {
			this.respondError(
				webview,
				requestId,
				error,
				"获取 session export 失败。",
			);
		}
	}

	private async handleSessionMarkdownExportRequest(
		webview: vscode.Webview,
		requestId: string,
		payload: {
			sessionId: string;
			filename: string;
			includeThinking: boolean;
			includeToolDetails: boolean;
			includeAssistantMetadata: boolean;
			openWithoutSaving: boolean;
		},
	): Promise<void> {
		try {
			const [cachedExport, sessionInfo, providerCatalog] = await Promise.all([
				this.sessionHistory.getExportData(payload.sessionId),
				this.getSessionInfoForRead(payload.sessionId),
				this.getProviderSettingsCatalog(false).catch(() => undefined),
			]);
			const modelNames = providerCatalog
				? new Map(
						[...providerCatalog.modelsByProvider].flatMap(
							([providerId, models]) =>
								models.map(
									(model) =>
										[`${providerId}/${model.id}`, model.name] as const,
								),
						),
					)
				: undefined;
			const markdown = formatSessionMarkdown({
				sessionId: payload.sessionId,
				sessionInfo,
				exportPayload: cachedExport.data,
				modelNames,
				options: {
					includeThinking: payload.includeThinking,
					includeToolDetails: payload.includeToolDetails,
					includeAssistantMetadata: payload.includeAssistantMetadata,
				},
			});

			let document: vscode.TextDocument;
			let filePath: string | undefined;
			if (payload.openWithoutSaving) {
				document = await vscode.workspace.openTextDocument({
					language: "markdown",
					content: markdown,
				});
			} else {
				const workspaceRoot = this.getDefaultCwd();
				if (!workspaceRoot) {
					throw new Error("当前没有打开工作区，无法保存导出文件。可选择仅打开而不保存。");
				}
				filePath = resolveSessionExportPath(workspaceRoot, payload.filename);
				await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
				await fs.promises.writeFile(filePath, markdown, "utf8");
				document = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
			}

			await vscode.window.showTextDocument(document, {
				preview: false,
				preserveFocus: false,
			});
			this.respond(webview, {
				type: "session.export.markdown.response",
				requestId,
				ok: true,
				payload: {
					opened: true,
					...(filePath ? { filePath } : {}),
				},
			});
		} catch (error) {
			this.respondError(
				webview,
				requestId,
				error,
				"导出 session Markdown 失败。",
			);
		}
	}

	private async handleSubtaskTranscriptRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const rawMessages = await this.requestServeJson<unknown>(
				`/session/${encodeURIComponent(sessionId)}/message`,
			);
			const messages = liveMessagesToTranscript(rawMessages);
			this.respond(webview, {
				type: "subtask.transcript.response",
				requestId,
				ok: true,
				payload: { sessionId, messages },
			});
		} catch (error) {
			this.respondError(
				webview,
				requestId,
				error,
				"Unable to load subtask transcript.",
			);
		}
	}

	private async handleSessionDeleteRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			if (await this.isV2Runtime()) {
				await this.requestServeNoContent(
					`/session/${encodeURIComponent(sessionId)}`,
					{ method: "DELETE" },
				);
			} else {
				await sessionDelete(sessionId, { timeoutMs: 60_000 });
			}
			this.invalidateSessionExportCache(sessionId);
			this.respond(webview, {
				type: "session.delete.response",
				requestId,
				ok: true,
				payload: { deleted: true },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "删除 session 失败。");
		}
	}

	private async handleSessionTimelineRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const [cachedExport, sessionInfo] = await Promise.all([
				this.sessionHistory.getExportData(sessionId),
				this.getSessionInfoForRead(sessionId),
			]);
			const items = this.sessionHistory.getTimelineItems(cachedExport);
			const revertMessageId =
				typeof sessionInfo.revert?.messageID === "string"
					? sessionInfo.revert.messageID
					: undefined;

			this.respond(webview, {
				type: "session.timeline.response",
				requestId,
				ok: true,
				payload: {
					sessionId,
					revertMessageId,
					items,
				},
			});
		} catch (error) {
			this.respondError(
				webview,
				requestId,
				error,
				"获取 session timeline 失败。",
			);
		}
	}

	private async handleSessionUndoRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const payload = await this.computeUndoPayload(sessionId);
			if (!payload) {
				this.respond(webview, {
					type: "session.undo.response",
					requestId,
					ok: true,
					payload: {
						changed: false,
						sessionId,
					},
				});
				return;
			}

			const updated = await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}/revert`,
				{
					method: "POST",
					body: JSON.stringify({ messageID: payload.messageId }),
				},
			);
			this.inlineDiff.invalidateAll(
				"Session history changed; the previous inline diff is no longer current.",
			);

			this.respond(webview, {
				type: "session.undo.response",
				requestId,
				ok: true,
				payload: {
					changed: true,
					sessionId,
					revertMessageId:
						typeof updated.revert?.messageID === "string"
							? updated.revert.messageID
							: undefined,
					composerText: payload.composerText,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "执行 undo 失败。");
		}
	}

	private async handleSessionRevertRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		messageId: string,
	): Promise<void> {
		try {
			const [payload, sessionInfo] = await Promise.all([
				this.computeRevertPayload(sessionId, messageId),
				this.getSessionInfoForRead(sessionId),
			]);
			if (sessionInfo.revert?.messageID === payload.messageId) {
				this.respond(webview, {
					type: "session.revert.response",
					requestId,
					ok: true,
					payload: {
						changed: false,
						sessionId,
						revertMessageId: payload.messageId,
						composerText: payload.composerText,
					},
				});
				return;
			}

			const updated = await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}/revert`,
				{
					method: "POST",
					body: JSON.stringify({ messageID: payload.messageId }),
				},
			);
			this.inlineDiff.invalidateAll(
				"Session history changed; the previous inline diff is no longer current.",
			);

			this.respond(webview, {
				type: "session.revert.response",
				requestId,
				ok: true,
				payload: {
					changed: true,
					sessionId,
					revertMessageId:
						typeof updated.revert?.messageID === "string"
							? updated.revert.messageID
							: payload.messageId,
					composerText: payload.composerText,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "回退到所选消息失败。");
		}
	}

	private async handleSessionRedoRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const sessionInfo = await this.getSessionInfoForMutation(sessionId);
			if (!sessionInfo.revert?.messageID) {
				this.respond(webview, {
					type: "session.redo.response",
					requestId,
					ok: true,
					payload: {
						changed: false,
						sessionId,
					},
				});
				return;
			}

			const [updated, composerText] = await Promise.all([
				this.requestServeJson<SessionInfoResponse>(
					`/session/${encodeURIComponent(sessionId)}/unrevert`,
					{
						method: "POST",
						body: JSON.stringify({}),
					},
				),
				this.computeRedoComposerText(sessionId),
			]);
			this.inlineDiff.invalidateAll(
				"Session history changed; the previous inline diff is no longer current.",
			);

			this.respond(webview, {
				type: "session.redo.response",
				requestId,
				ok: true,
				payload: {
					changed: true,
					sessionId,
					revertMessageId:
						typeof updated.revert?.messageID === "string"
							? updated.revert.messageID
							: undefined,
					composerText,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "执行 redo 失败。");
		}
	}

	private async handleSessionForkRequest(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		messageId: string,
	): Promise<void> {
		try {
			const boundaryMessageId = await this.computeForkBoundaryMessageId(
				sessionId,
				messageId,
			);
			const forked = await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}/fork`,
				{
					method: "POST",
					...(boundaryMessageId
						? { body: JSON.stringify({ messageID: boundaryMessageId }) }
						: {}),
				},
			);
			if (typeof forked.id !== "string" || forked.id.trim().length === 0) {
				throw new Error("OpenCode did not return the forked session ID.");
			}

			this.invalidateSessionExportCache(forked.id);
			this.respond(webview, {
				type: "session.fork.response",
				requestId,
				ok: true,
				payload: {
					sourceSessionId: sessionId,
					sessionId: forked.id,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "从所选消息创建分支会话失败。");
		}
	}

	private async handleTempfileWriteRequest(
		webview: vscode.Webview,
		requestId: string,
		fileName: string,
		bytesBase64: string,
		mimeType?: string,
	): Promise<void> {
		try {
			const bytes = decodeTempfileImage(bytesBase64);
			const detectedMime = detectImageMimeType(bytes);
			if (!detectedMime) {
				throw new Error("仅支持 PNG、JPEG、GIF 或 WebP 图片。");
			}
			if (!isCompatibleImageMime(mimeType, detectedMime)) {
				throw new Error(
					`图片类型不匹配（声明=${mimeType ?? "unknown"}，实际=${detectedMime}）。`,
				);
			}

			const safeName = sanitizeTempfileName(fileName, detectedMime);
			const dir = fs.mkdtempSync(path.join(tmpdir(), "opencode-ui-image-"));
			const outPath = path.join(dir, safeName);
			fs.writeFileSync(outPath, bytes, { mode: 0o600 });
			this.trackTempFile(outPath);
			this.respond(webview, {
				type: "tempfile.write.response",
				requestId,
				ok: true,
				payload: { filePath: outPath },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "写入临时图片失败。");
		}
	}

	private async handleFileOpenRequest(
		webview: vscode.Webview,
		requestId: string,
		filePath: string,
		line?: number,
		column?: number,
	): Promise<void> {
		try {
			const resolvedPath = await this.resolveWorkspaceFileReference(filePath);
			const document = await vscode.workspace.openTextDocument(
				vscode.Uri.file(resolvedPath),
			);
			const editor = await vscode.window.showTextDocument(document, { preview: true });
			if (line) {
				const lineIndex = Math.min(Math.max(0, line - 1), Math.max(0, document.lineCount - 1));
				const lineLength = document.lineAt(lineIndex).text.length;
				const columnIndex = Math.min(Math.max(0, (column ?? 1) - 1), lineLength);
				const position = new vscode.Position(lineIndex, columnIndex);
				editor.selection = new vscode.Selection(position, position);
				editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
			}
			this.respond(webview, {
				type: "file.open.response",
				requestId,
				ok: true,
				payload: {
					path: resolvedPath,
					line,
					column,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "打开文件失败。");
		}
	}

	private async handleInlineDiffOpenRequest(
		webview: vscode.Webview,
		requestId: string,
		fileId: string,
	): Promise<void> {
		try {
			const result = await this.inlineDiff.open(fileId);
			if (!result.ok) {
				throw new Error(result.message);
			}
			this.respond(webview, {
				type: "inlineDiff.open.response",
				requestId,
				ok: true,
				payload: { fileId },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "打开 Inline Diff 失败。");
		}
	}

	private async handleInlineDiffResolveRequest(
		webview: vscode.Webview,
		requestId: string,
		input: { fileId: string; revision: number; decision: "accept" | "reject" },
	): Promise<void> {
		try {
			const result = await this.inlineDiff.resolve(input);
			if (!result.ok) {
				throw new Error(result.message);
			}
			this.respond(webview, {
				type: "inlineDiff.resolve.response",
				requestId,
				ok: true,
				payload: { fileId: input.fileId, decision: input.decision },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "处理 Inline Diff 审阅失败。");
		}
	}

	private handleInlineDiffDismissRequest(
		webview: vscode.Webview,
		requestId: string,
		fileId: string,
	): void {
		this.inlineDiff.dismiss(fileId);
		this.respond(webview, {
			type: "inlineDiff.dismiss.response",
			requestId,
			ok: true,
			payload: { fileId },
		});
	}

	private postInlineDiffState(
		snapshot: InlineDiffSnapshot,
		webview = this.view?.webview,
	): void {
		if (!webview) {
			return;
		}
		this.respond(webview, {
			type: "inlineDiff.state",
			requestId: `inline-diff-state-${String(snapshot.revision)}`,
			ok: true,
			payload: {
				revision: snapshot.revision,
				activeRun: snapshot.activeRun,
				files: snapshot.files.map((file) => ({
					fileId: file.fileId,
					revision: file.revision,
					path: file.path,
					displayPath: file.displayPath,
					additions: file.additions,
					deletions: file.deletions,
					hunks: file.hunkCount,
					status: file.status,
					reason: file.reason,
				})),
			},
		});
	}

	private async handlePermissionReplyRequest(
		webview: vscode.Webview,
		requestId: string,
		permissionId: string,
		reply: "once" | "always" | "reject",
		message?: string,
	): Promise<void> {
		try {
			const run = this.currentRun;
			if (!run || run.pendingPermission?.permissionId !== permissionId) {
				throw new Error("权限请求已结束或不属于当前运行。");
			}
			const pendingSessionId = run.pendingPermission.sessionId;
			const sessionQuery =
				pendingSessionId && await this.isV2Runtime()
					? `?sessionID=${encodeURIComponent(pendingSessionId)}`
					: "";
			await this.requestServeJson<boolean>(
				`/permission/${encodeURIComponent(permissionId)}/reply${sessionQuery}`,
				{
					method: "POST",
					body: JSON.stringify({ reply, message }),
					signal: run.controller.signal,
				},
			);
			if (this.currentRun === run) {
				if (run.streamState) settleServeBlocker(this.createRunLifecycleAdapter(webview, run.requestId), "permission", permissionId, run.streamState);
				else if (run.pendingPermission?.permissionId === permissionId) {
					run.pendingPermission = undefined;
					run.revision += 1;
				}
			}
			this.respond(webview, {
				type: "permission.reply.response",
				requestId,
				ok: true,
				payload: {
					permissionId,
					reply,
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "处理权限请求失败。");
		}
	}

	private async handleQuestionReplyRequest(
		webview: vscode.Webview,
		requestId: string,
		questionId: string,
		answers: string[][] | V2FormAnswer,
	): Promise<void> {
		try {
			const run = this.currentRun;
			if (!run || run.pendingQuestion?.questionId !== questionId) {
				throw new Error("问题已结束或不属于当前运行。");
			}
			const pendingSessionId = run.pendingQuestion.sessionId;
			const sessionQuery =
				pendingSessionId && await this.isV2Runtime()
					? `?sessionID=${encodeURIComponent(pendingSessionId)}`
					: "";
			await this.requestServeJson<boolean>(
				`/question/${encodeURIComponent(questionId)}/reply${sessionQuery}`,
				{
					method: "POST",
					body: JSON.stringify(Array.isArray(answers) ? { answers } : { answer: answers }),
					signal: run.controller.signal,
				},
			);
			if (this.currentRun === run) {
				if (run.streamState) settleServeBlocker(this.createRunLifecycleAdapter(webview, run.requestId), "question", questionId, run.streamState);
				else if (run.pendingQuestion?.questionId === questionId) {
					run.pendingQuestion = undefined;
					run.revision += 1;
				}
			}
			this.respond(webview, {
				type: "question.reply.response",
				requestId,
				ok: true,
				payload: { questionId },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "回复问题失败。");
		}
	}

	private async handleQuestionRejectRequest(
		webview: vscode.Webview,
		requestId: string,
		questionId: string,
	): Promise<void> {
		try {
			const run = this.currentRun;
			if (!run || run.pendingQuestion?.questionId !== questionId) {
				throw new Error("问题已结束或不属于当前运行。");
			}
			const pendingSessionId = run.pendingQuestion.sessionId;
			const sessionQuery =
				pendingSessionId && await this.isV2Runtime()
					? `?sessionID=${encodeURIComponent(pendingSessionId)}`
					: "";
			await this.requestServeJson<boolean>(
				`/question/${encodeURIComponent(questionId)}/reject${sessionQuery}`,
				{
					method: "POST",
					signal: run.controller.signal,
				},
			);
			if (this.currentRun === run) {
				if (run.streamState) settleServeBlocker(this.createRunLifecycleAdapter(webview, run.requestId), "question", questionId, run.streamState);
				else if (run.pendingQuestion?.questionId === questionId) {
					run.pendingQuestion = undefined;
					run.revision += 1;
				}
			}
			this.respond(webview, {
				type: "question.reject.response",
				requestId,
				ok: true,
				payload: { questionId },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "拒绝问题失败。");
		}
	}

	private async handleModelsListRequest(
		webview: vscode.Webview,
		requestId: string,
		forceRefresh = false,
	): Promise<void> {
		try {
			const models = await this.getModelsPayload(undefined, forceRefresh);
			this.respond(webview, {
				type: "models.list.response",
				requestId,
				ok: true,
				payload: { models },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "获取 models 失败。");
		}
	}

	private async handleProvidersListRequest(
		webview: vscode.Webview,
		requestId: string,
		forceRefresh = false,
	): Promise<void> {
		try {
			const cwd = this.getDefaultCwd();
			const v2 = await this.isV2Runtime(cwd);
			const [authResult, modelsResult] = await Promise.allSettled([
				v2
					? this.loadStoredProviderCredentials()
					: authList({ cwd }).then((result) =>
							parseAuthList(result.stdout),
						),
				this.getAllModelsPayload(forceRefresh),
			]);
			const authProviders =
				authResult.status === "fulfilled" ? authResult.value : [];
			const configuredLabels = this.readConfiguredProviderLabels();
			const providerIds =
				modelsResult.status === "fulfilled"
					? uniqueProviderIds(
							modelsResult.value.map((entry) => entry.providerID),
						)
					: uniqueProviderIds([
							...authProviders.map((entry) => entry.id),
							...configuredLabels.keys(),
						]);
			if (providerIds.length === 0 && modelsResult.status !== "fulfilled") {
				throw modelsResult.reason;
			}
			const providers = buildProviderSummaries(
				authProviders,
				providerIds,
				configuredLabels,
			);
			this.respond(webview, {
				type: "providers.list.response",
				requestId,
				ok: true,
				payload: { providers },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "获取 providers 失败。");
		}
	}

	private async handleModelsListByProviderRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		forceRefresh = false,
	): Promise<void> {
		try {
			const models = await this.getModelsPayload(providerId, forceRefresh);
			this.respond(webview, {
				type: "models.list.response",
				requestId,
				ok: true,
				payload: { models },
			});
		} catch (error) {
			this.respondError(
				webview,
				requestId,
				error,
				`获取 models 失败（provider=${providerId}）。`,
			);
		}
	}

	private async handleProviderSettingsGetRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		forceRefresh: boolean,
		sourceId?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsGetRequest(webview, requestId, scope, forceRefresh, sourceId);
	}

private async handleProviderSettingsModelsRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		forceRefresh: boolean,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsModelsRequest(webview, requestId, providerId, forceRefresh);
	}

private async handleProviderSettingsUpstreamModelsRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		draft: ProviderSettingsDraft,
		endpoint: string,
		sourceId?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsUpstreamModelsRequest(webview, requestId, scope, draft, endpoint, sourceId);
	}

private async handleProviderSettingsSaveRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		revision: string,
		draft: ProviderSettingsDraft,
		sourceId?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsSaveRequest(webview, requestId, scope, revision, draft, sourceId);
	}

private async handleProviderSettingsDeleteRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		revision: string,
		providerId: string,
		sourceId?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsDeleteRequest(webview, requestId, scope, revision, providerId, sourceId);
	}

private async handleProviderSettingsOpenConfigRequest(
		webview: vscode.Webview,
		requestId: string,
		scope: ProviderSettingsScope,
		sourceId?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderSettingsOpenConfigRequest(webview, requestId, scope, sourceId);
	}

private async handleProviderAuthApiRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		key: string,
		metadata: V2FormAnswer,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthApiRequest(webview, requestId, providerId, key, metadata);
	}

private async handleProviderAuthOAuthAuthorizeRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		method: number,
		inputs: V2FormAnswer,
		flowId = requestId,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthOAuthAuthorizeRequest(webview, requestId, providerId, method, inputs, flowId);
	}

private async handleProviderAuthOAuthCallbackRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
		method: number,
		code?: string,
		flowId?: string,
		attemptID?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthOAuthCallbackRequest(webview, requestId, providerId, method, code, flowId, attemptID);
	}

public isCurrentProviderOAuthFlow(flow: ProviderOAuthFlow): boolean {
		return this.providerSettingsController.isCurrentProviderOAuthFlow(flow);
	}

public findProviderOAuthFlow(
		webview: vscode.Webview, providerId: string, method: number,
		flowId?: string, attemptID?: string,
	): ProviderOAuthFlow | undefined {
		return this.providerSettingsController.findProviderOAuthFlow(webview, providerId, method, flowId, attemptID);
	}

public async cancelProviderOAuthFlow(flow: ProviderOAuthFlow): Promise<void> {
		return this.providerSettingsController.cancelProviderOAuthFlow(flow);
	}

private async handleProviderAuthOAuthCancelRequest(
		webview: vscode.Webview, requestId: string, providerId: string, method: number,
		flowId: string, attemptID?: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthOAuthCancelRequest(webview, requestId, providerId, method, flowId, attemptID);
	}

private async handleProviderAuthDisconnectRequest(
		webview: vscode.Webview,
		requestId: string,
		providerId: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthDisconnectRequest(webview, requestId, providerId);
	}

private async handleProviderAuthOpenExternalRequest(
		webview: vscode.Webview,
		requestId: string,
		url: string,
	): Promise<void> {
		return this.providerSettingsController.handleProviderAuthOpenExternalRequest(webview, requestId, url);
	}

public async openProviderAuthUrl(value: string): Promise<void> {
		return this.providerSettingsController.openProviderAuthUrl(value);
	}

public getProviderSettingsPathContext(
		configVersion?: "v1" | "v2",
		scope?: ProviderSettingsScope,
		sourceId?: string,
	): ProviderSettingsPathOptions {
		return this.providerSettingsController.getProviderSettingsPathContext(configVersion, scope, sourceId);
	}

public assertProviderSettingsWorkspace(cwd: string | undefined): void {
		this.providerSettingsController.assertProviderSettingsWorkspace(cwd);
	}

public async buildProviderSettingsSnapshot(
		scope: ProviderSettingsScope,
		forceRefresh: boolean,
		sourceId?: string,
	): Promise<ProviderSettingsSnapshot> {
		return this.providerSettingsController.buildProviderSettingsSnapshot(scope, forceRefresh, sourceId);
	}





































private async loadStoredProviderCredentials(): Promise<ReturnType<typeof parseAuthList>> {
		try {
			if (await this.isV2Runtime()) {
				const payload = await this.requestServeJson<unknown>("/auth");
				return Array.isArray(payload)
					? payload.flatMap((entry) => {
							if (!isRecord(entry) || typeof entry.id !== "string") {
								return [];
							}
							const method =
								entry.type === "oauth"
									? "oauth"
									: entry.type === "api"
										? "api"
										: undefined;
							return [
								{
									id: entry.id,
									label:
										typeof entry.label === "string"
											? entry.label
											: entry.id,
									...(method ? { type: method } : {}),
								},
							];
						})
					: [];
			}
			const result = await authList({ cwd: this.getDefaultCwd(), timeoutMs: 10_000 });
			return parseAuthList(result.stdout);
		} catch {
			return [];
		}
	}

	private async getProviderSettingsCatalog(
		forceRefresh: boolean,
	): Promise<NormalizedProviderCatalog> {
		if (forceRefresh) {
			this.providerSettingsCatalogCache = undefined;
		}
		const cached = this.providerSettingsCatalogCache;
		if (
			!forceRefresh
			&& cached
			&& Date.now() - cached.loadedAt < PROVIDER_SETTINGS_CATALOG_TTL_MS
		) {
			return cached.catalog;
		}
		if (this.providerSettingsCatalogInFlight) {
			return this.providerSettingsCatalogInFlight;
		}

		const task = this.loadProviderSettingsCatalog(forceRefresh);
		this.providerSettingsCatalogInFlight = task;
		try {
			const catalog = await task;
			this.providerSettingsCatalogCache = { loadedAt: Date.now(), catalog };
			return catalog;
		} finally {
			if (this.providerSettingsCatalogInFlight === task) {
				this.providerSettingsCatalogInFlight = undefined;
			}
		}
	}

	private async loadProviderSettingsCatalog(
		forceRefresh = false,
	): Promise<NormalizedProviderCatalog> {
		try {
			const [providerPayload, authResult] = await Promise.all([
				this.requestServeJson<unknown>("/provider", { forceRefresh }),
				this.requestServeJson<unknown>("/provider/auth", {
					includeCwd: false,
					forceRefresh,
				}).catch((error) => {
					const message = error instanceof Error ? error.message : String(error);
					logWarn(`provider auth methods unavailable: ${message}`);
					return {};
				}),
			]);
			return normalizeProviderCatalog(providerPayload, authResult);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			logWarn(`provider endpoint unavailable, falling back to CLI catalog: ${message}`);
			return this.loadFallbackProviderSettingsCatalog();
		}
	}

	private async loadFallbackProviderSettingsCatalog(): Promise<NormalizedProviderCatalog> {
		const [models, authProviders] = await Promise.all([
			this.getAllModelsPayload(false),
			(await this.isV2Runtime())
				? this.loadStoredProviderCredentials()
				: authList({ cwd: this.getDefaultCwd() })
						.then((result) => parseAuthList(result.stdout))
						.catch(() => []),
		]);
		const providers = new Map<string, Record<string, unknown>>();
		for (const entry of models) {
			const parsed = splitModel(entry.name);
			const providerId = entry.providerID || parsed?.providerID;
			const modelId = parsed?.modelID;
			if (!providerId || !modelId) {
				continue;
			}
			const provider = providers.get(providerId) ?? {
				id: providerId,
				name: providerId,
				source: "cli",
				models: {},
			};
			const providerModels = provider.models as Record<string, unknown>;
			providerModels[modelId] = {
				name: modelId,
				reasoning: entry.supportsThinking === true,
				variants: entry.variants
					? Object.fromEntries(entry.variants.map((variant) => [variant, {}]))
					: undefined,
			};
			providers.set(providerId, provider);
		}
		const authPayload = Object.fromEntries(
			authProviders.map((provider) => [
				provider.id,
				[{ type: "api", label: "Configured credential" }],
			]),
		);
		return normalizeProviderCatalog(
			{
				all: [...providers.values()],
				connected: authProviders.map((provider) => provider.id),
			},
			authPayload,
		);
	}

	private async syncProviderCredential(draft: ProviderSettingsDraft): Promise<void> {
		const pathname = `/auth/${encodeURIComponent(draft.id)}`;
		if (draft.credential.mode === "store" && draft.credential.value) {
			await this.requestServeNoContent(pathname, {
				method: "PUT",
				body: JSON.stringify({ type: "api", key: draft.credential.value }),
				includeCwd: false,
			});
			return;
		}
		if (shouldDeleteStoredProviderCredential(draft)) {
			await this.requestServeNoContent(pathname, {
				method: "DELETE",
				includeCwd: false,
			});
		}
	}

	private invalidateProviderCaches(): void {
		this.providerSettingsCatalogCache = undefined;
		this.modelsCache.clear();
		this.serveClient.invalidateProviderCache();
	}

	private async handleAgentsListRequest(
		webview: vscode.Webview,
		requestId: string,
	): Promise<void> {
		try {
			if (await this.isV2Runtime()) {
				const agents = await this.fetchV2AgentSummaries();
				this.respond(webview, {
					type: "agents.list.response",
					requestId,
					ok: true,
					payload: { agents },
				});
				return;
			}
			const result = await agentList({ cwd: this.getDefaultCwd() });
			const entries = parseAgentList(result.stdout);
			this.respond(webview, {
				type: "agents.list.response",
				requestId,
				ok: true,
				payload: {
					agents: entries.map((entry) => ({
						name: entry.name,
						isPrimary: entry.isPrimary,
						hidden: LEGACY_HIDDEN_AGENT_NAMES.has(entry.name.trim().toLowerCase()),
					})),
				},
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "获取 agents 失败。");
		}
	}

	/**
	 * Mirrors the CLI agent picker: every primary, non-hidden agent reported by the server.
	 * Custom agents (for example the presets an omo install adds, or anything dropped into
	 * ~/.config/opencode/agent) are part of that same list, so they show up here automatically.
	 */
	private async fetchV2AgentSummaries(): Promise<AgentSummary[]> {
		// A freshly started `opencode serve` can answer the first `/agent` call with an empty
		// list while the config and agent directories are still loading. Retry briefly here;
		// the webview also re-asks a few times, so a slow warm-up still ends with the real list.
		const retryDelaysMs = [150, 300, 600, 1200];
		for (let attempt = 0; ; attempt += 1) {
			const agents = mapAgentSummaries(await this.requestServeJson<unknown>("/agent"));
			if (agents.length > 0 || attempt >= retryDelaysMs.length) {
				return agents;
			}
			await new Promise<void>((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
		}
	}

	private async handleComposerResourcesListRequest(
		webview: vscode.Webview,
		requestId: string,
	): Promise<void> {
		const [commandsResult, skillsResult, mcpResult] = await Promise.allSettled([
			this.requestServeJson<unknown[]>("/command"),
			this.requestServeJson<unknown[]>("/skill"),
			this.requestServeJson<Record<string, unknown>>("/mcp"),
		]);

		this.respond(webview, {
			type: "composer.resources.list.response",
			requestId,
			ok: true,
			payload: {
				commands:
					commandsResult.status === "fulfilled"
						? normalizeComposerCommands(commandsResult.value)
						: [],
				skills:
					skillsResult.status === "fulfilled"
						? normalizeComposerSkills(skillsResult.value)
						: [],
				mcpServers:
					mcpResult.status === "fulfilled"
						? normalizeComposerMcpServers(mcpResult.value)
						: [],
				...(mcpResult.status === "rejected"
					? {
							mcpError:
								mcpResult.reason instanceof Error && mcpResult.reason.message.trim()
									? mcpResult.reason.message.trim()
									: "获取 MCP server 状态失败。",
						}
					: {}),
			},
		});
	}

	private getResourceConfigurationPathContext(): ResourceConfigurationOptions {
		const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
		return {
			workspaceFolder: uri?.scheme === "file" ? uri.fsPath : undefined,
			canCreate: this.isSupportedHost() && vscode.workspace.isTrusted === true,
		};
	}

	private async readResourceConfigurationSnapshot(
		kind: ResourceConfigurationKind,
	): Promise<ResourceConfigurationSnapshot> {
		let nativeSources: NativeResourceConfigSource[] = [];
		let skills: ComposerSkillSummary[] = [];
		const errors: string[] = [];
		try {
			const v2 = await this.isV2Runtime();
			const [sourcesResult, skillsResult] = await Promise.allSettled([
				v2
					? this.requestServeJson<NativeResourceConfigSource[]>("/config/sources")
					: Promise.resolve([] as NativeResourceConfigSource[]),
				kind === "skills"
					? this.requestServeJson<unknown[]>("/skill")
					: Promise.resolve([] as unknown[]),
			]);
			if (sourcesResult.status === "fulfilled") {
				nativeSources = sourcesResult.value;
			} else {
				errors.push("OpenCode configuration sources are unavailable.");
			}
			if (skillsResult.status === "fulfilled") {
				skills = normalizeComposerSkills(skillsResult.value);
			} else {
				errors.push("Skill sources are unavailable.");
			}
		} catch {
			errors.push("OpenCode configuration sources are unavailable.");
		}
		const snapshot = await listResourceConfiguration(kind, {
			...this.getResourceConfigurationPathContext(),
			nativeSources,
			skills,
		});
		snapshot.errors = [...errors, ...snapshot.errors].slice(0, 20);
		return snapshot;
	}

	private async handleResourceConfigurationListRequest(
		webview: vscode.Webview,
		requestId: string,
		kind: ResourceConfigurationKind,
	): Promise<void> {
		const generation = (this.resourceConfigurationListGenerations.get(kind) ?? 0) + 1;
		this.resourceConfigurationListGenerations.set(kind, generation);
		try {
			const snapshot = await this.readResourceConfigurationSnapshot(kind);
			if (this.disposed) return;
			if (this.resourceConfigurationListGenerations.get(kind) === generation) {
				this.resourceConfigurationSnapshots.set(kind, snapshot);
			}
			this.respond(webview, {
				type: "resources.config.list.response",
				requestId,
				ok: true,
				payload: { kind, snapshot },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "获取配置来源失败。");
		}
	}

	private getResourceConfigurationSource(
		kind: ResourceConfigurationKind,
		sourceId: string,
	): ResourceConfigurationSource {
		const snapshot = this.resourceConfigurationSnapshots.get(kind);
		if (!snapshot) {
			throw new Error("Unknown configuration source. Refresh the configuration list.");
		}
		return resolveResourceConfigurationSource(sourceId, snapshot);
	}

	private recordCreatedResourceConfigurationSource(
		source: ResourceConfigurationSource,
	): void {
		for (const [kind, snapshot] of this.resourceConfigurationSnapshots) {
			if (source.kind !== "config"
				&& !(source.kind === "agent" && kind === "agents")
				&& !(source.kind === "skill" && kind === "skills")) {
				continue;
			}
			const matches = (entry: ResourceConfigurationSource) => entry.id === source.id
				|| (entry.path === source.path && entry.kind === source.kind && entry.scope === source.scope);
			const exists = snapshot.sources.some(matches);
			this.resourceConfigurationListGenerations.set(
				kind,
				(this.resourceConfigurationListGenerations.get(kind) ?? 0) + 1,
			);
			this.resourceConfigurationSnapshots.set(kind, {
				...snapshot,
				sources: exists
					? snapshot.sources.map((entry) => matches(entry) ? source : entry)
					: [...snapshot.sources, source],
			});
		}
	}

	private async openResourceConfigurationDocument(
		source: ResourceConfigurationSource,
		line?: number,
		column?: number,
	): Promise<void> {
		await assertResourceConfigurationSource(source);
		if (!source.path || this.disposed) return;
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(source.path));
		if (this.disposed) return;
		const editor = await vscode.window.showTextDocument(document, {
			preview: false,
			preserveFocus: false,
		});
		if (line) {
			const lineIndex = Math.min(line - 1, Math.max(0, document.lineCount - 1));
			const columnIndex = Math.min((column ?? 1) - 1, document.lineAt(lineIndex).text.length);
			const position = new vscode.Position(lineIndex, columnIndex);
			editor.selection = new vscode.Selection(position, position);
			editor.revealRange(
				new vscode.Range(position, position),
				vscode.TextEditorRevealType.InCenterIfOutsideViewport,
			);
		}
	}

	private async handleResourceConfigurationOpenRequest(
		webview: vscode.Webview,
		requestId: string,
		kind: ResourceConfigurationKind,
		sourceId: string,
		line?: number,
		column?: number,
	): Promise<void> {
		try {
			const source = this.getResourceConfigurationSource(kind, sourceId);
			await this.openResourceConfigurationDocument(source, line, column);
			if (this.disposed || !source.path) return;
			this.respond(webview, {
				type: "resources.config.open.response",
				requestId,
				ok: true,
				payload: { sourceId, path: source.path },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "打开配置来源失败。");
		}
	}

	private async handleResourceConfigurationCreateRequest(
		webview: vscode.Webview,
		requestId: string,
		kind: ResourceDefinitionKind,
		scope: "workspace" | "global",
		name?: string,
		mode?: ResourceAgentMode,
	): Promise<void> {
		try {
			if (this.disposed) return;
			if (vscode.workspace.isTrusted !== true) {
				throw new Error("Workspace trust is required to create configuration files.");
			}
			if (this.currentRun || this.runStartReservation) {
				throw new Error("Wait for the current task before creating configuration files.");
			}
			if (this.planMutationPending) {
				throw new Error("Plan file creation is in progress. Try again shortly.");
			}
			if (this.resourceConfigurationMutationPending) {
				throw new Error("Configuration file creation is already in progress.");
			}
			this.resourceConfigurationMutationPending = true;
			try {
				const source = await createResourceDefinition(
					kind,
					scope,
					name,
					mode,
					this.getResourceConfigurationPathContext(),
				);
				this.recordCreatedResourceConfigurationSource(source);
				await this.openResourceConfigurationDocument(source);
				if (this.disposed) return;
				this.respond(webview, {
					type: "resources.config.create.response",
					requestId,
					ok: true,
					payload: { source },
				});
			} finally {
				this.resourceConfigurationMutationPending = false;
			}
		} catch (error) {
			this.respondError(webview, requestId, error, "新建配置文件失败。");
		}
	}

	private async handleResourceConfigurationValidateRequest(
		webview: vscode.Webview,
		requestId: string,
		kind: ResourceConfigurationKind,
		sourceId: string,
	): Promise<void> {
		try {
			const source = this.getResourceConfigurationSource(kind, sourceId);
			await assertResourceConfigurationSource(source);
			const normalize = (value: string) => process.platform === "win32"
				? path.normalize(value).toLowerCase()
				: path.normalize(value);
			const document = vscode.workspace.textDocuments.find((entry) =>
				entry.uri.scheme === "file"
				&& source.path !== undefined
				&& normalize(entry.uri.fsPath) === normalize(source.path),
			);
			const version = document?.version;
			const validation = await validateResourceConfiguration(
				source,
				document?.getText(),
				document?.isDirty ?? false,
			);
			if (document && (document.version !== version || document.isClosed
				|| !vscode.workspace.textDocuments.includes(document))) {
				throw new Error("The document changed during syntax checking. Check it again.");
			}
			if (document) validation.dirty = document.isDirty;
			if (this.disposed) return;
			this.respond(webview, {
				type: "resources.config.validate.response",
				requestId,
				ok: true,
				payload: validation,
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "检查配置语法失败。");
		}
	}

	private async handlePlansListRequest(webview: vscode.Webview, requestId: string): Promise<void> {
		try {
			if (this.disposed) return;
			const snapshot = await this.planWorkflow.list(this.isSupportedHost() && vscode.workspace.isTrusted === true);
			if (this.disposed) return;
			this.respond(webview, {
				type: "plans.list.response", requestId, ok: true,
				payload: { snapshot: { ...snapshot, plans: snapshot.plans.map((plan) => this.decoratePlanSummary(plan)) } },
			});
			this.postRunSnapshot(webview);
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not list project plans.");
		}
	}

	private async handlePlansSourceRequest(
		webview: vscode.Webview, requestId: string, sessionId: string, messageId: string,
	): Promise<void> {
		try {
			if (this.disposed) return;
			const source = await this.planWorkflow.source(sessionId, messageId);
			if (this.disposed) return;
			this.respond(webview, { type: "plans.source.response", requestId, ok: true, payload: source });
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not review this response.");
		}
	}

	private async handlePlansCreateRequest(
		webview: vscode.Webview, requestId: string, sourceId: string, title: string,
	): Promise<void> {
		try {
			if (this.disposed) return;
			if (!this.isSupportedHost() || vscode.workspace.isTrusted !== true) {
				throw new Error("Workspace trust is required to save plans.");
			}
			if (this.currentRun || this.runStartReservation) {
				throw new Error("Wait for the current task before saving plans.");
			}
			if (this.planMutationPending || this.resourceConfigurationMutationPending) {
				throw new Error("A workspace file is being created. Try again shortly.");
			}
			this.planMutationPending = true;
			try {
				const plan = await this.planWorkflow.create(sourceId, title);
				if (this.disposed) return;
				this.respond(webview, {
					type: "plans.create.response", requestId, ok: true,
					payload: { plan: this.decoratePlanSummary(plan) },
				});
			} finally {
				this.planMutationPending = false;
			}
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not save this plan.");
		}
	}

	private async handlePlansOpenRequest(
		webview: vscode.Webview, requestId: string, id: string,
	): Promise<void> {
		try {
			if (this.disposed) return;
			const plan = await this.planWorkflow.resolve(id);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(plan.path));
			await this.planWorkflow.resolve(id);
			if (this.disposed) return;
			await vscode.window.showTextDocument(document, { preview: false, preserveFocus: false });
			if (this.disposed) return;
			this.respond(webview, {
				type: "plans.open.response", requestId, ok: true, payload: { id, path: plan.path },
			});
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not open this plan.");
		}
	}

	private async handlePlansPrepareRequest(
		webview: vscode.Webview, requestId: string, id: string, options: PlanExecutionOptions,
	): Promise<void> {
		try {
			if (this.disposed) return;
			const preparation = await this.planWorkflow.prepare(id, options);
			if (this.disposed) return;
			this.respond(webview, {
				type: "plans.prepare.response", requestId, ok: true,
				payload: { ...preparation, plan: this.decoratePlanSummary(preparation.plan) },
			});
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not review this plan.");
		}
	}

	private async handlePlansExecuteRequest(
		webview: vscode.Webview, requestId: string, preparationId: string,
	): Promise<void> {
		try {
			if (this.disposed) return;
			const reviewed = this.planWorkflow.takePreparation(preparationId);
			const preparation = reviewed.preparation;
			await this.handleRunStartRequest(webview, requestId, {
				message: formatApprovedPlanPrompt(preparation),
				model: preparation.options.model,
				agent: preparation.options.agent,
				...(preparation.options.sessionMode === "source" ? { sessionId: preparation.plan.sourceSessionId } : {}),
				title: preparation.plan.title,
				thinking: preparation.options.thinking,
				variant: preparation.options.variant,
			}, { preparation, verify: reviewed.verify });
		} catch (error) {
			if (this.disposed) return;
			this.respondError(webview, requestId, error, "Could not start this plan.");
		}
	}

	private async readVerifiedPlanSource(sessionId: string, messageId: string): Promise<VerifiedPlanSource> {
		const cwd = this.getPlanWorkspaceFolder();
		if (!cwd || !this.isSupportedHost()) throw new Error("Open a supported workspace before saving plans.");
		let initial: SessionInfoResponse;
		let latest: SessionInfoResponse;
		let rawMessages: unknown;
		try {
			initial = await this.getSessionInfoForRead(sessionId);
			await this.assertPlanSessionWorkspace(initial, cwd);
			rawMessages = await this.getSessionMessagesForRead(sessionId, new AbortController().signal);
			latest = await this.getSessionInfoForRead(sessionId);
		} catch {
			throw new Error("The source response could not be read. Refresh the conversation.");
		}
		await this.assertPlanSessionWorkspace(latest, cwd);
		if ((latest.id !== undefined && latest.id !== sessionId)
			|| JSON.stringify(initial.revert ?? null) !== JSON.stringify(latest.revert ?? null)) {
			throw new Error("The conversation changed during review. Refresh it before saving.");
		}
		const visible = applyRevertToExportMessages(parseSessionMessageRecords(rawMessages), latest.revert ?? undefined);
		const matches = visible.filter((message) => isRecord(message.info) && message.info.id === messageId);
		const source = matches.length === 1 ? matches[0] : undefined;
		const info = source && isRecord(source.info) ? source.info : undefined;
		if (!source || !info || (info.sessionID !== undefined && info.sessionID !== sessionId)
			|| (info.error !== undefined && info.error !== null)) {
			throw new Error("Only an available, completed assistant response can be saved as a plan.");
		}
		const message = liveMessagesToTranscript([{
			info,
			parts: source.parts.filter((part) => !isRecord(part) || part.synthetic !== true),
		}])[0];
		if (!message || !isCompletedPlanSource(message)) {
			throw new Error("Only an available, completed assistant response can be saved as a plan.");
		}
		return {
			sessionId, messageId,
			title: (typeof latest.title === "string" ? latest.title : "Plan")
				.replace(/\p{Cc}/gu, " ").trim().slice(0, 160) || "Plan",
			text: getPlanText(message.parts),
		};
	}

	private getPlanWorkspaceFolder(): string | undefined {
		const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
		return uri && ["file", "vscode-remote"].includes(uri.scheme) ? this.getDefaultCwd() : undefined;
	}

	private async assertPlanSessionWorkspace(info: SessionInfoResponse, cwd: string): Promise<void> {
		if (typeof info.directory !== "string" || !path.isAbsolute(info.directory)) {
			throw new Error("The source conversation workspace could not be verified.");
		}
		const [workspace, source] = await Promise.all([
			fs.promises.realpath(cwd), fs.promises.realpath(info.directory),
		]);
		if (planPathKey(workspace) !== planPathKey(source) || planPathKey(this.getDefaultCwd() ?? "") !== planPathKey(cwd)) {
			throw new Error("The source conversation belongs to a different workspace.");
		}
	}

	private readPlanEditorBuffer(filePath: string): PlanEditorBuffer | undefined {
		if (this.disposed) return undefined;
		const document = vscode.workspace.textDocuments.find((entry) =>
			["file", "vscode-remote"].includes(entry.uri.scheme)
			&& !entry.isClosed && planPathKey(entry.uri.fsPath) === planPathKey(filePath),
		);
		if (!document) return undefined;
		this.observePlanEditorTabs();
		const version = document.version;
		const key = planPathKey(filePath);
		const lifetime = this.planEditorLifetimes.get(key) ?? Symbol();
		this.planEditorLifetimes.delete(key);
		this.planEditorLifetimes.set(key, lifetime);
		if (this.planEditorLifetimes.size > 200) {
			this.planEditorLifetimes.delete(this.planEditorLifetimes.keys().next().value!);
		}
		return {
			text: document.getText(),
			dirty: document.isDirty,
			isCurrent: () => !document.isClosed && document.version === version
				&& vscode.workspace.textDocuments.includes(document)
				&& this.planEditorLifetimes.get(key) === lifetime,
		};
	}

	private observePlanEditorTabs(): void {
		if (this.planEditorTabSubscription) return;
		// VS Code can retain the same document model after its last editor tab closes.
		this.planEditorTabSubscription = vscode.window.tabGroups?.onDidChangeTabs((event) => {
			for (const tab of event.closed) {
				const input = tab.input;
				const uris = input instanceof vscode.TabInputText ? [input.uri]
					: input instanceof vscode.TabInputTextDiff ? [input.original, input.modified] : [];
				for (const uri of uris) {
					if (!["file", "vscode-remote"].includes(uri.scheme)) continue;
					const key = planPathKey(uri.fsPath);
					if (this.planEditorLifetimes.has(key)) this.planEditorLifetimes.set(key, Symbol());
				}
			}
		});
	}

	private async validatePlanExecutionOptions(options: PlanExecutionOptions, plan: PlanSummary): Promise<void> {
		if (!this.isSupportedHost() || vscode.workspace.isTrusted !== true) {
			throw new Error("Workspace trust is required to run plans.");
		}
		if (options.agent.trim().toLowerCase() === "plan") throw new Error("Choose an execution agent other than Plan.");
		let agents: AgentSummary[];
		let models: ModelSummary[];
		try {
			if (await this.isV2Runtime()) {
				agents = await this.fetchV2AgentSummaries();
			} else {
				agents = parseAgentList((await agentList({ cwd: this.getDefaultCwd() })).stdout).map((entry) => ({
					name: entry.name, isPrimary: entry.isPrimary,
					hidden: LEGACY_HIDDEN_AGENT_NAMES.has(entry.name.trim().toLowerCase()),
				}));
			}
			models = await this.getModelsPayload();
		} catch {
			throw new Error("OpenCode model and agent metadata is unavailable.");
		}
		if (!agents.some((agent) => agent.name === options.agent && agent.isPrimary !== false && agent.hidden !== true)) {
			throw new Error("The execution agent is unavailable. Refresh the agent list.");
		}
		const model = models.find((entry) => entry.name === options.model);
		if (!model || (options.variant && !model.variants?.includes(options.variant))
			|| (options.thinking === true && model.supportsThinking !== true)) {
			throw new Error("The execution model or thinking option is unavailable. Refresh the model list.");
		}
		if (options.sessionMode === "source") {
			const cwd = this.getDefaultCwd();
			if (!cwd) throw new Error("Open a workspace before running plans.");
			const info = await this.getSessionInfoForRead(plan.sourceSessionId);
			await this.assertPlanSessionWorkspace(info, cwd);
		}
		if (vscode.workspace.isTrusted !== true) {
			throw new Error("Workspace trust is required to run plans.");
		}
	}

	private decoratePlanSummary(plan: PlanSummary): PlanSummary {
		const record = this.planRunRecords.get(plan.id);
		if (!record) return { ...plan };
		return {
			...plan,
			lastRun: {
				...record,
				outcome: record.outcome === "running" && this.currentRun?.requestId !== record.requestId
					? "unknown" : record.outcome,
			},
		};
	}

	private recordPlanRun(id: string, record: PlanRunRecord): void {
		this.planRunRecords.set(id, { ...record });
		while (this.planRunRecords.size > 200) this.planRunRecords.delete(this.planRunRecords.keys().next().value!);
		const stored = Object.fromEntries(this.planRunRecords);
		this.planRunPersistence = this.planRunPersistence
			.then(() => this.workspaceState.update(PLAN_RUNS_WORKSPACE_KEY, stored))
			.catch(() => { logWarn("Could not persist plan execution metadata."); });
	}

	private reserveRunStart(requestId: string): RunStartReservation {
		if (this.disposed) throw new Error("Task startup is no longer available.");
		if (this.currentRun || this.runStartReservation) throw new Error("已有运行中的任务，请先停止。");
		if (this.resourceConfigurationMutationPending) {
			throw new Error("Configuration file creation is in progress. Try again shortly.");
		}
		if (this.planMutationPending) throw new Error("Plan file creation is in progress. Try again shortly.");
		const reservation = { requestId, controller: new AbortController() };
		this.runStartReservation = reservation;
		return reservation;
	}

	private assertRunStartReservation(reservation: RunStartReservation): void {
		if (this.disposed || reservation.controller.signal.aborted || this.runStartReservation !== reservation) {
			throw new Error("Task startup was cancelled.");
		}
		if (this.currentRun) throw new Error("已有运行中的任务，请先停止。");
	}

	private assertRunCanSend(requestId: string, signal: AbortSignal, cwd: string | undefined): void {
		if (this.disposed || this.currentRun?.requestId !== requestId || signal.aborted) {
			const error = new Error("Task startup was cancelled.");
			error.name = "AbortError";
			throw error;
		}
		if (planPathKey(this.getDefaultCwd() ?? "") !== planPathKey(cwd ?? "")) {
			throw new Error("The workspace changed before sending the task.");
		}
		if (this.currentRun.planExecution && vscode.workspace.isTrusted !== true) {
			throw new Error("Workspace trust is required to run plans.");
		}
	}

	private async handleMcpSetEnabledRequest(
		webview: vscode.Webview,
		requestId: string,
		name: string,
		enabled: boolean,
	): Promise<void> {
		try {
			const encodedName = encodeURIComponent(name.trim());
			await this.requestServeNoContent(
				`/mcp/${encodedName}/${enabled ? "connect" : "disconnect"}`,
				{ method: "POST" },
			);
			const server = await this.waitForMcpServerTransition(name, enabled);
			this.respond(webview, {
				type: "mcp.setEnabled.response",
				requestId,
				ok: true,
				payload: { server },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "切换 MCP server 失败。");
		}
	}

	private async waitForMcpServerTransition(
		name: string,
		enabled: boolean,
	): Promise<ComposerMcpServerSummary> {
		let lastServer: ComposerMcpServerSummary | undefined;
		let lastReadError: string | undefined;
		for (const waitMs of MCP_TRANSITION_POLL_DELAYS_MS) {
			if (waitMs > 0) {
				await delay(waitMs);
			}

			let status: Record<string, unknown>;
			try {
				status = await this.requestServeJson<Record<string, unknown>>("/mcp");
				lastReadError = undefined;
			} catch (error) {
				lastReadError = error instanceof Error ? error.message : String(error);
				continue;
			}
			const server = normalizeComposerMcpServers(status).find(
				(entry) => entry.name === name,
			);
			if (!server) {
				continue;
			}

			lastServer = server;
			const normalizedStatus = server.status.trim().toLowerCase();
			if (server.error || ["error", "failed"].includes(normalizedStatus)) {
				throw new Error(server.error || `MCP server ${name} 状态为 ${server.status}。`);
			}
			if (server.enabled === enabled) {
				return server;
			}
		}

		const target = enabled ? "连接" : "断开";
		const detail = lastReadError
			? `，最后一次状态读取失败：${lastReadError}`
			: lastServer
				? `，当前状态为 ${lastServer.status}`
				: "";
		throw new Error(`MCP server ${name} 未能在等待时间内${target}${detail}。`);
	}

	private async handleWorkspaceResourcesSearchRequest(
		webview: vscode.Webview,
		requestId: string,
		query: string,
	): Promise<void> {
		try {
			const resources = await this.searchWorkspaceResources(query);
			this.respond(webview, {
				type: "workspace.resources.search.response",
				requestId,
				ok: true,
				payload: { query, resources },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "搜索工作区文件失败。");
		}
	}

	private async handleWorkspaceResourcesResolveRequest(
		webview: vscode.Webview,
		requestId: string,
		values: string[],
	): Promise<void> {
		try {
			const resolved = await Promise.all(
				values.flatMap((value) =>
					value
						.split(/\r?\n/)
						.map((entry) => entry.trim())
						.filter((entry) => entry.length > 0 && !entry.startsWith("#"))
						.map((entry) => this.resolveDroppedWorkspaceResource(entry)),
				),
			);
			const resources = uniqueWorkspaceResources(
				resolved.filter((entry): entry is WorkspaceResourceSummary => Boolean(entry)),
			);
			this.respond(webview, {
				type: "workspace.resources.resolve.response",
				requestId,
				ok: true,
				payload: { resources },
			});
		} catch (error) {
			this.respondError(webview, requestId, error, "解析拖入的工作区资源失败。");
		}
	}

	private async searchWorkspaceResources(query: string): Promise<WorkspaceResourceSummary[]> {
		const folders = vscode.workspace.workspaceFolders ?? [];
		if (folders.length === 0) {
			return [];
		}

		const searchGlobs = buildWorkspaceSearchGlobs(query);
		const fileGroups = await Promise.all(
			searchGlobs.map((glob, index) =>
				vscode.workspace.findFiles(glob, undefined, index === 0 ? 1600 : 1000),
			),
		);
		const files = [
			...new Map(
				fileGroups.flat().map((uri) => [uri.toString(), uri] as const),
			).values(),
		];
		const candidates = new Map<string, WorkspaceResourceSummary>();
		for (const file of files) {
			const summary = this.toWorkspaceResource(file, "file");
			if (!summary) {
				continue;
			}
			candidates.set(`file:${summary.absolutePath}`, summary);

			const folder = vscode.workspace.getWorkspaceFolder(file);
			if (!folder) {
				continue;
			}
			let parentPath = path.posix.dirname(file.path);
			while (parentPath.length >= folder.uri.path.length && parentPath !== folder.uri.path) {
				const parent = file.with({ path: parentPath });
				const parentSummary = this.toWorkspaceResource(parent, "folder");
				if (parentSummary) {
					candidates.set(`folder:${parentSummary.absolutePath}`, parentSummary);
				}
				const next = path.posix.dirname(parentPath);
				if (next === parentPath) {
					break;
				}
				parentPath = next;
			}
		}

		return [...candidates.values()]
			.map((resource) => ({ resource, score: scoreWorkspaceResource(resource, query) }))
			.filter((entry) => entry.score < Number.POSITIVE_INFINITY)
			.sort((left, right) => left.score - right.score || left.resource.path.localeCompare(right.resource.path))
			.slice(0, 60)
			.map((entry) => entry.resource);
	}

	private async resolveDroppedWorkspaceResource(value: string): Promise<WorkspaceResourceSummary | null> {
		const unquoted = value.replace(/^['"]|['"]$/g, "");
		let uri: vscode.Uri | undefined;
		try {
			const parsed = vscode.Uri.parse(unquoted, true);
			if (parsed.scheme && parsed.scheme !== "untitled") {
				uri = parsed;
			}
		} catch {
			uri = undefined;
		}

		if (!uri || !vscode.workspace.getWorkspaceFolder(uri)) {
			try {
				uri = vscode.Uri.file(this.resolveWorkspaceFilePath(decodeURIComponent(unquoted)));
			} catch {
				return null;
			}
		}
		if (!vscode.workspace.getWorkspaceFolder(uri)) {
			return null;
		}

		const stat = await vscode.workspace.fs.stat(uri);
		const kind = (stat.type & vscode.FileType.Directory) !== 0 ? "folder" : "file";
		return this.toWorkspaceResource(uri, kind);
	}

	private toWorkspaceResource(
		uri: vscode.Uri,
		kind: "file" | "folder",
	): WorkspaceResourceSummary | null {
		if (!vscode.workspace.getWorkspaceFolder(uri)) {
			return null;
		}
		const includeWorkspaceFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
		const relativePath = vscode.workspace.asRelativePath(uri, includeWorkspaceFolder).replace(/\\/g, "/");
		return {
			kind,
			path: kind === "folder" ? `${relativePath.replace(/\/$/, "")}/` : relativePath,
			absolutePath: uri.fsPath,
		};
	}

	private async handleSelfcheckRunRequest(
		webview: vscode.Webview,
		requestId: string,
	): Promise<void> {
		const env = withOpencodeBinInPath();
		const cwd = this.getDefaultCwd();
		const v2 = await this.isV2Runtime(cwd);
		const [health, sessions, models, agents] = await Promise.all([
			this.checkServeHealth(),
			this.safeCount(async () => {
				if (v2) {
					return (await this.getSessionListForCurrentScopes(true)).length;
				}
				const result = await sessionListJson({ env, cwd });
				const parsed = parseSessionListJson(result.stdout);
				return parsed.length;
			}),
			this.safeCount(async () => {
				if (v2) {
					return (await this.getAllModelsPayload(true)).length;
				}
				const result = await modelsList({ env, cwd });
				const parsed = parseModelsList(result.stdout);
				return parsed.length;
			}),
			this.safeCount(async () => {
				if (v2) {
					return mapAgentSummaries(await this.requestServeJson<unknown>("/agent")).length;
				}
				const result = await agentList({ env, cwd });
				const parsed = parseAgentList(result.stdout);
				return parsed.length;
			}),
		]);
		const opencode = await this.getOpencodeCompatibility(
			env,
			cwd,
			health.ok ? health.version : undefined,
		);
		const opencodeBinary = opencode.binary;

		this.respond(webview, {
			type: "selfcheck.response",
			requestId,
			ok: true,
			payload: {
				hostKind: this.hostKind,
				isSupportedHost: this.isSupportedHost(),
				remoteName: this.remoteName,
				opencodeBinary,
				opencode,
				health,
				sessions,
				models,
				agents,
			},
		});
	}

	private async checkServeHealth(): Promise<
		{ ok: true; version?: string } | { ok: false; error: string }
	> {
		let lastError = "OpenCode serve 健康检查失败。";
		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				const result = await this.requestServeJson<{ healthy?: boolean; version?: string }>(
					"/global/health",
					{ includeCwd: false },
				);
				if (result.healthy === true) {
					return { ok: true, version: result.version };
				}
				lastError = "OpenCode serve 返回了非健康状态。";
			} catch (error) {
				lastError = error instanceof Error ? error.message : String(error);
			}
			if (attempt === 0) {
				await delay(400);
			}
		}
		return { ok: false, error: lastError };
	}

	private async getOpencodeCompatibility(
		env = withOpencodeBinInPath(),
		cwd = this.getDefaultCwd(),
		versionHint?: string,
	): Promise<OpencodeCompatibility> {
		const binary = resolveOpencodeBinary(env);
		const hintedVersion = versionHint
			? parseOpencodeVersionOutput(versionHint)
			: undefined;
		if (hintedVersion) {
			const value = buildOpencodeCompatibility(binary, hintedVersion);
			this.cacheOpencodeCompatibility(binary, value, OPENCODE_COMPATIBILITY_CACHE_TTL_MS);
			return value;
		}

		const cached = this.getCachedOpencodeCompatibility(binary);
		if (cached) {
			return cached;
		}
		if (this.opencodeCompatibilityInFlight?.binary === binary) {
			return this.opencodeCompatibilityInFlight.promise;
		}

		const promise = (async () => {
			try {
				const result = await opencodeVersion({ env, cwd, timeoutMs: 5_000 });
				const version = parseOpencodeVersionOutput(result.stdout, result.stderr);
				const value = buildOpencodeCompatibility(binary, version);
				this.cacheOpencodeCompatibility(binary, value, version
					? OPENCODE_COMPATIBILITY_CACHE_TTL_MS
					: OPENCODE_COMPATIBILITY_FAILURE_TTL_MS);
				return value;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const value = buildOpencodeCompatibility(
					binary,
					undefined,
					`无法检测 opencode 版本：${message}`,
				);
				this.cacheOpencodeCompatibility(binary, value, OPENCODE_COMPATIBILITY_FAILURE_TTL_MS);
				return value;
			}
		})();
		this.opencodeCompatibilityInFlight = { binary, promise };
		try {
			return await promise;
		} finally {
			if (this.opencodeCompatibilityInFlight?.promise === promise) {
				this.opencodeCompatibilityInFlight = undefined;
			}
		}
	}

	private getCachedOpencodeCompatibility(binary: string): OpencodeCompatibility | undefined {
		const cached = this.opencodeCompatibilityCache;
		if (!cached || cached.binary !== binary || cached.expiresAt <= Date.now()) {
			return undefined;
		}
		return cached.value;
	}

	private cacheOpencodeCompatibility(binary: string, value: OpencodeCompatibility, ttlMs: number): void {
		this.opencodeCompatibilityCache = {
			binary,
			value,
			expiresAt: Date.now() + ttlMs,
		};
	}

	private async safeCount(
		run: () => Promise<number>,
	): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
		try {
			const count = await run();
			return { ok: true, count };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { ok: false, error: message };
		}
	}

	private async handleRunStartRequest(
		webview: vscode.Webview,
		requestId: string,
		payload: RunPromptPayload,
		admission?: RunAdmissionOptions,
	): Promise<void> {
		let reservation: RunStartReservation | undefined;
		let controller: AbortController;
		let startedAt: number;
		const cwd = this.getDefaultCwd();
		try {
			reservation = this.reserveRunStart(requestId);
			controller = reservation.controller;
			if (!this.isSupportedHost()) {
				throw new Error("当前扩展宿主暂不支持运行 opencode。请在 Windows 本机、Linux 本机、Remote-WSL 或 Remote-SSH Linux 中使用。");
			}
			if (admission) await admission.verify();
			this.assertRunStartReservation(reservation);
			if (payload.sessionId) {
				const statuses = await this.requestServeJson<
					Record<string, { type?: unknown }>
				>("/session/status");
				this.assertRunStartReservation(reservation);
				const status = statuses[payload.sessionId];
				if (status?.type === "busy" || status?.type === "retry") {
					throw new Error("当前会话仍有任务在运行，消息未发送，请先返回该任务或等待它完成。");
				}
			}
			startedAt = Date.now();
			const placeholderTitle = resolveNewSessionTitle(payload);
			const recoveryTranscript: TranscriptMessage[] = [
				{ created: startedAt, role: "user", parts: [{ type: "text", text: payload.message }] },
				{ created: startedAt, role: "assistant", parts: [] },
			];

			try {
				await Promise.all([
					this.workspaceState.update(SidebarProvider.WORKSPACE_KEY_LAST_SELECTED_MODEL, payload.model),
					this.workspaceState.update(SidebarProvider.WORKSPACE_KEY_LAST_SELECTED_AGENT, payload.agent),
				]);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				logWarn(`persist selection failed: ${message}`);
				console.warn("[opencode-ui] persist selection failed:", message);
			}

			if (admission) await admission.verify();
			this.assertRunStartReservation(reservation);
			if (admission && vscode.workspace.isTrusted !== true) {
				throw new Error("Workspace trust is required to run plans.");
			}
			if (planPathKey(this.getDefaultCwd() ?? "") !== planPathKey(cwd ?? "")) {
				throw new Error("The workspace changed before task startup. Try again.");
			}
			if (this.resourceConfigurationMutationPending) {
				throw new Error("Configuration file creation is in progress. Try again shortly.");
			}
			if (this.planMutationPending) throw new Error("Plan file creation is in progress. Try again shortly.");
			this.currentRun = {
				requestId, revision: 0, controller, startedAt,
				promptText: payload.message, placeholderTitle,
				startedNewSession: !payload.sessionId,
				...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
				recoveryTranscript, recoveryAssistantIndex: 1, queue: [], initialPromptSubmitted: false,
				...(admission ? { planExecution: {
					id: admission.preparation.plan.id,
					title: admission.preparation.plan.title,
					path: admission.preparation.plan.path,
					revision: admission.preparation.revision,
					options: { ...admission.preparation.options },
				} } : {}),
			};
			this.lastTerminalRun = undefined;
			if (admission) {
				this.recordPlanRun(admission.preparation.plan.id, {
					requestId, startedAt, outcome: "running",
					...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
				});
				this.respond(webview, {
					type: "plans.execute.response", requestId, ok: true,
					payload: { planId: admission.preparation.plan.id, snapshot: this.getActiveRunSnapshot()! },
				});
			} else {
				this.respond(webview, { type: "run.start.response", requestId, ok: true });
			}
		} catch (error) {
			if (!reservation?.controller.signal.aborted && !this.disposed) {
				this.respondError(webview, requestId, error, "Could not start the task.");
			}
			return;
		} finally {
			if (reservation && this.runStartReservation === reservation) this.runStartReservation = undefined;
		}

		let watchdog: NodeJS.Timeout | undefined;
		let inlineDiffRun: InlineDiffRun | undefined;
		let inlineDiffFinished = false;
		const finishInlineDiff = (
			outcome: "done" | "stopped" | "failed",
		): void => {
			if (!inlineDiffRun || inlineDiffFinished) {
				return;
			}
			inlineDiffFinished = true;
			void inlineDiffRun.finish(outcome).catch((error: unknown) => {
				logError(`inline diff finish failed: ${String(error)}`);
			});
		};

		try {
			const runtime = await ensureServeRunning(cwd);
			this.assertRunCanSend(requestId, controller.signal, cwd);
			const sessionId = await this.ensureSessionForPrompt(payload);
			this.assertRunCanSend(requestId, controller.signal, cwd);
			this.invalidateSessionExportCache(sessionId);
			this.currentRun.sessionId = sessionId;
			this.respondRunEvent(webview, requestId, { type: "session", sessionId });
			await this.prependSessionHistoryToCurrentRun(requestId, sessionId);
			this.assertRunCanSend(requestId, controller.signal, cwd);
			if (runtime.apiVersion === "v2" && !this.currentRun.messageBaselineIds) {
				throw new Error("无法确认 OpenCode 会话历史，消息尚未发送，请重试。");
			}
			inlineDiffRun = this.inlineDiff.beginRun({
				runId: requestId,
				sessionId,
				cwd: cwd ?? process.cwd(),
				startedAt: Date.now(),
				promptText: payload.message,
			});
			this.currentRun.inlineDiffRun = inlineDiffRun;

			let turnPayload = payload;
			while (this.currentRun?.requestId === requestId) {
				const turnStartedAt = Date.now();
				const streamState = createServeStreamState();
				this.currentRun.streamState = streamState;
				streamState.baselineMessageIds = this.currentRun.messageBaselineIds;
				const eventAbort = new AbortController();
				this.currentRun.eventAbort = eventAbort;
				let markEventStreamReady!: () => void;
				const eventStreamReady = new Promise<void>((resolve) => {
					markEventStreamReady = resolve;
				});
				const eventTask = this.consumeServeEvents(
					webview,
					requestId,
					sessionId,
					runtime,
					eventAbort.signal,
					streamState,
					markEventStreamReady,
				);
				const blockerPoll = this.startBlockerPoll(
					webview,
					requestId,
					sessionId,
					streamState,
				);
				this.currentRun.blockerPoll = blockerPoll;

				watchdog = setTimeout(() => {
					if (!this.currentRun || this.currentRun.requestId !== requestId) {
						return;
					}
					const seconds = Math.max(
						0,
						Math.round((Date.now() - turnStartedAt) / 1000),
					);
					this.respondRunEvent(webview, requestId, {
						type: "part",
						part: {
							type: "tool",
							toolName: "status",
							status: "waiting",
							raw: {
								message: `opencode 还没有产出可见事件（${String(seconds)}s）。这通常意味着：provider 首 token 很慢，或当前正在等待工具/权限流转。`,
							},
						},
					});
				}, 8000);

				let completionResult: "done" | "stopped" | Error;
				try {
					const streamStart = await Promise.race([
						eventStreamReady.then(() => ({ type: "ready" as const })),
						eventTask.then((result) => ({
							type: "complete" as const,
							result,
						})),
					]);
					if (streamStart.type === "complete") {
						completionResult = streamStart.result;
					} else {
						this.assertRunCanSend(requestId, controller.signal, cwd);
						await this.sendPromptTurn(
							sessionId,
							turnPayload,
							controller.signal,
						);
						if (this.currentRun?.requestId === requestId) {
							this.currentRun.initialPromptSubmitted = true;
							this.scheduleQueuedPromptDelivery(webview, requestId);
						}
						armServeStreamTurn(streamState, {
							live: Boolean(turnPayload.command),
						});
						completionResult = await eventTask;
					}
				} finally {
					if (watchdog) {
						clearTimeout(watchdog);
						watchdog = undefined;
					}
					eventAbort.abort();
					this.cleanupTempFiles(turnPayload.files);
					if (this.currentRun?.requestId === requestId) {
						this.clearCurrentRunBlockerPoll(this.currentRun);
						this.currentRun.eventAbort = undefined;
					}
				}

				if (!this.currentRun || this.currentRun.requestId !== requestId) {
					return;
				}

				if (completionResult === "stopped") {
					this.respondRunEvent(webview, requestId, { type: "stopped" });
					this.clearCurrentRunForRequest(requestId);
					finishInlineDiff("stopped");
					return;
				}

				if (completionResult instanceof Error) {
					if (completionResult.name === "AbortError") {
						this.respondRunEvent(webview, requestId, { type: "stopped" });
						finishInlineDiff("stopped");
					} else {
						if (!(completionResult instanceof EmittedRunError)) {
							this.respondRunEvent(webview, requestId, {
								type: "error",
								error: completionResult.message || "运行失败。",
							});
						}
						finishInlineDiff("failed");
					}
					this.clearCurrentRunForRequest(requestId);
					return;
				}

				this.respondRunEvent(webview, requestId, { type: "done" });
				this.clearCurrentRunForRequest(requestId);
				finishInlineDiff("done");
				return;
			}
		} catch (error) {
			if (!this.currentRun || this.currentRun.requestId !== requestId) {
				return;
			}

			const isAborted =
				(error instanceof OpencodeCliError && error.code === "ABORTED") ||
				(error instanceof Error && error.name === "AbortError");
			if (isAborted) {
				this.respondRunEvent(webview, requestId, { type: "stopped" });
				finishInlineDiff("stopped");
			} else {
				const errorMessage =
					error instanceof Error ? error.message : "运行失败。";
				this.respondRunEvent(webview, requestId, {
					type: "error",
					error: errorMessage,
				});
				finishInlineDiff("failed");
			}
			this.clearCurrentRunForRequest(requestId);
		} finally {
			if (watchdog) {
				clearTimeout(watchdog);
				watchdog = undefined;
			}
			this.cleanupTempFiles(payload.files);
			if (this.currentRun && this.currentRun.requestId === requestId) {
				this.clearCurrentRunForRequest(requestId);
			}
			if (!inlineDiffFinished) {
				finishInlineDiff("stopped");
			}
		}
	}

	private async sendPromptTurn(
		sessionId: string,
		payload: RunPromptPayload,
		signal: AbortSignal,
		messageId?: string,
	): Promise<void> {
		if (payload.command) {
			const parts = buildPromptParts(
				"",
				payload.files,
				this.hostKind,
			).filter((part) => part.type === "file");
			await this.requestServeJson<unknown>(
				`/session/${encodeURIComponent(sessionId)}/command`,
				{
					method: "POST",
					signal,
					body: JSON.stringify({
						...(messageId ? { messageID: messageId } : {}),
						agent: payload.agent,
						model: payload.model,
						variant: payload.variant || undefined,
						command: payload.command.name,
						arguments: payload.command.arguments,
						...(parts.length > 0 ? { parts } : {}),
					}),
				},
			);
			return;
		}

		await this.requestServeNoContent(
			`/session/${encodeURIComponent(sessionId)}/prompt_async`,
			{
				method: "POST",
				signal,
				body: JSON.stringify({
					...(messageId ? { messageID: messageId } : {}),
					agent: payload.agent,
					model: splitModel(payload.model),
					variant: payload.variant || undefined,
					parts: buildPromptParts(
						payload.message,
						payload.files,
						this.hostKind,
					),
				}),
			},
		);
	}

	private beginQueuedPromptTurn(
		webview: vscode.Webview,
		requestId: string,
		queued: readonly QueuedPromptEntry[],
	): void {
		const run = this.currentRun;
		if (!run || run.requestId !== requestId || queued.length === 0) {
			return;
		}
		run.pendingPermission = undefined;
		run.pendingQuestion = undefined;
		this.respondRunEvent(webview, requestId, {
			type: "turn.start",
			prompts: queued.map((item) => ({
				queueId: item.id,
				messageId: item.messageId,
				message: item.payload.message,
				created: item.createdAt,
			})),
			created: Date.now(),
		});
	}

	private scheduleQueuedPromptDelivery(
		webview: vscode.Webview,
		requestId: string,
	): void {
		const run = this.currentRun;
		if (
			!run ||
			run.requestId !== requestId ||
			!run.sessionId ||
			!run.initialPromptSubmitted ||
			run.queue.some((item) => item.delivery === "submitting")
		) {
			return;
		}
		// Native OpenCode stores follow-up user messages while a permission or
		// question is still open. The runner remains blocked, but Queue delivery
		// itself must not wait for that UI state to clear.
		const queued = run.queue.find((item) => item.delivery === "queued");
		if (!queued) {
			return;
		}

		queued.delivery = "submitting";
		run.revision += 1;
		this.postRunQueueState(webview);
		void this.deliverQueuedPrompt(webview, requestId, run.sessionId, queued);
	}

	private async deliverQueuedPrompt(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		queued: QueuedPromptEntry,
	): Promise<void> {
		const run = this.currentRun;
		if (!run || run.requestId !== requestId) {
			return;
		}

		try {
			// OpenCode V2 ignores the client messageID on /command, so the
			// server mints the user message id; claim it from the inbox event.
			if (queued.payload.command) {
				queued.idPending = true;
			}
			await this.sendPromptTurn(
				sessionId,
				{ ...queued.payload, sessionId },
				run.controller.signal,
				queued.messageId,
			);
			const current = this.currentRun;
			if (
				current?.requestId === requestId &&
				current.queue.includes(queued)
			) {
				queued.delivery = "submitted";
				current.revision += 1;
				this.postRunQueueState(webview);
				this.scheduleQueuedPromptDelivery(webview, requestId);
			}
		} catch (error) {
			const current = this.currentRun;
			if (
				current?.requestId !== requestId ||
				!current.queue.includes(queued) ||
				current.controller.signal.aborted
			) {
				return;
			}
			queued.delivery = "queued";
			queued.idPending = false;
			current.revision += 1;
			this.postRunQueueState(webview);
			const message = error instanceof Error ? error.message : String(error);
			logWarn(`deliver queued prompt failed: ${message}`);
			console.warn("[opencode-ui] deliver queued prompt failed:", message);
		}
	}

	private observeQueuedUserMessage(
		webview: vscode.Webview,
		requestId: string,
		message: string | { id: string; text?: string },
	): void {
		const run = this.currentRun;
		if (!run || run.requestId !== requestId) {
			return;
		}
		const messageID =
			typeof message === "string" ? message : message.id;
		const messageText =
			typeof message === "string" ? undefined : message.text;
		let queued = run.queue.find(
			(item) =>
				item.delivery !== "queued" && item.messageId === messageID,
		);
		if (!queued && messageText) {
			const normalized = messageText.trim();
			queued = run.queue.find((item) => {
				if (item.delivery === "queued") {
					return false;
				}
				const candidates = item.payload.command
					? [
							`/${item.payload.command.name} ${item.payload.command.arguments}`.trim(),
							`/${item.payload.command.name}`,
							item.payload.command.arguments,
						]
					: [item.payload.message];
				return candidates.some((candidate) => candidate.trim() === normalized);
			});
			if (queued) {
				queued.messageId = messageID;
			}
		}
		if (!queued && messageText !== undefined) {
			// V2 mints the id for slash commands, so the first enqueued user item
			// after submitting one belongs to that command.
			queued = adoptQueuedCommandMessage(run.queue, messageID);
		}
		if (!queued) {
			return;
		}
		if (queued.delivery !== "submitted") {
			queued.delivery = "submitted";
			run.revision += 1;
			this.postRunQueueState(webview);
		}
		// Native OpenCode fires command requests without waiting for their full
		// response. Once the user message exists, the next queued item is safe to
		// submit even when the command request itself is still pending.
		this.scheduleQueuedPromptDelivery(webview, requestId);
	}

	private observeQueuedAssistantMessage(
		webview: vscode.Webview,
		requestId: string,
		message: { id: string; parentId?: string },
	): void {
		const run = this.currentRun;
		if (!run || run.requestId !== requestId) {
			return;
		}
		const matchedIndex = run.queue.findIndex(
			(item) =>
				item.delivery !== "queued" && message.parentId === item.messageId,
		);
		if (matchedIndex < 0) {
			this.scheduleQueuedPromptDelivery(webview, requestId);
			return;
		}

		const consumed = run.queue.splice(0, matchedIndex + 1);
		for (const queued of consumed) {
			this.cleanupTempFiles(queued.payload.files);
		}
		run.revision += 1;
		this.postRunQueueState(webview);
		this.beginQueuedPromptTurn(webview, requestId, consumed);
		this.scheduleQueuedPromptDelivery(webview, requestId);
	}

	private async reconcileQueuedAssistantBoundary(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		providedMessages?: unknown,
	): Promise<boolean> {
		const queue = this.currentRun?.requestId === requestId
			? this.currentRun.queue
			: [];
		if (!queue.some((item) => item.delivery !== "queued")) {
			return false;
		}

		const rawMessages = providedMessages ?? await this.requestServeJson<unknown>(
			`/session/${encodeURIComponent(sessionId)}/message`,
		);
		if (!Array.isArray(rawMessages)) {
			return false;
		}

		let matched:
			| { index: number; id: string; parentId: string }
			| undefined;
		for (const rawMessage of rawMessages) {
			if (typeof rawMessage !== "object" || rawMessage === null) {
				continue;
			}
			const rawInfo = (rawMessage as Record<string, unknown>).info;
			if (typeof rawInfo !== "object" || rawInfo === null) {
				continue;
			}
			const info = rawInfo as Record<string, unknown>;
			if (
				(info.role !== "assistant" && info.type !== "idle") ||
				typeof info.parentID !== "string" ||
				typeof info.id !== "string"
			) {
				continue;
			}
			const index = queue.findIndex(
				(item) =>
					item.delivery !== "queued" && item.messageId === info.parentID,
			);
			if (index >= 0 && (!matched || index > matched.index)) {
				matched = { index, id: info.id, parentId: info.parentID };
			}
		}
		if (!matched) {
			return false;
		}
		this.observeQueuedAssistantMessage(webview, requestId, matched);
		return true;
	}

	private handleRunQueueAddRequest(
		webview: vscode.Webview,
		requestId: string,
		payload: RunPromptPayload,
	): void {
		const run = this.currentRun;
		if (!run) {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: "当前没有运行中的任务，消息未加入 Queue。",
			});
			return;
		}
		if (
			payload.sessionId &&
			run.sessionId &&
			payload.sessionId !== run.sessionId
		) {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: "Queue 消息必须属于当前运行中的会话。",
			});
			return;
		}
		if (run.queue.length >= MAX_PROMPT_QUEUE_ITEMS) {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: `Queue 最多保留 ${String(MAX_PROMPT_QUEUE_ITEMS)} 条消息。`,
			});
			return;
		}

		run.queue.push(createQueuedPrompt(requestId, Date.now(), payload));
		const state = this.getRunQueueState();
		this.respond(webview, {
			type: "run.queue.add.response",
			requestId,
			ok: true,
			payload: { state },
		});
		this.postRunQueueState();
		this.scheduleQueuedPromptDelivery(webview, run.requestId);
	}

	private handleRunQueueUpdateRequest(
		webview: vscode.Webview,
		requestId: string,
		id: string,
		message: string,
	): void {
		const run = this.currentRun;
		const target = run?.queue.find((item) => item.id === id);
		if (!run || !target || target.payload.command || target.delivery !== "queued") {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: target?.delivery !== "queued"
					? "这条 Queue 消息已经交给 OpenCode，不能再编辑。"
					: target?.payload.command
					? "Queue 中的命令不能直接编辑。"
					: "Queue 中找不到这条消息。",
			});
			return;
		}

		const next = updateQueuedPromptMessage(run.queue, id, message);
		if (!next) {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: "Queue 消息不能为空。",
			});
			return;
		}
		run.queue = next;
		const state = this.getRunQueueState();
		this.respond(webview, {
			type: "run.queue.update.response",
			requestId,
			ok: true,
			payload: { state },
		});
		this.postRunQueueState();
	}

	private handleRunQueueRemoveRequest(
		webview: vscode.Webview,
		requestId: string,
		id: string,
	): void {
		const run = this.currentRun;
		const target = run?.queue.find((item) => item.id === id);
		if (target?.delivery !== "queued") {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: "这条 Queue 消息已经交给 OpenCode，不能再移除。",
			});
			return;
		}
		const result = run ? removeQueuedPrompt(run.queue, id) : null;
		if (!run || !result) {
			this.respond(webview, {
				type: "webview.error",
				requestId,
				ok: false,
				error: "Queue 中找不到这条消息。",
			});
			return;
		}

		run.queue = result.queue;
		this.cleanupTempFiles(result.removed.payload.files);
		const state = this.getRunQueueState();
		this.respond(webview, {
			type: "run.queue.remove.response",
			requestId,
			ok: true,
			payload: { state },
		});
		this.postRunQueueState();
	}

	private getRunQueueState() {
		return toRunQueueState(this.currentRun?.queue ?? []);
	}

	private postRunQueueState(webview = this.runEventWebview): void {
		if (!webview) {
			return;
		}
		this.respond(webview, {
			type: "run.queue.state",
			requestId: `run-queue-${Date.now().toString(36)}`,
			ok: true,
			payload: this.getRunQueueState(),
		});
	}

	private async prependSessionHistoryToCurrentRun(
		requestId: string,
		sessionId: string,
	): Promise<void> {
		try {
			const rawMessages = await this.requestServeJson<unknown>(
				`/session/${encodeURIComponent(sessionId)}/message`,
			);
			const history = liveMessagesToTranscript(rawMessages);
			const run = this.currentRun;
			if (!run || run.requestId !== requestId) {
				return;
			}
			run.messageBaselineIds = new Set(
				Array.isArray(rawMessages) ? rawMessages.flatMap((message) =>
					isRecord(message) && isRecord(message.info) && typeof message.info.id === "string"
						? [message.info.id] : [],
				) : [],
			);
			const currentTurn = run.recoveryTranscript.slice(-2);
			run.recoveryTranscript = [...history, ...currentTurn];
			run.recoveryAssistantIndex = run.recoveryTranscript.length - 1;
			run.revision += 1;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			logWarn(`seed active run transcript failed: ${message}`);
			console.warn("[opencode-ui] seed active run transcript failed:", message);
		}
	}

	private async handleRunStopRequest(
		webview: vscode.Webview,
		requestId: string,
	): Promise<void> {
		const run = this.currentRun;
		const reservation = this.runStartReservation;
		const hadRun = Boolean(run || reservation);
		if (reservation) {
			reservation.controller.abort();
			this.runStartReservation = undefined;
			this.respond(webview, {
				type: "webview.error", requestId: reservation.requestId, ok: false,
				error: "Task startup was cancelled.",
			});
		}
		if (run) this.stopCurrentRun();
		if (run?.sessionId) {
			await this.abortServeSession(run.sessionId);
		}
		this.respond(webview, {
			type: "run.stop.response",
			requestId,
			ok: true,
			payload: { stopped: hadRun },
		});
	}

	private async abortServeSession(sessionId: string): Promise<void> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 5_000);
		try {
			await this.requestServeNoContent(
				`/session/${encodeURIComponent(sessionId)}/abort`,
				{
					method: "POST",
					signal: controller.signal,
				},
			);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			logWarn(`abort session ${sessionId} failed: ${message}`);
			console.warn("[opencode-ui] abort session failed:", message);
		} finally {
			clearTimeout(timer);
		}
	}

	private stopCurrentRun(): void {
		if (!this.currentRun) {
			return;
		}
		for (const queued of this.currentRun.queue ?? []) {
			this.cleanupTempFiles(queued.payload.files);
		}
		this.currentRun.queue = [];
		this.postRunQueueState();
		this.clearCurrentRunBlockerPoll(this.currentRun);
		this.currentRun.controller.abort();
		this.currentRun.eventAbort?.abort();
	}

	private clearCurrentRunBlockerPoll(run: {
		blockerPoll?: NodeJS.Timeout;
	}): void {
		if (!run.blockerPoll) {
			return;
		}
		clearInterval(run.blockerPoll);
		run.blockerPoll = undefined;
	}

	private clearCurrentRunForRequest(requestId: string): void {
		if (!this.currentRun || this.currentRun.requestId !== requestId) {
			return;
		}
		for (const queued of this.currentRun.queue ?? []) {
			this.cleanupTempFiles(queued.payload.files);
		}
		this.currentRun.queue = [];
		this.postRunQueueState();
		this.clearCurrentRunBlockerPoll(this.currentRun);
		this.currentRun = undefined;
	}

	private trackTempFile(filePath: string): void {
		const existing = this.tempFiles.get(filePath);
		if (existing) {
			clearTimeout(existing);
		}

		const timer = setTimeout(() => {
			this.cleanupTempFile(filePath);
		}, TEMPFILE_TTL_MS);
		this.tempFiles.set(filePath, timer);
	}

	private cleanupTempFiles(filePaths: string[] | undefined): void {
		for (const filePath of filePaths ?? []) {
			this.cleanupTempFile(filePath);
		}
	}

	private cleanupAllTempFiles(): void {
		for (const filePath of [...this.tempFiles.keys()]) {
			this.cleanupTempFile(filePath);
		}
	}

	private cleanupTempFile(filePath: string): void {
		const timer = this.tempFiles.get(filePath);
		if (!timer) {
			return;
		}

		clearTimeout(timer);
		this.tempFiles.delete(filePath);
		try {
			fs.rmSync(path.dirname(filePath), { recursive: true, force: true });
		} catch (error) {
			logWarn(`cleanup temp file failed: ${String(error)}`);
			console.warn("[opencode-ui] cleanup temp file failed:", error);
		}
	}

	private respondRunEvent(
		_webview: vscode.Webview,
		requestId: string,
		event: RunStreamEvent,
	): void {
		const run = this.currentRun;
		const isCurrentRun = run?.requestId === requestId;
		if (isCurrentRun && event.type === "turn.start") {
			const completedAt = event.created;
			const previousAssistant = run.recoveryTranscript[
				run.recoveryAssistantIndex
			];
			if (previousAssistant) {
				run.recoveryTranscript[run.recoveryAssistantIndex] = {
					...previousAssistant,
					completed: completedAt,
					finish: previousAssistant.finish ?? "stop",
				};
			}
			run.recoveryTranscript = [
				...run.recoveryTranscript,
				...event.prompts.map((prompt) => ({
					id: prompt.messageId,
					created: prompt.created,
					role: "user" as const,
					parts: [{ type: "text" as const, text: prompt.message }],
				})),
				{
					created: completedAt,
					role: "assistant",
					parts: [],
				},
			];
			run.recoveryAssistantIndex = run.recoveryTranscript.length - 1;
		}
		if (
			isCurrentRun &&
			(event.type === "part" ||
				event.type === "context.usage" ||
				event.type === "message.usage" ||
				event.type === "error")
		) {
			run.recoveryTranscript = applyRunEventToTranscript(
				run.recoveryTranscript,
				event,
				run.recoveryAssistantIndex,
			);
		}
		const revision = isCurrentRun ? ++run.revision : 0;
		if (isCurrentRun && event.type === "session" && run.planExecution) {
			this.recordPlanRun(run.planExecution.id, {
				requestId, sessionId: event.sessionId, startedAt: run.startedAt, outcome: "running",
			});
		}
		if (
			isCurrentRun &&
			(event.type === "done" ||
				event.type === "stopped" ||
				event.type === "error")
		) {
			this.captureTerminalRun(event);
		}

		const target = this.runEventWebview;
		if (!target) {
			return;
		}
		this.respond(target, {
			type: "run.event",
			requestId,
			ok: true,
			payload: { event, revision },
		});
	}

	private captureTerminalRun(
		event: Extract<RunStreamEvent, { type: "done" | "stopped" | "error" }>,
	): void {
		const snapshot = this.getActiveRunSnapshot();
		if (!snapshot) {
			return;
		}
		if (this.lastTerminalRun?.requestId === snapshot.requestId) {
			return;
		}
		const completedAt = Date.now();
		const transcript = snapshot.transcript.map((message, index) =>
			index === snapshot.assistantIndex
				? {
						...message,
						completed: completedAt,
						...(event.type === "done" && !message.finish
							? { finish: "stop" }
							: {}),
					}
				: message,
		);
		this.lastTerminalRun = {
			...snapshot,
			transcript,
			outcome:
				event.type === "done"
					? "done"
					: event.type === "stopped"
						? "stopped"
						: "failed",
			completedAt,
		};
		if (snapshot.planExecution) {
			this.recordPlanRun(snapshot.planExecution.id, {
				requestId: snapshot.requestId,
				startedAt: snapshot.startedAt,
				completedAt,
				outcome: this.lastTerminalRun.outcome,
				...(snapshot.sessionId ? { sessionId: snapshot.sessionId } : {}),
			});
		}
	}

	private async ensureSessionForPrompt(
		payload: {
			message: string;
			model: string;
			agent: string;
			sessionId?: string;
			title?: string;
		},
	): Promise<string> {
		if (payload.sessionId) {
			return payload.sessionId;
		}

		const created = await this.requestServeJson<{ id: string }>("/session", {
			method: "POST",
			body: JSON.stringify({
				title: resolveNewSessionTitle(payload),
			}),
		});
		return created.id;
	}

	private async consumeServeEvents(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		runtime: OpencodeServeEndpoint,
		signal: AbortSignal,
		streamState: ServeStreamState,
		onReady?: () => void,
	): Promise<"done" | "stopped" | Error> {
		const lifecycle = this.createRunLifecycleAdapter(webview, requestId);
		const streamController = new AbortController();
		const abortStream = () => streamController.abort();
		signal.addEventListener("abort", abortStream, { once: true });
		if (signal.aborted) abortStream();
		let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
		let connectionTimer: NodeJS.Timeout | undefined;
		let connectionTimedOut = false;
		try {
			const connectionTimeout = new Promise<never>((_resolve, reject) => {
				connectionTimer = setTimeout(() => {
					connectionTimedOut = true;
					streamController.abort();
					reject(new Error("连接 OpenCode 事件流超时，消息尚未发送。"));
				}, STREAM_CONNECTION_TIMEOUT_MS);
			});
			const stream = await Promise.race([
				this.serveClient.openEventStream(runtime, streamController.signal),
				connectionTimeout,
			]);
			clearTimeout(connectionTimer);
			reader = stream.getReader();
			onReady?.();
			const decoder = new TextDecoder();
			let buffer = "";
			let pendingRead = reader.read();
			let streamEnded = false;
			while (!signal.aborted) {
				const next = streamEnded
					? await delay(250, signal).then(() => ({ type: "poll" as const }))
					: await Promise.race([
						pendingRead.then(
							(result) => ({ type: "read" as const, result }),
							(error: unknown) => ({ type: "readError" as const, error }),
						),
						delay(250, signal).then(() => ({ type: "poll" as const })),
					]);
				if (next.type === "readError") {
					logWarn("serve event stream interrupted; recovering from native session state");
					streamEnded = true;
					continue;
				}
				if (next.type === "poll") {
					const completion = await this.recoverServeTurn(
						webview, requestId, sessionId, runtime, signal, streamState, lifecycle,
					);
					if (completion !== undefined) return completion;
					continue;
				}
				const { done, value } = next.result;
				if (done) {
					streamEnded = true;
					continue;
				}
				pendingRead = reader.read();
				buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
				let boundary = buffer.indexOf("\n\n");
				while (boundary >= 0) {
					const chunk = buffer.slice(0, boundary);
					buffer = buffer.slice(boundary + 2);
					boundary = buffer.indexOf("\n\n");
					const data = chunk.split("\n")
						.filter((line) => line.startsWith("data:"))
						.map((line) => line.slice(5).trim()).join("\n");
					if (!data) continue;
					let event: unknown;
					try { event = JSON.parse(data); } catch { continue; }
					const result = runtime.apiVersion === "v2"
						? dispatchV2ServeEvent(lifecycle, requestId, sessionId, event, streamState)
						: dispatchServeEvent(lifecycle, requestId, sessionId, event, streamState);
					if (result.error) return new EmittedRunError(result.error);
					if ("stopped" in result && result.stopped) return "stopped";
					if (result.done) {
						const completion = await this.recoverServeTurn(
							webview, requestId, sessionId, runtime, signal, streamState, lifecycle,
						);
						if (completion !== undefined) return completion;
					}
				}
			}
			return "stopped";
		} catch (error) {
			if (signal.aborted) return "stopped";
			if (connectionTimedOut) return new Error("连接 OpenCode 事件流超时，消息尚未发送。");
			return error instanceof Error ? error : new Error(String(error));
		} finally {
			clearTimeout(connectionTimer);
			signal.removeEventListener("abort", abortStream);
			streamController.abort();
			await reader?.cancel().catch(() => undefined);
		}
	}

	private async recoverServeTurn(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		runtime: OpencodeServeEndpoint,
		signal: AbortSignal,
		streamState: ServeStreamState,
		lifecycle: RunLifecycleAdapter,
	): Promise<"done" | "stopped" | Error | undefined> {
		if (!lifecycle.isCurrentRun(requestId) || signal.aborted) return "stopped";
		if (!streamState.turnArmed) return undefined;
		try {
			const statuses = await this.requestServeJson<unknown>("/session/status", { signal });
			if (!isSessionIdleStatus(statuses, sessionId)) return undefined;
			await pollServeBlockers(lifecycle, requestId, sessionId, streamState);
			if (!streamState.blockerPollHealthy || hasPendingServeBlockers(streamState)) return undefined;
			let messages: unknown;
			if (runtime.apiVersion === "v2" || this.currentRun?.queue.length) {
				messages = await this.requestServeJson<unknown>(
					`/session/${encodeURIComponent(sessionId)}/message`, { signal },
				);
				await this.reconcileQueuedAssistantBoundary(webview, requestId, sessionId, messages);
			}
			const run = this.currentRun;
			if (!run || run.requestId !== requestId || signal.aborted) return "stopped";
			if (run.queue.length > 0) {
				this.scheduleQueuedPromptDelivery(webview, requestId);
				return undefined;
			}
			if (runtime.apiVersion === "v2") {
				const terminal = recoverV2TurnTerminal(messages, streamState.baselineMessageIds);
				if (!terminal) return undefined;
				const transcript = liveMessagesToTranscript(messages);
				run.recoveryTranscript = transcript;
				let assistantIndex = transcript.length - 1;
				while (assistantIndex >= 0 && transcript[assistantIndex].role !== "assistant") assistantIndex -= 1;
				run.recoveryAssistantIndex = assistantIndex;
				run.revision += 1;
				this.postRunSnapshot(webview);
				if (terminal.outcome === "failed") return new Error(terminal.error || "运行失败。");
				return terminal.outcome === "interrupted" ? "stopped" : "done";
			}
			return canCompleteServeStreamTurn(streamState) ? "done" : undefined;
		} catch {
			return signal.aborted ? "stopped" : undefined;
		}
	}

	private startBlockerPoll(
		webview: vscode.Webview,
		requestId: string,
		sessionId: string,
		streamState: ServeStreamState,
	): NodeJS.Timeout {
		const lifecycle = this.createRunLifecycleAdapter(webview, requestId);
		let inFlight = false;
		const poll = async () => {
			if (inFlight || this.currentRun?.requestId !== requestId) {
				return;
			}
			inFlight = true;
			try {
				await pollServeBlockers(lifecycle, requestId, sessionId, streamState);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				logWarn(`poll serve blockers failed: ${message}`);
				console.warn("[opencode-ui] poll serve blockers failed:", message);
			} finally {
				inFlight = false;
			}
		};

		void poll();
		const timer = setInterval(() => {
			void poll();
		}, BLOCKER_POLL_INTERVAL_MS);
		timer.unref?.();
		return timer;
	}

	private createRunLifecycleAdapter(
		webview: vscode.Webview,
		requestId: string,
	): RunLifecycleAdapter {
		return {
			isCurrentRun: (candidateRequestId) =>
				this.currentRun?.requestId === candidateRequestId,
			emit: (event) => {
				if (this.currentRun?.requestId === requestId) {
					this.currentRun.inlineDiffRun?.observe(event);
				}
				this.respondRunEvent(webview, requestId, event);
			},
			onUserMessage: (message) => {
				this.observeQueuedUserMessage(webview, requestId, message);
			},
			onAssistantMessage: (message) => {
				this.observeQueuedAssistantMessage(webview, requestId, message);
			},
			acceptBlockerSession: (
				candidateRequestId,
				sessionId,
				blockerSessionId,
				streamState,
			) => {
				if (!blockerSessionId || !streamState) {
					return false;
				}
				return (
					this.currentRun?.requestId === candidateRequestId &&
					this.currentRun.sessionId === sessionId &&
					isRunBlockerSession(sessionId, blockerSessionId, streamState)
				);
			},
			setPendingPermission: (event) => {
				if (this.currentRun?.requestId === requestId) {
					this.currentRun.pendingPermission = event;
					this.currentRun.revision += 1;
					if (!event) {
						this.postRunSnapshot(webview);
						this.scheduleQueuedPromptDelivery(webview, requestId);
					}
				}
			},
			setPendingQuestion: (event) => {
				if (this.currentRun?.requestId === requestId) {
					this.currentRun.pendingQuestion = event;
					this.currentRun.revision += 1;
					if (!event) {
						this.postRunSnapshot(webview);
						this.scheduleQueuedPromptDelivery(webview, requestId);
					}
				}
			},
			requestServeJson: (pathname) => this.requestServeJson(pathname),
		};
	}

	private async computeUndoPayload(
		sessionId: string,
	): Promise<{ messageId: string; composerText: string } | null> {
		const [cachedExport, sessionInfo] = await Promise.all([
			this.sessionHistory.getExportData(sessionId),
			this.getSessionInfoForRead(sessionId),
		]);
		return this.sessionHistory.computeUndoPayload(
			cachedExport,
			sessionInfo.revert?.messageID,
		);
	}

	private async computeRevertPayload(
		sessionId: string,
		messageId: string,
	): Promise<{ messageId: string; composerText: string }> {
		const cachedExport = await this.sessionHistory.getExportData(sessionId);
		return this.sessionHistory.computeRevertPayload(cachedExport, messageId);
	}

	private async computeForkBoundaryMessageId(
		sessionId: string,
		messageId: string,
	): Promise<string | undefined> {
		const cachedExport = await this.sessionHistory.getExportData(sessionId);
		return this.sessionHistory.computeForkBoundaryMessageId(cachedExport, messageId);
	}

	private async computeRedoComposerText(
		sessionId: string,
	): Promise<string | undefined> {
		const cachedExport = await this.sessionHistory.getExportData(sessionId);
		return this.sessionHistory.computeRedoComposerText(cachedExport);
	}

	private async exportSessionWithFallback(sessionId: string): Promise<string> {
		if (await this.isV2Runtime()) {
			const payload = await this.requestServeJson<unknown>(
				`/session/${encodeURIComponent(sessionId)}/export`,
			);
			return JSON.stringify(payload);
		}
		const cwd = this.getDefaultCwd();
		if (cwd) {
			try {
				return await exportSessionToJsonText(sessionId, {
					cwd,
					timeoutMs: 120_000,
				});
			} catch (error) {
				if (!isSessionNotFoundError(error)) {
					throw error;
				}
			}
		}

		return exportSessionToJsonText(sessionId, {
			timeoutMs: 120_000,
		});
	}

	private async getSessionMessagesForRead(
		sessionId: string,
		signal: AbortSignal,
	): Promise<unknown> {
		try {
			return await this.requestServeJson<unknown>(
				`/session/${encodeURIComponent(sessionId)}/message`,
				{ signal },
			);
		} catch (error) {
			if (!isSessionNotFoundError(error)) {
				throw error;
			}
		}

		return this.requestServeJson<unknown>(
			`/session/${encodeURIComponent(sessionId)}/message`,
			{ includeCwd: false, signal },
		);
	}

	private async getSessionInfoForRead(
		sessionId: string,
		signal?: AbortSignal,
	): Promise<SessionInfoResponse> {
		try {
			return await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}`,
				{ signal },
			);
		} catch (error) {
			if (!isSessionNotFoundError(error)) {
				throw error;
			}
		}

		try {
			return await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}`,
				{ includeCwd: false, signal },
			);
		} catch (error) {
			if (!isSessionNotFoundError(error)) {
				throw error;
			}
		}

		return {};
	}

	private async getSessionInfoForMutation(
		sessionId: string,
	): Promise<SessionInfoResponse> {
		try {
			return await this.requestServeJson<SessionInfoResponse>(
				`/session/${encodeURIComponent(sessionId)}`,
			);
		} catch (error) {
			if (!isSessionNotFoundError(error)) {
				throw error;
			}
		}

		return this.requestServeJson<SessionInfoResponse>(
			`/session/${encodeURIComponent(sessionId)}`,
			{ includeCwd: false },
		);
	}

	private invalidateSessionExportCache(sessionId: string | undefined): void {
		if (!sessionId) {
			return;
		}
		this.sessionHistory.invalidate(sessionId);
		this.sessionSearch.invalidateSession(sessionId);
	}

	private async getModelsPayload(
		providerId?: string,
		forceRefresh = false,
	): Promise<ModelSummary[]> {
		const allModels = await this.getAllModelsPayload(forceRefresh);
		const filtered = providerId
			? allModels.filter((entry) => entry.providerID === providerId)
			: allModels;
		return filtered.map((entry) => {
			const summary: ModelSummary = { name: entry.name };
			if (entry.variants && entry.variants.length > 0) {
				summary.variants = entry.variants;
			}
			if (entry.supportsThinking) {
				summary.supportsThinking = true;
			}
			if (entry.contextWindow) {
				summary.contextWindow = entry.contextWindow;
			}
			return summary;
		});
	}

	private async getAllModelsPayload(
		forceRefresh = false,
	): Promise<CachedModelEntry[]> {
		const cacheKey = "all";
		if (forceRefresh) {
			this.modelsCache.delete(cacheKey);
		}

		if (!forceRefresh) {
			const cached = this.modelsCache.get(cacheKey);
			if (cached && Date.now() - cached.loadedAt < MODELS_CACHE_TTL_MS) {
				return cached.models;
			}
		}

		const inFlight = this.modelsInFlight.get(cacheKey);
		if (inFlight) {
			return inFlight;
		}

		const task = (async (): Promise<CachedModelEntry[]> => {
			const models = (await this.isV2Runtime())
					? readCachedModelEntries(
							await this.requestServeJson<unknown>("/model"),
						)
				: await this.getVerboseModelsPayload().catch(
						async (error) => {
							const message =
								error instanceof Error ? error.message : String(error);
							logWarn(
								`models --verbose failed, falling back to models: ${message}`,
							);
							const result = await modelsList({ cwd: this.getDefaultCwd() });
							return parseModelsList(result.stdout).map((entry) => ({
								name: entry.modelName,
								providerID: entry.providerID,
							}));
						},
					);
			this.modelsCache.set(cacheKey, {
				loadedAt: Date.now(),
				models,
			});
			return models;
		})();

		this.modelsInFlight.set(cacheKey, task);
		try {
			return await task;
		} finally {
			if (this.modelsInFlight.get(cacheKey) === task) {
				this.modelsInFlight.delete(cacheKey);
			}
		}
	}

	private async getVerboseModelsPayload(): Promise<CachedModelEntry[]> {
		const result = await modelsVerbose({ cwd: this.getDefaultCwd() });
		const configuredModels = this.readConfiguredModelMetadata();
		return parseModelsVerbose(result.stdout)
			.map((entry) => {
				const split = splitModel(entry.modelName);
				const discovered = extractModelDefinitionMetadata(entry.json);
				const configured = configuredModels.get(entry.modelName);
				return {
					name: entry.modelName,
					providerID: split?.providerID ?? "",
					variants: configured?.variants ?? discovered.variants,
					supportsThinking: hasModelThinkingCapability(entry.json),
					contextWindow:
						configured?.contextWindow ?? discovered.contextWindow,
				};
			})
			.filter((entry) => entry.providerID.length > 0);
	}

	private async requestServeJson<T>(
		pathname: string,
		init?: OpencodeServeRequestOptions,
	): Promise<T> {
		return this.serveClient.requestJson<T>(pathname, {
			endpoint: init?.endpoint,
			cwd: init?.cwd,
			method: init?.method ?? "GET",
			body: init?.body,
			includeCwd: init?.includeCwd ?? true,
			signal: init?.signal,
			forceRefresh: init?.forceRefresh,
		});
	}

	private async isV2Runtime(cwd = this.getDefaultCwd()): Promise<boolean> {
		return this.serveClient.isV2(cwd);
	}

	private async reloadServeConfiguration(): Promise<void> {
		if (await this.isV2Runtime()) {
			await this.requestServeNoContent("/config/reload", {
				method: "POST",
			});
			return;
		}
		await restartServeForConfigChange(this.getDefaultCwd());
	}

	private readConfiguredProviderLabels(): Map<string, string> {
		try {
			const configPath = resolveOpencodeConfigPath();
			const raw = fs.readFileSync(configPath, "utf8");
			return extractConfiguredProviderLabels(JSON.parse(raw));
		} catch {
			return new Map<string, string>();
		}
	}

	private readConfiguredModelMetadata() {
		try {
			const configPath = resolveOpencodeConfigPath();
			const raw = fs.readFileSync(configPath, "utf8");
			return extractConfiguredModelMetadata(JSON.parse(raw));
		} catch {
			return new Map();
		}
	}

	private async requestServeNoContent(
		pathname: string,
		init?: OpencodeServeRequestOptions,
	): Promise<void> {
		return this.serveClient.requestNoContent(pathname, {
			endpoint: init?.endpoint,
			cwd: init?.cwd,
			method: init?.method ?? "POST",
			body: init?.body,
			includeCwd: init?.includeCwd ?? true,
			signal: init?.signal,
		});
	}

	private getHtml(webview: vscode.Webview): string {
		if (!this.isSupportedHost()) {
			return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OpenCode UI</title>
</head>
<body>
  <h3>OpenCode UI</h3>
  <p>当前环境暂不支持。请在 Windows 本机或 VS Code Remote-WSL 会话中使用。</p>
</body>
</html>`;
		}

		try {
			const nonce = this.getNonce();
			const mediaDir = vscode.Uri.joinPath(this.extensionUri, "media");
			const mediaDirPath = mediaDir.fsPath;
			const indexHtmlPath = path.join(mediaDirPath, "index.html");
			const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");

			const baseUri = webview.asWebviewUri(mediaDir).toString();
			const csp = [
				"default-src 'none'",
				`script-src 'nonce-${nonce}'`,
				`style-src ${webview.cspSource}`,
				`img-src ${webview.cspSource} data: blob:`,
			].join("; ");

			return indexHtml
				.replace(
					/<head>/i,
					`<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}">\n    <base href="${baseUri}/" />`,
				)
				.replace(/<script\b([^>]*)>/gi, (_match, attrs: string) => {
					if (/\snonce\s*=/.test(attrs)) {
						return `<script${attrs}>`;
					}
					return `<script nonce="${nonce}"${attrs}>`;
				})
				.replace(
					/(src|href)="\/([^\"]+)"/g,
					(_match, attr: string, assetPath: string) => {
						const assetUri = webview.asWebviewUri(
							vscode.Uri.joinPath(this.extensionUri, "media", assetPath),
						);
						return `${attr}="${assetUri}"`;
					},
				);
		} catch {
			return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OpenCode UI</title>
</head>
<body>
  <h3>OpenCode UI</h3>
  <p>未找到构建产物，请先执行 npm run build。</p>
</body>
</html>`;
		}
	}
}
