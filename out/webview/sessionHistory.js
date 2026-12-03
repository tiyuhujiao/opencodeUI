"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SessionHistory = void 0;
const parsers_1 = require("../bridge/parsers");
const sidebarHelpers_1 = require("./sidebarHelpers");
const SESSION_EXPORT_CACHE_TTL_MS = 8000;
const EMPTY_SESSION_EXPORT_CACHE_TTL_MS = 750;
class SessionHistory {
    constructor(dependencies) {
        this.dependencies = dependencies;
        this.exportCache = new Map();
        this.exportInFlight = new Map();
    }
    clear() {
        this.exportCache.clear();
    }
    invalidate(sessionId) {
        this.exportCache.delete(sessionId);
        this.exportInFlight.delete(sessionId);
    }
    async getExportData(sessionId) {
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
        const task = (async () => {
            const jsonText = await this.dependencies.loadExport(sessionId);
            const data = (0, parsers_1.parseExportJson)((0, parsers_1.coerceFirstJsonObject)(jsonText));
            const nextEntry = {
                loadedAt: Date.now(),
                data,
                hasAssistantText: (0, sidebarHelpers_1.hasAssistantTextInExportMessages)(data.messages),
                transcriptsByRevertKey: new Map(),
            };
            this.exportCache.set(sessionId, nextEntry);
            return nextEntry;
        })();
        this.exportInFlight.set(sessionId, task);
        try {
            return await task;
        }
        finally {
            if (this.exportInFlight.get(sessionId) === task) {
                this.exportInFlight.delete(sessionId);
            }
        }
    }
    getTranscript(cachedExport, sessionInfo) {
        const revertKey = `${sessionInfo.revert?.messageID ?? ""}:${sessionInfo.revert?.partID ?? ""}`;
        const cachedTranscript = cachedExport.transcriptsByRevertKey.get(revertKey);
        if (cachedTranscript) {
            return cachedTranscript;
        }
        const visibleMessages = (0, sidebarHelpers_1.applyRevertToExportMessages)(cachedExport.data.messages, sessionInfo.revert ?? undefined);
        const transcript = (0, parsers_1.exportToTranscript)({
            ...cachedExport.data,
            messages: visibleMessages,
        });
        cachedExport.transcriptsByRevertKey.set(revertKey, transcript);
        return transcript;
    }
    getTimelineItems(cachedExport) {
        if (!cachedExport.timelineItems) {
            cachedExport.timelineItems = (0, sidebarHelpers_1.buildTimelineItems)(cachedExport.data);
        }
        return cachedExport.timelineItems;
    }
    computeUndoPayload(cachedExport, revertMessageId) {
        const targets = (0, sidebarHelpers_1.collectUserTimelineTargetsFromItems)(this.getTimelineItems(cachedExport));
        if (targets.length === 0) {
            return null;
        }
        if (typeof revertMessageId !== "string" || revertMessageId.trim().length === 0) {
            const last = targets[targets.length - 1];
            return last ? { messageId: last.messageId, composerText: last.text } : null;
        }
        let fallback = null;
        for (const target of targets) {
            if (target.messageId < revertMessageId) {
                fallback = { messageId: target.messageId, composerText: target.text };
                continue;
            }
            break;
        }
        return fallback;
    }
    computeRevertPayload(cachedExport, messageId) {
        const target = (0, sidebarHelpers_1.collectUserTimelineTargetsFromItems)(this.getTimelineItems(cachedExport)).find((item) => item.messageId === messageId);
        if (!target) {
            throw new Error("The selected user message is no longer available in this session.");
        }
        return { messageId: target.messageId, composerText: target.text };
    }
    computeForkBoundaryMessageId(cachedExport, messageId) {
        const sourceIndex = cachedExport.data.messages.findIndex((message) => {
            const info = (0, sidebarHelpers_1.isRecord)(message.info) ? message.info : undefined;
            return info?.id === messageId;
        });
        const source = cachedExport.data.messages[sourceIndex];
        const info = source && (0, sidebarHelpers_1.isRecord)(source.info) ? source.info : undefined;
        if (info?.role !== "assistant") {
            throw new Error("The selected assistant message is no longer available in this session.");
        }
        const finish = typeof info.finish === "string" ? info.finish.trim().toLowerCase() : "";
        const hasText = source.parts.some((part) => {
            if (!(0, sidebarHelpers_1.isRecord)(part) || part.type !== "text") {
                return false;
            }
            return typeof part.text === "string" && part.text.trim().length > 0;
        });
        if (!hasText || !finish || finish === "tool-calls" || finish === "unknown") {
            throw new Error("Only a completed assistant response can be forked.");
        }
        for (const message of cachedExport.data.messages.slice(sourceIndex + 1)) {
            const nextInfo = (0, sidebarHelpers_1.isRecord)(message.info) ? message.info : undefined;
            if (typeof nextInfo?.id === "string" && nextInfo.id.trim().length > 0) {
                return nextInfo.id;
            }
        }
        return undefined;
    }
    computeRedoComposerText(cachedExport) {
        const targets = (0, sidebarHelpers_1.collectUserTimelineTargetsFromItems)(this.getTimelineItems(cachedExport));
        return targets[targets.length - 1]?.text;
    }
    isFresh(cachedExport) {
        const ttlMs = cachedExport.hasAssistantText
            ? SESSION_EXPORT_CACHE_TTL_MS
            : EMPTY_SESSION_EXPORT_CACHE_TTL_MS;
        return Date.now() - cachedExport.loadedAt < ttlMs;
    }
}
exports.SessionHistory = SessionHistory;
//# sourceMappingURL=sessionHistory.js.map