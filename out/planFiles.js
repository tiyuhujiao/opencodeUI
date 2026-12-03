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
exports.PlanFileStore = void 0;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_util_1 = require("node:util");
const plans_1 = require("./shared/plans");
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const ID_PATTERN = new RegExp(`^${UUID}$`);
const METADATA_NAME_PATTERN = new RegExp(`^(${UUID})\\.json$`);
const MAX_METADATA_BYTES = 16 * 1024;
const MAX_PLAN_BYTES = plans_1.PLAN_TEXT_MAX_CHARS * 4;
const MAX_SCAN_ENTRIES = 500;
const MAX_ISSUED_PLANS = 500;
class PlanFileError extends Error {
}
class PlanFileStore {
    constructor(workspaceFolder) {
        this.issued = new Map();
        this.snapshots = new WeakMap();
        if (typeof workspaceFolder !== 'string' || !workspaceFolder.trim()
            || workspaceFolder.includes('\0') || !path.isAbsolute(workspaceFolder)) {
            throw new PlanFileError('Open a filesystem workspace before managing plans.');
        }
        this.workspace = path.resolve(workspaceFolder);
        try {
            if (!(0, node_fs_1.statSync)(this.workspace).isDirectory())
                throw new Error();
            this.canonicalRoot = node_fs_1.realpathSync.native(this.workspace);
        }
        catch {
            throw new PlanFileError('The plan workspace is unavailable.');
        }
        this.directory = path.join(this.workspace, '.opencode', 'ui-plans');
    }
    async list() {
        const snapshot = {
            workspaceAvailable: true,
            canCreate: true,
            plans: [],
            errors: [],
            truncated: false
        };
        try {
            const root = await this.assertSafePath(this.directory);
            let directoryStat;
            try {
                directoryStat = await fs.lstat(this.directory);
            }
            catch (error) {
                if (isNodeError(error, 'ENOENT'))
                    return snapshot;
                throw error;
            }
            if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
                throw new PlanFileError('The plan directory must be a regular directory.');
            }
            const plans = [];
            const roots = new Map();
            let visited = 0;
            const entries = await fs.opendir(this.directory);
            for await (const entry of entries) {
                if (++visited > MAX_SCAN_ENTRIES) {
                    snapshot.truncated = true;
                    break;
                }
                const match = METADATA_NAME_PATTERN.exec(entry.name);
                if (!match)
                    continue;
                try {
                    if (!entry.isFile() || entry.isSymbolicLink()) {
                        throw new PlanFileError('A saved plan has an unsafe metadata file.');
                    }
                    const inspected = await this.inspect(match[1], root);
                    plans.push(inspected.plan);
                    roots.set(inspected.plan.id, inspected.metadata.root);
                }
                catch {
                    addError(snapshot, 'A saved plan could not be safely inspected.');
                }
            }
            snapshot.truncated || (snapshot.truncated = plans.length > plans_1.PLAN_LIST_LIMIT);
            snapshot.plans = plans.sort((left, right) => right.updatedAt - left.updatedAt || right.createdAt - left.createdAt || left.id.localeCompare(right.id)).slice(0, plans_1.PLAN_LIST_LIMIT);
            for (const plan of snapshot.plans) {
                this.issue(plan.id, roots.get(plan.id));
            }
            await this.assertSafePath(this.directory, root);
            return snapshot;
        }
        catch (error) {
            snapshot.workspaceAvailable = !(error instanceof PlanFileError
                && error.message === 'The plan workspace is unavailable.');
            snapshot.canCreate = false;
            snapshot.plans = [];
            addError(snapshot, safeError(error, 'The plan directory could not be safely inspected.').message);
            return snapshot;
        }
    }
    async create(input) {
        const created = [];
        let id;
        let registered = false;
        try {
            const { title, text, sourceSessionId, sourceMessageId } = input;
            if (!boundedText(title, plans_1.PLAN_TITLE_MAX_CHARS)
                || !boundedText(text, plans_1.PLAN_TEXT_MAX_CHARS)
                || !boundedText(sourceSessionId, 256)
                || !boundedText(sourceMessageId, 256)) {
                throw new PlanFileError('The plan title, text, or source is invalid or too large.');
            }
            id = (0, node_crypto_1.randomUUID)();
            if (!ID_PATTERN.test(id))
                throw new PlanFileError('The plan identity is invalid.');
            const root = await this.assertSafePath(this.directory);
            await fs.mkdir(this.directory, { recursive: true });
            await this.assertSafePath(this.directory, root);
            const metadata = {
                version: 1,
                id,
                title,
                sourceSessionId,
                sourceMessageId,
                createdAt: Date.now()
            };
            created.push(await this.writeExclusive(this.bodyPath(id), text, root, MAX_PLAN_BYTES));
            created.push(await this.writeExclusive(this.metadataPath(id), `${JSON.stringify(metadata, null, 2)}\n`, root, MAX_METADATA_BYTES));
            this.issue(id, root);
            registered = true;
            const saved = await this.read(id);
            const evidence = this.snapshots.get(saved);
            if (saved.text !== text
                || !sameEvidence(created[0], evidence.body)
                || !sameEvidence(created[1], evidence.metadata)) {
                throw new PlanFileError('The plan files changed while saving.');
            }
            return saved.plan;
        }
        catch (error) {
            if (id && registered)
                this.issued.delete(id);
            await this.rollbackUnchangedFiles(created);
            throw safeError(error, 'The plan could not be saved.');
        }
    }
    async resolve(id) {
        try {
            return (await this.inspect(id, this.requireIssued(id))).plan;
        }
        catch (error) {
            throw safeError(error, 'The plan files are unavailable. Refresh the plan list.');
        }
    }
    async read(id) {
        try {
            const inspected = await this.inspect(id, this.requireIssued(id));
            const body = await this.readBounded(this.bodyPath(id), MAX_PLAN_BYTES, inspected.metadata.root);
            if (!sameRevision(inspected.bodyRevision, body.evidence.revision)) {
                throw new PlanFileError('The plan files changed while reading.');
            }
            if (!boundedText(body.text, plans_1.PLAN_TEXT_MAX_CHARS)) {
                throw new PlanFileError('The plan text is empty or exceeds the size limit.');
            }
            await this.assertFileRevision(inspected.metadata);
            const revision = hash(JSON.stringify([body.evidence.hash, inspected.metadata.hash]));
            const snapshot = { plan: inspected.plan, text: body.text, revision };
            this.snapshots.set(snapshot, {
                id,
                text: body.text,
                revision,
                planKey: planKey(inspected.plan),
                metadata: inspected.metadata,
                body: body.evidence
            });
            return snapshot;
        }
        catch (error) {
            throw safeError(error, 'The plan files could not be safely read.');
        }
    }
    async assertUnchanged(snapshot) {
        const evidence = this.snapshots.get(snapshot);
        if (!evidence || snapshot.text !== evidence.text || snapshot.revision !== evidence.revision
            || !snapshot.plan || typeof snapshot.plan.path !== 'string' || planKey(snapshot.plan) !== evidence.planKey) {
            throw new PlanFileError('The plan review is invalid. Review the plan again.');
        }
        const current = await this.read(evidence.id);
        const latest = this.snapshots.get(current);
        if (latest.revision !== evidence.revision || latest.planKey !== evidence.planKey
            || !sameEvidence(latest.body, evidence.body) || !sameEvidence(latest.metadata, evidence.metadata)) {
            throw new PlanFileError('The plan files changed. Review the plan again.');
        }
    }
    bodyPath(id) {
        return path.join(this.directory, `${id}.md`);
    }
    metadataPath(id) {
        return path.join(this.directory, `${id}.json`);
    }
    issue(id, root) {
        this.issued.delete(id);
        this.issued.set(id, root);
        if (this.issued.size > MAX_ISSUED_PLANS)
            this.issued.delete(this.issued.keys().next().value);
    }
    requireIssued(id) {
        if (typeof id !== 'string' || !ID_PATTERN.test(id) || !this.issued.has(id)) {
            throw new PlanFileError('Unknown plan. Refresh the plan list.');
        }
        return this.issued.get(id);
    }
    async inspect(id, root) {
        const read = await this.readBounded(this.metadataPath(id), MAX_METADATA_BYTES, root);
        let metadata;
        try {
            metadata = JSON.parse(read.text.replace(/^\uFEFF/, ''));
        }
        catch {
            throw new PlanFileError('The saved plan metadata is invalid.');
        }
        if (!isMetadata(metadata, id))
            throw new PlanFileError('The saved plan metadata is invalid.');
        const bodyRevision = await this.statRegular(this.bodyPath(id), root);
        if (bodyRevision.size > MAX_PLAN_BYTES) {
            throw new PlanFileError('The plan text exceeds the size limit.');
        }
        await this.assertFileRevision(read.evidence);
        return {
            plan: {
                id,
                title: metadata.title,
                path: this.bodyPath(id),
                sourceSessionId: metadata.sourceSessionId,
                sourceMessageId: metadata.sourceMessageId,
                createdAt: metadata.createdAt,
                updatedAt: Math.max(metadata.createdAt, read.evidence.revision.mtimeMs, bodyRevision.mtimeMs)
            },
            metadata: read.evidence,
            bodyRevision
        };
    }
    async assertSafePath(filePath, expectedRoot) {
        const relative = path.relative(this.workspace, path.resolve(filePath));
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
            throw new PlanFileError('The plan path is outside this workspace.');
        }
        let root;
        try {
            root = await fs.realpath(this.workspace);
            if (!(await fs.stat(this.workspace)).isDirectory())
                throw new Error();
        }
        catch {
            throw new PlanFileError('The plan workspace is unavailable.');
        }
        if (pathKey(root) !== pathKey(this.canonicalRoot)
            || (expectedRoot && pathKey(root) !== pathKey(expectedRoot))) {
            throw new PlanFileError('The plan workspace changed. Refresh the plan list.');
        }
        let current = this.workspace;
        for (const segment of relative.split(path.sep).filter(Boolean)) {
            current = path.join(current, segment);
            let stat;
            try {
                stat = await fs.lstat(current);
            }
            catch (error) {
                if (isNodeError(error, 'ENOENT'))
                    continue;
                throw error;
            }
            if (stat.isSymbolicLink()) {
                throw new PlanFileError('Symbolic links cannot be used inside the plan directory.');
            }
            const actual = await fs.realpath(current);
            const expected = path.resolve(root, path.relative(this.workspace, current));
            if (pathKey(actual) !== pathKey(expected)) {
                throw new PlanFileError('The plan path no longer resolves inside this workspace.');
            }
            if (pathKey(current) !== pathKey(filePath) && !stat.isDirectory()) {
                throw new PlanFileError('The plan parent must be a directory.');
            }
        }
        return root;
    }
    async statRegular(filePath, root) {
        await this.assertSafePath(filePath, root);
        const stat = await fs.lstat(filePath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
            throw new PlanFileError('A plan file must be a regular file.');
        }
        return revisionOf(stat);
    }
    async assertFileRevision(evidence) {
        if (!sameRevision(evidence.revision, await this.statRegular(evidence.path, evidence.root))) {
            throw new PlanFileError('The plan files changed while reading.');
        }
    }
    async readBounded(filePath, limit, root) {
        await this.assertSafePath(filePath, root);
        const handle = await fs.open(filePath, 'r');
        try {
            const before = await handle.stat();
            const current = await this.statRegular(filePath, root);
            if (!before.isFile() || !sameRevision(before, current)) {
                throw new PlanFileError('The plan files changed before reading.');
            }
            if (before.size > limit)
                throw new PlanFileError('A plan file exceeds the size limit.');
            const chunks = [];
            let size = 0;
            while (size <= limit) {
                const buffer = Buffer.alloc(Math.min(64 * 1024, limit + 1 - size));
                const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
                if (!bytesRead)
                    break;
                chunks.push(buffer.subarray(0, bytesRead));
                size += bytesRead;
            }
            const after = await handle.stat();
            const final = await this.statRegular(filePath, root);
            if (!sameRevision(before, after) || !sameRevision(before, final)) {
                throw new PlanFileError('The plan files changed while reading.');
            }
            if (size > limit)
                throw new PlanFileError('A plan file exceeds the size limit.');
            const bytes = Buffer.concat(chunks, size);
            let text;
            try {
                text = new node_util_1.TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
            }
            catch {
                throw new PlanFileError('A plan file is not valid UTF-8.');
            }
            return {
                text,
                evidence: { path: filePath, root, revision: revisionOf(before), hash: hash(bytes), limit }
            };
        }
        finally {
            await handle.close();
        }
    }
    async writeExclusive(filePath, text, root, limit) {
        if (Buffer.byteLength(text, 'utf8') > limit)
            throw new PlanFileError('A plan file exceeds the size limit.');
        await this.assertSafePath(filePath, root);
        const handle = await fs.open(filePath, 'wx');
        try {
            await this.assertSafePath(filePath, root);
            const opened = await handle.stat();
            if (!opened.isFile() || !sameRevision(opened, await this.statRegular(filePath, root))) {
                throw new PlanFileError('The plan files changed before saving.');
            }
            await handle.writeFile(text, 'utf8');
            const stat = await handle.stat();
            if (!sameRevision(stat, await this.statRegular(filePath, root))) {
                throw new PlanFileError('The plan files changed while saving.');
            }
            return { path: filePath, root, revision: revisionOf(stat), hash: hash(Buffer.from(text, 'utf8')), limit };
        }
        finally {
            await handle.close();
        }
    }
    async rollbackUnchangedFiles(files) {
        try {
            // Leave both files recoverable if another process changed either one.
            for (const file of files) {
                if (!sameEvidence(file, (await this.readBounded(file.path, file.limit, file.root)).evidence))
                    return;
            }
            for (const file of [...files].reverse()) {
                await this.assertFileRevision(file);
                await fs.unlink(file.path);
            }
        }
        catch {
            // Never turn cleanup uncertainty into deletion of an unverified file.
        }
    }
}
exports.PlanFileStore = PlanFileStore;
function isMetadata(value, id) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const item = value;
    return Object.keys(item).every((key) => ['version', 'id', 'title', 'sourceSessionId', 'sourceMessageId', 'createdAt'].includes(key)) && item.version === 1 && item.id === id
        && boundedText(item.title, plans_1.PLAN_TITLE_MAX_CHARS)
        && boundedText(item.sourceSessionId, 256) && boundedText(item.sourceMessageId, 256)
        && typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt >= 0;
}
function boundedText(value, limit) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');
}
function revisionOf(stat) {
    return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}
function sameRevision(left, right) {
    return left.dev === right.dev && left.ino === right.ino && left.size === right.size
        && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}
function sameEvidence(left, right) {
    return pathKey(left.path) === pathKey(right.path) && pathKey(left.root) === pathKey(right.root)
        && left.hash === right.hash && sameRevision(left.revision, right.revision);
}
function pathKey(value) {
    const normalized = path.resolve(value);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
function planKey(plan) {
    return JSON.stringify([
        plan.id, pathKey(plan.path), plan.title, plan.sourceSessionId, plan.sourceMessageId, plan.createdAt, plan.updatedAt
    ]);
}
function hash(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function safeError(error, fallback) {
    return error instanceof PlanFileError ? error : new PlanFileError(isNodeError(error, 'EEXIST') ? 'A plan file already exists. Try saving again.' : fallback);
}
function isNodeError(error, code) {
    return error !== null && typeof error === 'object' && 'code' in error && error.code === code;
}
function addError(snapshot, message) {
    if (snapshot.errors.length < 20 && !snapshot.errors.includes(message))
        snapshot.errors.push(message);
}
//# sourceMappingURL=planFiles.js.map