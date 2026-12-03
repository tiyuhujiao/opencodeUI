import {
	coerceFirstJsonObject,
	exportToTranscript,
	parseExportJson,
} from "../bridge/parsers";
import {
	applyRevertToExportMessages,
	buildTimelineItems,
	collectUserTimelineTargetsFromItems,
	hasAssistantTextInExportMessages,
	isRecord,
	type SessionInfoResponse,
} from "./sidebarHelpers";

const SESSION_EXPORT_CACHE_TTL_MS = 8_000;
const EMPTY_SESSION_EXPORT_CACHE_TTL_MS = 750;

export type CachedSessionExport = {
	loadedAt: number;
	data: ReturnType<typeof parseExportJson>;
	hasAssistantText: boolean;
	timelineItems?: ReturnType<typeof buildTimelineItems>;
	transcriptsByRevertKey: Map<string, ReturnType<typeof exportToTranscript>>;
};

export type SessionHistoryDependencies = {
	loadExport: (sessionId: string) => Promise<string>;
};

export class SessionHistory {
	private readonly exportCache = new Map<string, CachedSessionExport>();
	private readonly exportInFlight = new Map<
		string,
		Promise<CachedSessionExport>
	>();

	public constructor(private readonly dependencies: SessionHistoryDependencies) {}

	public clear(): void {
		this.exportCache.clear();
	}

	public invalidate(sessionId: string): void {
		this.exportCache.delete(sessionId);
		this.exportInFlight.delete(sessionId);
	}

	public async getExportData(sessionId: string): Promise<CachedSessionExport> {
		const cached = this.exportCache.get(sessionId);
		if (cached && this.isFresh(cached)) {
			return cached;
		}

		if (cached) {
			this.exportCache.delete(sessionId);
		}

		const inFlight = this.exportInFlight.get(sessionId);
		if (inFlight) {
			return inFlight;
		}

		const task = (async (): Promise<CachedSessionExport> => {
			const jsonText = await this.dependencies.loadExport(sessionId);
			const data = parseExportJson(coerceFirstJsonObject(jsonText));
			const nextEntry: CachedSessionExport = {
				loadedAt: Date.now(),
				data,
				hasAssistantText: hasAssistantTextInExportMessages(data.messages),
				transcriptsByRevertKey: new Map(),
			};

			this.exportCache.set(sessionId, nextEntry);
			return nextEntry;
		})();

		this.exportInFlight.set(sessionId, task);

		try {
			return await task;
		} finally {
			if (this.exportInFlight.get(sessionId) === task) {
				this.exportInFlight.delete(sessionId);
			}
		}
	}

	public getTranscript(
		cachedExport: CachedSessionExport,
		sessionInfo: SessionInfoResponse,
	): ReturnType<typeof exportToTranscript> {
		const revertKey = `${sessionInfo.revert?.messageID ?? ""}:${sessionInfo.revert?.partID ?? ""}`;
		const cachedTranscript = cachedExport.transcriptsByRevertKey.get(revertKey);
		if (cachedTranscript) {
			return cachedTranscript;
		}

		const visibleMessages = applyRevertToExportMessages(
			cachedExport.data.messages,
			sessionInfo.revert ?? undefined,
		);
		const transcript = exportToTranscript({
			...cachedExport.data,
			messages: visibleMessages,
		});

		cachedExport.transcriptsByRevertKey.set(revertKey, transcript);
		return transcript;
	}

	public getTimelineItems(
		cachedExport: CachedSessionExport,
	): ReturnType<typeof buildTimelineItems> {
		if (!cachedExport.timelineItems) {
			cachedExport.timelineItems = buildTimelineItems(cachedExport.data);
		}
		return cachedExport.timelineItems;
	}

	public computeUndoPayload(
		cachedExport: CachedSessionExport,
		revertMessageId?: string | null,
	): { messageId: string; composerText: string } | null {
		const targets = collectUserTimelineTargetsFromItems(
			this.getTimelineItems(cachedExport),
		);
		if (targets.length === 0) {
			return null;
		}

		if (typeof revertMessageId !== "string" || revertMessageId.trim().length === 0) {
			const last = targets[targets.length - 1];
			return last ? { messageId: last.messageId, composerText: last.text } : null;
		}

		let fallback: { messageId: string; composerText: string } | null = null;
		for (const target of targets) {
			if (target.messageId < revertMessageId) {
				fallback = { messageId: target.messageId, composerText: target.text };
				continue;
			}
			break;
		}
		return fallback;
	}

	public computeRevertPayload(
		cachedExport: CachedSessionExport,
		messageId: string,
	): { messageId: string; composerText: string } {
		const target = collectUserTimelineTargetsFromItems(
			this.getTimelineItems(cachedExport),
		).find((item) => item.messageId === messageId);
		if (!target) {
			throw new Error("The selected user message is no longer available in this session.");
		}
		return { messageId: target.messageId, composerText: target.text };
	}

	public computeForkBoundaryMessageId(
		cachedExport: CachedSessionExport,
		messageId: string,
	): string | undefined {
		const sourceIndex = cachedExport.data.messages.findIndex((message) => {
			const info = isRecord(message.info) ? message.info : undefined;
			return info?.id === messageId;
		});
		const source = cachedExport.data.messages[sourceIndex];
		const info = source && isRecord(source.info) ? source.info : undefined;
		if (info?.role !== "assistant") {
			throw new Error("The selected assistant message is no longer available in this session.");
		}

		const finish = typeof info.finish === "string" ? info.finish.trim().toLowerCase() : "";
		const hasText = source.parts.some((part) => {
			if (!isRecord(part) || part.type !== "text") {
				return false;
			}
			return typeof part.text === "string" && part.text.trim().length > 0;
		});
		if (!hasText || !finish || finish === "tool-calls" || finish === "unknown") {
			throw new Error("Only a completed assistant response can be forked.");
		}

		for (const message of cachedExport.data.messages.slice(sourceIndex + 1)) {
			const nextInfo = isRecord(message.info) ? message.info : undefined;
			if (typeof nextInfo?.id === "string" && nextInfo.id.trim().length > 0) {
				return nextInfo.id;
			}
		}

		return undefined;
	}

	public computeRedoComposerText(
		cachedExport: CachedSessionExport,
	): string | undefined {
		const targets = collectUserTimelineTargetsFromItems(
			this.getTimelineItems(cachedExport),
		);
		return targets[targets.length - 1]?.text;
	}

	private isFresh(cachedExport: CachedSessionExport): boolean {
		const ttlMs = cachedExport.hasAssistantText
			? SESSION_EXPORT_CACHE_TTL_MS
			: EMPTY_SESSION_EXPORT_CACHE_TTL_MS;
		return Date.now() - cachedExport.loadedAt < ttlMs;
	}
}
