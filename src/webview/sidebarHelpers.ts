import * as path from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import type { InlineDiffController, InlineDiffSnapshot } from '../inlineDiff'
import type { SessionListItem } from '../bridge/parsers'
import type {
  ComposerCommandSummary,
  ComposerMcpServerSummary,
  ComposerSkillSummary,
  HostKind,
  TranscriptMessage,
  WorkspaceResourceSummary
} from '../shared/protocol'

const TEMPFILE_MAX_BYTES = 10 * 1024 * 1024
const TEMPFILE_MAX_BASE64_CHARS = Math.ceil(TEMPFILE_MAX_BYTES / 3) * 4 + 4
export function createInactiveInlineDiffController(): InlineDiffController {
	const snapshot: InlineDiffSnapshot = {
		revision: 0,
		activeRun: false,
		files: [],
	};
	return {
		onDidChange: () => ({ dispose: () => undefined }),
		beginRun: () => ({
			observe: () => undefined,
			finish: async () => undefined,
		}),
		open: async () => ({
			ok: false,
			code: "REVIEW_UNAVAILABLE",
			message: "Inline Diff is not active in this host.",
			snapshot,
		}),
		resolve: async () => ({
			ok: false,
			code: "REVIEW_UNAVAILABLE",
			message: "Inline Diff is not active in this host.",
			snapshot,
		}),
		dismiss: () => undefined,
		invalidateAll: () => undefined,
		getSnapshot: () => snapshot,
		dispose: () => undefined,
	};
}

export function planPathKey(value: string): string {
	const normalized = value ? path.normalize(value) : "";
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export type SessionInfoResponse = {
	id?: string;
	title?: string;
	directory?: string;
	time?: {
		created?: number;
		updated?: number;
	};
	revert?: {
		messageID?: string;
		partID?: string;
	} | null;
};

export type ExportMessageRecord = { info: unknown; parts: unknown[] };

export type TimelineItem = ReturnType<typeof buildTimelineItems>[number];

export type CachedSessionSearchMessages = {
	updated: string;
	records: ExportMessageRecord[];
	transcript: TranscriptMessage[];
};

export type CachedModelsPayload = {
	loadedAt: number;
	models: CachedModelEntry[];
};

export type CachedModelEntry = {
	name: string;
	providerID: string;
	variants?: string[];
	supportsThinking?: boolean;
	contextWindow?: number;
};

export function applyRevertToExportMessages(
	messages: Array<{ info: unknown; parts: unknown[] }>,
	revert: { messageID?: string; partID?: string } | undefined,
) {
	const revertMessageId =
		typeof revert?.messageID === "string" ? revert.messageID : undefined;
	if (!revertMessageId) {
		return messages;
	}

	const revertPartId =
		typeof revert?.partID === "string" ? revert.partID : undefined;
	const next: Array<{ info: unknown; parts: unknown[] }> = [];

	for (const message of messages) {
		const info = isRecord(message.info) ? message.info : undefined;
		const messageId = typeof info?.id === "string" ? info.id : undefined;
		if (!messageId) {
			next.push(message);
			continue;
		}

		if (messageId < revertMessageId) {
			next.push(message);
			continue;
		}

		if (messageId > revertMessageId) {
			break;
		}

		if (!revertPartId) {
			break;
		}

		const keptParts: unknown[] = [];
		for (const part of message.parts) {
			const partRecord = isRecord(part) ? part : undefined;
			const partId =
				typeof partRecord?.id === "string" ? partRecord.id : undefined;
			if (partId === revertPartId) {
				break;
			}
			keptParts.push(part);
		}

		next.push({
			info: message.info,
			parts: keptParts,
		});
		break;
	}

	return next;
}

export function parseSessionMessageRecords(value: unknown): ExportMessageRecord[] {
	if (!Array.isArray(value)) {
		throw new Error("OpenCode session messages must be an array.");
	}

	return value.map((message, index) => {
		if (!isRecord(message) || !Array.isArray(message.parts)) {
			throw new Error(`OpenCode session messages[${String(index)}] must include a parts array.`);
		}
		return { info: message.info, parts: message.parts };
	});
}

export function readSessionListItem(value: unknown): SessionListItem[] {
	if (!isRecord(value)) {
		return [];
	}
	if (
		typeof value.id !== "string" ||
		typeof value.title !== "string" ||
		typeof value.updated !== "string" ||
		typeof value.created !== "string" ||
		typeof value.projectId !== "string" ||
		typeof value.directory !== "string"
	) {
		return [];
	}
	if (typeof value.parentID === "string" && value.parentID.length > 0) {
		return [];
	}
	return [
		{
			id: value.id,
			title: value.title,
			updated: value.updated,
			created: value.created,
			projectId: value.projectId,
			directory: value.directory,
		},
	];
}

export function readCachedModelEntry(value: unknown): CachedModelEntry[] {
	if (!isRecord(value)) {
		return [];
	}
	if (
		typeof value.name !== "string" ||
		typeof value.providerID !== "string" ||
		value.providerID.trim().length === 0
	) {
		return [];
	}
	const variants = Array.isArray(value.variants)
		? value.variants.filter(
				(item): item is string => typeof item === "string",
			)
		: undefined;
	return [
		{
			name: value.name,
			providerID: value.providerID,
			...(variants && variants.length > 0 ? { variants } : {}),
			...(value.supportsThinking === true
				? { supportsThinking: true }
				: {}),
			...(typeof value.contextWindow === "number" &&
			Number.isFinite(value.contextWindow)
				? { contextWindow: value.contextWindow }
				: {}),
		},
	];
}

export function readCachedModelEntries(value: unknown): CachedModelEntry[] {
	return Array.isArray(value) ? value.flatMap(readCachedModelEntry) : [];
}

export function buildTimelineItems(payload: {
	messages: Array<{ info: unknown; parts: unknown[] }>;
}) {
	const items: Array<{
		messageId: string;
		created: number;
		text: string;
		assistantText: string;
		toolCount: number;
		reasoningCount: number;
		stepCount: number;
	}> = [];

	let pendingUser: { messageId: string; created: number; text: string } | null =
		null;

	for (const message of payload.messages) {
		const info = isRecord(message.info) ? message.info : undefined;
		const role = typeof info?.role === "string" ? info.role : undefined;
		const messageId = typeof info?.id === "string" ? info.id : undefined;
		const created = getCreatedTime(info);

		if (role === "user" && messageId) {
			pendingUser = {
				messageId,
				created,
				text: extractUserText(message.parts),
			};
			continue;
		}

		if (role === "assistant" && pendingUser) {
			items.push({
				messageId: pendingUser.messageId,
				created: pendingUser.created,
				text: pendingUser.text,
				assistantText: extractAssistantText(message.parts),
				toolCount: countPartsByType(message.parts, "tool"),
				reasoningCount: countPartsByType(message.parts, "reasoning"),
				stepCount: countStepParts(message.parts),
			});
			pendingUser = null;
		}
	}

	if (pendingUser) {
		items.push({
			messageId: pendingUser.messageId,
			created: pendingUser.created,
			text: pendingUser.text,
			assistantText: "",
			toolCount: 0,
			reasoningCount: 0,
			stepCount: 0,
		});
	}

	return items;
}

export function collectUserTimelineTargetsFromItems(items: TimelineItem[]) {
	return items
		.filter((item) => item.messageId.trim().length > 0)
		.map((item) => ({
			messageId: item.messageId,
			text: item.text,
		}));
}

export function hasAssistantTextInExportMessages(
	messages: ExportMessageRecord[],
): boolean {
	for (const message of messages) {
		const info = isRecord(message.info) ? message.info : undefined;
		if (info?.role !== "assistant") {
			continue;
		}
		if (extractAssistantText(message.parts).length > 0) {
			return true;
		}
	}
	return false;
}

export function extractUserText(parts: unknown[]): string {
	const chunks: string[] = [];
	for (const part of parts) {
		if (!isRecord(part)) {
			continue;
		}
		if (part.type === "text" && typeof part.text === "string") {
			const text = part.synthetic === true ? "" : part.text.trim();
			if (text) {
				chunks.push(text);
			}
		}
	}
	return chunks.join("\n\n").trim();
}

export function extractAssistantText(parts: unknown[]): string {
	const chunks: string[] = [];
	for (const part of parts) {
		if (!isRecord(part)) {
			continue;
		}
		if (part.type === "text" && typeof part.text === "string") {
			const text = part.text.trim();
			if (text) {
				chunks.push(text);
			}
		}
	}
	return chunks.join("\n\n").trim();
}

export function countPartsByType(parts: unknown[], type: string): number {
	let count = 0;
	for (const part of parts) {
		if (isRecord(part) && part.type === type) {
			count += 1;
		}
	}
	return count;
}

export function countStepParts(parts: unknown[]): number {
	let count = 0;
	for (const part of parts) {
		if (!isRecord(part)) {
			continue;
		}
		if (part.type === "step-start" || part.type === "step-finish") {
			count += 1;
		}
	}
	return count;
}

export function getCreatedTime(info: Record<string, unknown> | undefined): number {
	const time = isRecord(info?.time) ? info.time : undefined;
	return typeof time?.created === "number" ? time.created : 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function splitModel(
	model: string,
): { providerID: string; modelID: string } | undefined {
	const slash = model.indexOf("/");
	if (slash <= 0 || slash >= model.length - 1) {
		return undefined;
	}
	return {
		providerID: model.slice(0, slash),
		modelID: model.slice(slash + 1),
	};
}

export function hasModelThinkingCapability(json: unknown): boolean {
	if (!isRecord(json) || !isRecord(json.capabilities)) {
		return false;
	}

	return json.capabilities.reasoning === true;
}

export function normalizeComposerCommands(value: unknown): ComposerCommandSummary[] {
	if (!Array.isArray(value)) {
		return [];
	}

	return value.flatMap((entry): ComposerCommandSummary[] => {
		if (!isRecord(entry) || typeof entry.name !== "string") {
			return [];
		}
		const name = entry.name.replace(/^\/+/, "").trim();
		if (!name) {
			return [];
		}
		const source = ["command", "mcp", "skill"].includes(String(entry.source))
			? (entry.source as ComposerCommandSummary["source"])
			: undefined;
		return [
			{
				name,
				description:
					typeof entry.description === "string"
						? entry.description.trim() || undefined
						: undefined,
				source,
				hints: Array.isArray(entry.hints)
					? entry.hints.filter(
							(hint): hint is string => typeof hint === "string",
						)
					: [],
			},
		];
	});
}

export function normalizeComposerSkills(value: unknown): ComposerSkillSummary[] {
	if (!Array.isArray(value)) {
		return [];
	}

	return value.flatMap((entry): ComposerSkillSummary[] => {
		if (!isRecord(entry) || typeof entry.name !== "string") {
			return [];
		}
		const name = entry.name.trim();
		if (!name) {
			return [];
		}
		const location = typeof entry.location === "string" ? entry.location.trim() : "";
		return [
			{
				name,
				description:
					typeof entry.description === "string"
						? entry.description.trim() || undefined
						: undefined,
				...(location && !location.includes("\0")
					&& (path.isAbsolute(location) || path.win32.isAbsolute(location) || path.posix.isAbsolute(location))
					? { location }
					: {}),
			},
		];
	});
}

export function normalizeComposerMcpServers(
	value: unknown,
): ComposerMcpServerSummary[] {
	if (!isRecord(value)) {
		return [];
	}

	return Object.entries(value).map(([name, entry]) => {
		const record = isRecord(entry) ? entry : undefined;
		const status =
			(typeof record?.status === "string" && record.status) ||
			(typeof record?.type === "string" && record.type) ||
			(typeof entry === "string" && entry) ||
			"unknown";
		const normalizedStatus = status.trim().toLowerCase();
		const error =
			typeof record?.error === "string"
				? record.error.trim() || undefined
				: undefined;
		return {
			name,
			status,
			enabled: ["connected", "ready", "active"].includes(normalizedStatus),
			...(error ? { error } : {}),
		};
	});
}

export function uniqueWorkspaceResources(
	resources: WorkspaceResourceSummary[],
): WorkspaceResourceSummary[] {
	const seen = new Set<string>();
	return resources.filter((resource) => {
		const key = `${resource.kind}:${resource.absolutePath}`;
		if (seen.has(key)) {
			return false;
		}
		seen.add(key);
		return true;
	});
}

export function scoreWorkspaceResource(
	resource: WorkspaceResourceSummary,
	query: string,
): number {
	const normalizedQuery = query.trim().replace(/\\/g, "/").toLowerCase();
	const candidate = resource.path.toLowerCase();
	const basename = candidate.replace(/\/$/, "").split("/").pop() ?? candidate;
	if (!normalizedQuery) {
		return resource.kind === "folder" ? 10 : 20;
	}
	if (candidate === normalizedQuery || basename === normalizedQuery) {
		return 0;
	}
	if (basename.startsWith(normalizedQuery)) {
		return 10 + basename.length / 1000;
	}
	if (candidate.startsWith(normalizedQuery)) {
		return 20 + candidate.length / 1000;
	}
	const includesAt = candidate.indexOf(normalizedQuery);
	if (includesAt >= 0) {
		return 30 + includesAt + candidate.length / 1000;
	}

	let queryIndex = 0;
	for (const character of candidate) {
		if (character === normalizedQuery[queryIndex]) {
			queryIndex += 1;
			if (queryIndex === normalizedQuery.length) {
				return 50 + candidate.length / 1000;
			}
		}
	}
	return Number.POSITIVE_INFINITY;
}

export function isBareWorkspaceFilename(value: string): boolean {
	return value.length > 0
		&& !/[\\/]/.test(value)
		&& !path.isAbsolute(value)
		&& !path.win32.isAbsolute(value)
		&& !path.posix.isAbsolute(value);
}

export function escapeGlobSegment(value: string): string {
	return value.replace(/[*?\[\]{}]/g, (character) => {
		if (character === "[") {
			return "[[]";
		}
		if (character === "]") {
			return "[]]";
		}
		return `[${character}]`;
	});
}

export function buildWorkspaceSearchGlobs(query: string): string[] {
	const literal = query
		.trim()
		.replace(/\\/g, "/")
		.replace(/[*?\[\]{}]/g, "")
		.replace(/^\/+|\/+$/g, "");
	if (!literal) {
		return ["**/*"];
	}

	return [
		"**/*",
		`**/*${literal}*`,
		`**/*${literal}*/**/*`,
	];
}

export function uniqueProviderIds(providerIds: Iterable<string>): string[] {
	const seen = new Set<string>();
	const ordered: string[] = [];

	for (const providerID of providerIds) {
		const normalized = providerID.trim();
		if (!normalized || seen.has(normalized)) {
			continue;
		}
		seen.add(normalized);
		ordered.push(normalized);
	}

	return ordered;
}

export function resolveOpencodeConfigPath(
	env: NodeJS.ProcessEnv = process.env,
): string {
	const configured = env.OPENCODE_CONFIG?.trim();
	if (configured) {
		return configured;
	}

	const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
	if (xdgConfigHome) {
		return path.join(xdgConfigHome, "opencode", "opencode.json");
	}

	return path.join(homedir(), ".config", "opencode", "opencode.json");
}

export function isSessionNotFoundError(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}

	const message = error.message.toLowerCase();
	return (
		message.includes("session not found") || message.includes("notfounderror")
	);
}

export function buildPromptParts(
	message: string,
	files?: string[],
	hostKind: HostKind = "wsl",
) {
	const parts: Array<Record<string, unknown>> = [];
	for (const filePath of files ?? []) {
		const absolutePath = normalizePromptFilePath(filePath, hostKind);
		parts.push({
			type: "file",
			url: buildPromptFileUrl(absolutePath, hostKind),
			filename: getPromptFileName(absolutePath, hostKind),
			mime: inferPromptFileMime(absolutePath),
		});
	}
	parts.push({ type: "text", text: message });
	return parts;
}

export function normalizePromptFilePath(
	filePath: string,
	hostKind: HostKind = "wsl",
): string {
	const trimmed = filePath.trim();
	if (!trimmed) {
		throw new Error("文件路径为空。");
	}

	if (hostKind === "local-windows") {
		return path.win32.resolve(trimmed);
	}

	const wslMatch = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+\\(.+)$/i.exec(trimmed);
	if (hostKind === "wsl" && wslMatch?.[1]) {
		return `/${wslMatch[1].replace(/\\/g, "/")}`;
	}

	if (isWindowsDrivePath(trimmed) || isWindowsUncPath(trimmed)) {
		throw new Error(
			"当前宿主无法直接读取 Windows 路径，请选择该宿主文件系统内的文件。",
		);
	}

	return path.posix.resolve(trimmed);
}

function buildPromptFileUrl(filePath: string, hostKind: HostKind): string {
	if (hostKind === "local-windows") {
		return windowsPathToFileUrl(filePath);
	}

	return posixPathToFileUrl(filePath);
}

function getPromptFileName(filePath: string, hostKind: HostKind): string {
	return hostKind === "local-windows"
		? path.win32.basename(filePath)
		: path.posix.basename(filePath);
}

function windowsPathToFileUrl(filePath: string): string {
	const normalized = path.win32.resolve(filePath);
	const uncMatch = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/u.exec(normalized);
	if (uncMatch) {
		const [, server, share, rest] = uncMatch;
		const segments = [
			share,
			...(rest ? rest.split(/\\+/u).filter(Boolean) : []),
		].map(encodeURIComponent);
		return `file://${encodeURIComponent(server)}/${segments.join("/")}`;
	}

	const driveMatch = /^([A-Za-z]):\\?(.*)$/u.exec(normalized);
	if (driveMatch) {
		const [, drive, rest] = driveMatch;
		const segments = rest.split(/\\+/u).filter(Boolean).map(encodeURIComponent);
		return `file:///${drive.toUpperCase()}:/${segments.join("/")}`;
	}

	return pathToFileURL(normalized).toString();
}

function posixPathToFileUrl(filePath: string): string {
	const normalized = path.posix.resolve(filePath);
	const segments = normalized.split("/").map(encodeURIComponent);
	return `file://${segments.join("/")}`;
}

function isWindowsDrivePath(filePath: string): boolean {
	return /^[A-Za-z]:[\\/]/u.test(filePath);
}

function isWindowsUncPath(filePath: string): boolean {
	return /^\\\\/u.test(filePath);
}

export function decodeTempfileImage(bytesBase64: string): Buffer {
	const normalized = bytesBase64.replace(/\s+/g, "");
	if (normalized.length === 0) {
		throw new Error("图片内容为空。");
	}
	if (normalized.length > TEMPFILE_MAX_BASE64_CHARS) {
		throw new Error(
			`图片过大，最大支持 ${String(Math.floor(TEMPFILE_MAX_BYTES / 1024 / 1024))}MB。`,
		);
	}
	if (
		!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) ||
		normalized.length % 4 === 1
	) {
		throw new Error("图片内容不是有效的 base64。");
	}

	const bytes = Buffer.from(normalized, "base64");
	if (bytes.length === 0) {
		throw new Error("图片内容为空。");
	}
	if (bytes.length > TEMPFILE_MAX_BYTES) {
		throw new Error(
			`图片过大，最大支持 ${String(Math.floor(TEMPFILE_MAX_BYTES / 1024 / 1024))}MB。`,
		);
	}
	return bytes;
}

export function detectImageMimeType(bytes: Buffer): string | null {
	if (
		bytes.length >= 8 &&
		bytes
			.subarray(0, 8)
			.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
	) {
		return "image/png";
	}
	if (
		bytes.length >= 3 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xd8 &&
		bytes[2] === 0xff
	) {
		return "image/jpeg";
	}
	if (
		bytes.length >= 6 &&
		(bytes.subarray(0, 6).toString("ascii") === "GIF87a" ||
			bytes.subarray(0, 6).toString("ascii") === "GIF89a")
	) {
		return "image/gif";
	}
	if (
		bytes.length >= 12 &&
		bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
		bytes.subarray(8, 12).toString("ascii") === "WEBP"
	) {
		return "image/webp";
	}
	return null;
}

export function isCompatibleImageMime(
	declaredMime: string | undefined,
	detectedMime: string,
): boolean {
	if (!declaredMime || declaredMime.trim().length === 0) {
		return true;
	}
	const normalized = declaredMime.trim().toLowerCase();
	if (normalized === detectedMime) {
		return true;
	}
	return normalized === "image/jpg" && detectedMime === "image/jpeg";
}

export function sanitizeTempfileName(fileName: string, mimeType: string): string {
	const extension = extensionForImageMime(mimeType);
	const rawBaseName = path.basename(fileName || `pasted-image${extension}`);
	const withoutExtension = rawBaseName.replace(/\.[^.]*$/u, "");
	const safeStem =
		withoutExtension
			.replace(/[^A-Za-z0-9._-]+/g, "-")
			.replace(/^[.-]+/g, "")
			.slice(0, 80) || "pasted-image";
	return `${safeStem}${extension}`;
}

function extensionForImageMime(mimeType: string): string {
	switch (mimeType) {
		case "image/png":
			return ".png";
		case "image/jpeg":
			return ".jpg";
		case "image/gif":
			return ".gif";
		case "image/webp":
			return ".webp";
		default:
			return ".bin";
	}
}

function inferPromptFileMime(filePath: string): string {
	const ext = path.extname(filePath).toLowerCase();
	switch (ext) {
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".gif":
			return "image/gif";
		case ".webp":
			return "image/webp";
		default:
			return "text/plain";
	}
}
