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
exports.PlanWorkflow = void 0;
const node_crypto_1 = require("node:crypto");
const path = __importStar(require("node:path"));
const planFiles_1 = require("./planFiles");
const plans_1 = require("./shared/plans");
const MAX_REVIEWS = 20;
class PlanWorkflow {
    constructor(adapter) {
        this.adapter = adapter;
        this.sources = new Map();
        this.preparations = new Map();
        this.disposed = false;
    }
    dispose() {
        this.disposed = true;
        this.sources.clear();
        this.preparations.clear();
        this.store = undefined;
    }
    async list(canCreate) {
        if (!this.adapter.workspaceFolder()) {
            return { workspaceAvailable: false, canCreate: false, plans: [], errors: [], truncated: false };
        }
        const { value, workspace } = this.getStore();
        const snapshot = await value.list();
        this.assertWorkspace(workspace);
        return { ...snapshot, canCreate: canCreate && snapshot.canCreate };
    }
    async source(sessionId, messageId) {
        const workspace = this.getStore().workspace;
        const source = await this.adapter.readSource(sessionId, messageId);
        this.assertWorkspace(workspace);
        this.assertSource(source, sessionId, messageId);
        const preview = {
            ...source,
            title: source.title.trim().slice(0, plans_1.PLAN_TITLE_MAX_CHARS) || 'Plan',
            sourceId: (0, node_crypto_1.randomUUID)(),
            expiresAt: Date.now() + plans_1.PLAN_REVIEW_TTL_MS
        };
        this.prune(this.sources);
        this.sources.set(preview.sourceId, { preview, workspace });
        return { ...preview };
    }
    async create(sourceId, title) {
        const review = this.sources.get(sourceId);
        this.sources.delete(sourceId);
        if (!review || review.preview.expiresAt <= Date.now()) {
            throw new Error('The response review expired. Refresh the response before saving.');
        }
        this.assertWorkspace(review.workspace);
        this.assertCanCreate();
        const source = await this.adapter.readSource(review.preview.sessionId, review.preview.messageId);
        this.assertWorkspace(review.workspace);
        this.assertSource(source, review.preview.sessionId, review.preview.messageId);
        if (digest(source.text) !== digest(review.preview.text)) {
            throw new Error('The response changed after review. Refresh it before saving.');
        }
        this.assertCanCreate();
        const plan = await this.getStore().value.create({
            title,
            text: review.preview.text,
            sourceSessionId: review.preview.sessionId,
            sourceMessageId: review.preview.messageId
        });
        this.assertWorkspace(review.workspace);
        this.assertCanCreate();
        return plan;
    }
    async resolve(id) {
        const { workspace, value } = this.getStore();
        const plan = await value.resolve(id);
        this.assertWorkspace(workspace);
        return plan;
    }
    async prepare(id, options) {
        if (!(0, plans_1.isPlanExecutionOptions)(options)) {
            throw new Error('Choose a valid model and execution agent.');
        }
        const selectedOptions = { ...options };
        const { workspace, value: store } = this.getStore();
        const file = await store.read(id);
        this.assertWorkspace(workspace);
        const buffer = this.adapter.readBuffer(file.plan.path);
        const text = buffer?.text ?? file.text;
        this.assertText(text);
        await this.adapter.validateOptions({ ...selectedOptions }, { ...file.plan });
        await store.assertUnchanged(file);
        this.assertWorkspace(workspace);
        const currentBuffer = this.adapter.readBuffer(file.plan.path);
        if (Boolean(buffer) !== Boolean(currentBuffer) || (buffer && !buffer.isCurrent())
            || (currentBuffer?.text ?? file.text) !== text) {
            throw new Error('The plan changed during review. Refresh it before running.');
        }
        const value = {
            id: (0, node_crypto_1.randomUUID)(),
            plan: { ...file.plan },
            text,
            revision: digest(JSON.stringify({ file: file.revision, text, options: selectedOptions })),
            dirty: buffer?.dirty ?? false,
            options: selectedOptions,
            expiresAt: Date.now() + plans_1.PLAN_REVIEW_TTL_MS
        };
        this.prune(this.preparations);
        this.preparations.set(value.id, { value, workspace, store, file, buffer });
        return { ...value, plan: { ...value.plan }, options: { ...value.options } };
    }
    takePreparation(id) {
        const review = this.preparations.get(id);
        this.preparations.delete(id);
        if (!review || review.value.expiresAt <= Date.now()) {
            throw new Error('The plan review expired. Refresh and approve it again.');
        }
        this.assertWorkspace(review.workspace);
        return {
            preparation: {
                ...review.value,
                plan: { ...review.value.plan },
                options: { ...review.value.options }
            },
            verify: async () => {
                this.assertWorkspace(review.workspace);
                if (review.value.expiresAt <= Date.now()) {
                    throw new Error('The plan review expired. Refresh and approve it again.');
                }
                await this.adapter.validateOptions({ ...review.value.options }, { ...review.value.plan });
                await review.store.assertUnchanged(review.file);
                this.assertWorkspace(review.workspace);
                if (review.buffer && !review.buffer.isCurrent()) {
                    throw new Error('The plan changed after approval. Refresh and approve it again.');
                }
                const buffer = this.adapter.readBuffer(review.value.plan.path);
                if (Boolean(review.buffer) !== Boolean(buffer)
                    || (buffer?.text ?? review.file.text) !== review.value.text) {
                    throw new Error('The plan changed after approval. Refresh and approve it again.');
                }
                if (review.value.expiresAt <= Date.now()) {
                    throw new Error('The plan review expired. Refresh and approve it again.');
                }
            }
        };
    }
    getStore() {
        if (this.disposed)
            throw new Error('Plan management is no longer available.');
        const folder = this.adapter.workspaceFolder();
        if (!folder)
            throw new Error('Open a workspace before saving plans.');
        const workspace = workspaceKey(folder);
        if (this.store?.workspace !== workspace) {
            this.sources.clear();
            this.preparations.clear();
            this.store = { workspace, value: new planFiles_1.PlanFileStore(folder) };
        }
        return this.store;
    }
    assertWorkspace(workspace) {
        if (this.getStore().workspace !== workspace) {
            throw new Error('The workspace changed. Refresh the plan list.');
        }
    }
    assertSource(source, sessionId, messageId) {
        if (source.sessionId !== sessionId || source.messageId !== messageId) {
            throw new Error('The response is no longer available in this conversation.');
        }
        this.assertText(source.text);
    }
    assertCanCreate() {
        if (!this.adapter.canCreate()) {
            throw new Error('Workspace trust is required to save plans.');
        }
    }
    assertText(text) {
        if (!text.trim() || text.length > plans_1.PLAN_TEXT_MAX_CHARS || text.includes('\0')) {
            throw new Error('The plan must contain text and be no longer than 60000 characters.');
        }
    }
    prune(values) {
        while (values.size >= MAX_REVIEWS)
            values.delete(values.keys().next().value);
    }
}
exports.PlanWorkflow = PlanWorkflow;
function workspaceKey(folder) {
    const key = path.resolve(folder);
    return process.platform === 'win32' ? key.toLowerCase() : key;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
//# sourceMappingURL=planWorkflow.js.map