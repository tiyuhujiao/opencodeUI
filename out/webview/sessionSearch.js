"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SessionSearch = void 0;
const parsers_1 = require("../bridge/parsers");
const search_1 = require("../shared/search");
const sidebarHelpers_1 = require("./sidebarHelpers");
const SESSION_SEARCH_CONCURRENCY = 6;
const MAX_SESSION_SEARCH_HITS = 5000;
/**
 * Searches the visible transcript of listed sessions with bounded concurrency.
 * Cached message records are reused only while the session's updated timestamp
 * remains unchanged. An aborted search schedules no additional sessions and
 * returns no partial results.
 */
class SessionSearch {
    constructor(dependencies) {
        this.dependencies = dependencies;
        this.messageCache = new Map();
    }
    clear() {
        this.messageCache.clear();
    }
    invalidateSession(sessionId) {
        this.messageCache.delete(sessionId);
    }
    retainSessions(sessionIds) {
        for (const sessionId of this.messageCache.keys()) {
            if (!sessionIds.has(sessionId)) {
                this.messageCache.delete(sessionId);
            }
        }
    }
    async search(sessions, query, signal) {
        const results = new Array(sessions.length);
        let nextIndex = 0;
        const worker = async () => {
            while (!signal.aborted) {
                const index = nextIndex++;
                const session = sessions[index];
                if (!session) {
                    return;
                }
                results[index] = await this.searchSession(session, query, signal);
            }
        };
        await Promise.all(Array.from({ length: Math.min(SESSION_SEARCH_CONCURRENCY, sessions.length) }, () => worker()));
        return signal.aborted
            ? []
            : results.flatMap((result) => result ?? []).slice(0, MAX_SESSION_SEARCH_HITS);
    }
    async searchSession(session, query, signal) {
        if (signal.aborted) {
            return [];
        }
        try {
            const cachedMessages = await this.getMessages(session, signal);
            let messages = cachedMessages.transcript;
            let matches = (0, search_1.findTranscriptMatches)(messages, query, {}, MAX_SESSION_SEARCH_HITS);
            if (matches.length === 0) {
                return [];
            }
            // Fetch session metadata only for sessions that have a probable match.
            try {
                const revert = await this.dependencies.loadRevert(session.id, signal);
                if (revert?.messageID) {
                    messages = (0, parsers_1.exportToTranscript)({
                        info: undefined,
                        messages: (0, sidebarHelpers_1.applyRevertToExportMessages)(cachedMessages.records, revert),
                    });
                    matches = (0, search_1.findTranscriptMatches)(messages, query, {}, MAX_SESSION_SEARCH_HITS);
                }
            }
            catch (error) {
                if (signal.aborted) {
                    throw error;
                }
                this.dependencies.warn(`Using unreverted session search messages ${session.id}: ${error instanceof Error ? error.message : String(error)}`);
            }
            return matches.flatMap((match) => {
                const message = messages[match.messageIndex];
                if (!message) {
                    return [];
                }
                const text = (0, search_1.getSearchableMessageText)(message);
                const snippet = (0, search_1.createSearchSnippetParts)(text, match.start, match.end);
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
        }
        catch (error) {
            if (signal.aborted) {
                throw error;
            }
            this.dependencies.warn(`Skipping session search messages ${session.id}: ${error instanceof Error ? error.message : String(error)}`);
            return [];
        }
    }
    async getMessages(session, signal) {
        const cached = this.messageCache.get(session.id);
        if (cached?.updated === session.updated) {
            return cached;
        }
        if (cached) {
            this.messageCache.delete(session.id);
        }
        const rawMessages = await this.dependencies.loadMessages(session.id, signal);
        const records = (0, sidebarHelpers_1.parseSessionMessageRecords)(rawMessages);
        const value = {
            updated: session.updated,
            records,
            transcript: (0, parsers_1.exportToTranscript)({ info: undefined, messages: records }),
        };
        if (!signal.aborted) {
            this.messageCache.set(session.id, value);
        }
        return value;
    }
}
exports.SessionSearch = SessionSearch;
//# sourceMappingURL=sessionSearch.js.map