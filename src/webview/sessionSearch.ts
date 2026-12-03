import {
	exportToTranscript,
	type SessionListItem,
} from "../bridge/parsers";
import type { SessionSearchHit } from "../shared/protocol";
import {
	createSearchSnippetParts,
	findTranscriptMatches,
	getSearchableMessageText,
} from "../shared/search";
import {
	parseSessionMessageRecords,
	applyRevertToExportMessages,
	type CachedSessionSearchMessages,
	type ExportMessageRecord,
} from "./sidebarHelpers";

const SESSION_SEARCH_CONCURRENCY = 6;
const MAX_SESSION_SEARCH_HITS = 5_000;

type SessionRevert = {
	messageID?: string;
	partID?: string;
};

export type SessionSearchDependencies = {
	loadMessages: (sessionId: string, signal: AbortSignal) => Promise<unknown>;
	loadRevert: (
		sessionId: string,
		signal: AbortSignal,
	) => Promise<SessionRevert | undefined>;
	warn: (message: string) => void;
};

/**
 * Searches the visible transcript of listed sessions with bounded concurrency.
 * Cached message records are reused only while the session's updated timestamp
 * remains unchanged. An aborted search schedules no additional sessions and
 * returns no partial results.
 */
export class SessionSearch {
	private readonly messageCache = new Map<
		string,
		CachedSessionSearchMessages
	>();

	public constructor(private readonly dependencies: SessionSearchDependencies) {}

	public clear(): void {
		this.messageCache.clear();
	}

	public invalidateSession(sessionId: string): void {
		this.messageCache.delete(sessionId);
	}

	public retainSessions(sessionIds: ReadonlySet<string>): void {
		for (const sessionId of this.messageCache.keys()) {
			if (!sessionIds.has(sessionId)) {
				this.messageCache.delete(sessionId);
			}
		}
	}

	public async search(
		sessions: readonly SessionListItem[],
		query: string,
		signal: AbortSignal,
	): Promise<SessionSearchHit[]> {
		const results: Array<SessionSearchHit[] | undefined> = new Array(
			sessions.length,
		);
		let nextIndex = 0;
		const worker = async (): Promise<void> => {
			while (!signal.aborted) {
				const index = nextIndex++;
				const session = sessions[index];
				if (!session) {
					return;
				}
				results[index] = await this.searchSession(session, query, signal);
			}
		};

		await Promise.all(
			Array.from(
				{ length: Math.min(SESSION_SEARCH_CONCURRENCY, sessions.length) },
				() => worker(),
			),
		);
		return signal.aborted
			? []
			: results.flatMap((result) => result ?? []).slice(0, MAX_SESSION_SEARCH_HITS);
	}

	private async searchSession(
		session: SessionListItem,
		query: string,
		signal: AbortSignal,
	): Promise<SessionSearchHit[]> {
		if (signal.aborted) {
			return [];
		}

		try {
			const cachedMessages = await this.getMessages(session, signal);
			let messages = cachedMessages.transcript;
			let matches = findTranscriptMatches(
				messages,
				query,
				{},
				MAX_SESSION_SEARCH_HITS,
			);
			if (matches.length === 0) {
				return [];
			}

			// Fetch session metadata only for sessions that have a probable match.
			try {
				const revert = await this.dependencies.loadRevert(session.id, signal);
				if (revert?.messageID) {
					messages = exportToTranscript({
						info: undefined,
						messages: applyRevertToExportMessages(
							cachedMessages.records,
							revert,
						),
					});
					matches = findTranscriptMatches(
						messages,
						query,
						{},
						MAX_SESSION_SEARCH_HITS,
					);
				}
			} catch (error) {
				if (signal.aborted) {
					throw error;
				}
				this.dependencies.warn(
					`Using unreverted session search messages ${session.id}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}

			return matches.flatMap((match) => {
				const message = messages[match.messageIndex];
				if (!message) {
					return [];
				}
				const text = getSearchableMessageText(message);
				const snippet = createSearchSnippetParts(text, match.start, match.end);
				return [
					{
						sessionId: session.id,
						title: session.title,
						updated: session.updated,
						messageIndex: match.messageIndex,
						...(match.messageId ? { messageId: match.messageId } : {}),
						role: match.role,
						occurrence: match.messageOccurrence,
						snippet: snippet.text,
						snippetMatch: {
							start: snippet.matchStart,
							end: snippet.matchEnd,
						},
					},
				];
			});
		} catch (error) {
			if (signal.aborted) {
				throw error;
			}
			this.dependencies.warn(
				`Skipping session search messages ${session.id}: ${error instanceof Error ? error.message : String(error)}`,
			);
			return [];
		}
	}

	private async getMessages(
		session: SessionListItem,
		signal: AbortSignal,
	): Promise<CachedSessionSearchMessages> {
		const cached = this.messageCache.get(session.id);
		if (cached?.updated === session.updated) {
			return cached;
		}
		if (cached) {
			this.messageCache.delete(session.id);
		}

		const rawMessages = await this.dependencies.loadMessages(session.id, signal);
		const records: ExportMessageRecord[] = parseSessionMessageRecords(rawMessages);
		const value: CachedSessionSearchMessages = {
			updated: session.updated,
			records,
			transcript: exportToTranscript({ info: undefined, messages: records }),
		};
		if (!signal.aborted) {
			this.messageCache.set(session.id, value);
		}
		return value;
	}
}
