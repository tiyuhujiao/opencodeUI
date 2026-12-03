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
exports.listResourceConfiguration = listResourceConfiguration;
exports.resolveResourceConfigurationSource = resolveResourceConfigurationSource;
exports.assertResourceConfigurationSource = assertResourceConfigurationSource;
exports.createResourceDefinition = createResourceDefinition;
exports.validateResourceConfiguration = validateResourceConfiguration;
const node_crypto_1 = require("node:crypto");
const fs = __importStar(require("node:fs/promises"));
const node_os_1 = require("node:os");
const path = __importStar(require("node:path"));
const MAX_CONFIG_BYTES = 5 * 1024 * 1024;
const MAX_SOURCES = 500;
const MAX_SCAN_ENTRIES = 2000;
const MAX_SCAN_DEPTH = 5;
const MAX_NATIVE_SOURCES = 64;
const MAX_DIAGNOSTICS = 20;
const MAX_AUTHORITIES = 2000;
const CONFIG_NAMES = ['opencode.json', 'opencode.jsonc'];
const authorities = new Map();
let jsoncParser;
async function listResourceConfiguration(kind, options = {}) {
    const roots = getRoots(options);
    const snapshot = {
        sources: [],
        workspaceAvailable: Boolean(roots.workspace),
        canCreate: options.canCreate === true,
        truncated: false,
        errors: []
    };
    const discovery = { snapshot, roots, sources: new Map(), visited: 0 };
    const directories = new Set([roots.global]);
    if (roots.workspace) {
        directories.add(path.join(roots.workspace, '.opencode'));
    }
    const nativeSources = options.nativeSources ?? [];
    if (nativeSources.length > MAX_NATIVE_SOURCES) {
        snapshot.truncated = true;
    }
    const nativeDocuments = [];
    for (const source of nativeSources.slice(0, MAX_NATIVE_SOURCES)) {
        const sourcePath = nativeAbsolutePath(source?.path);
        if (!sourcePath) {
            continue;
        }
        if (source.type === 'directory') {
            directories.add(sourcePath);
        }
        else if (source.type === 'document') {
            nativeDocuments.push(sourcePath);
        }
    }
    const workspaceConfigs = roots.workspace
        ? [...configPaths(roots.workspace), ...configPaths(path.join(roots.workspace, '.opencode'))]
        : [];
    const globalConfigs = configPaths(roots.global);
    let workspaceConfigExists = false;
    let globalConfigExists = false;
    const recordConfigPresence = (filePath, exists) => {
        if (exists) {
            const scope = sourceScope(filePath, roots);
            workspaceConfigExists || (workspaceConfigExists = scope === 'workspace');
            globalConfigExists || (globalConfigExists = scope === 'global');
        }
    };
    for (const filePath of [...workspaceConfigs, ...globalConfigs]) {
        recordConfigPresence(filePath, await discoverFile(discovery, 'config', filePath));
    }
    for (const directory of directories) {
        for (const filePath of configPaths(directory)) {
            recordConfigPresence(filePath, await discoverFile(discovery, 'config', filePath));
        }
    }
    const explicitConfig = explicitPath((options.env ?? process.env).OPENCODE_CONFIG);
    for (const filePath of [...nativeDocuments, ...(explicitConfig ? [explicitConfig] : [])]) {
        recordConfigPresence(filePath, await discoverFile(discovery, 'config', filePath));
    }
    if (roots.workspace && !workspaceConfigExists && !projectDirectoryOverlapsGlobal(roots)) {
        await discoverMissingConfig(discovery, path.join(roots.workspace, '.opencode', 'opencode.jsonc'));
    }
    if (projectDirectoryOverlapsGlobal(roots)) {
        addError(discovery, 'The project and global resource directories overlap.');
    }
    if (!globalConfigExists) {
        await discoverMissingConfig(discovery, path.join(roots.global, 'opencode.jsonc'));
    }
    if ((options.env ?? process.env).OPENCODE_CONFIG_CONTENT?.trim()) {
        addMetadata(discovery, {
            id: 'environment:OPENCODE_CONFIG_CONTENT',
            kind: 'config',
            scope: 'other',
            name: 'OPENCODE_CONFIG_CONTENT',
            exists: true
        });
    }
    const subdirectories = kind === 'agents'
        ? ['agent', 'agents', 'mode', 'modes']
        : kind === 'skills' ? ['skill', 'skills'] : [];
    for (const directory of directories) {
        for (const name of subdirectories) {
            await scanDefinitions(discovery, kind, path.join(directory, name), 0);
        }
    }
    if (kind === 'skills') {
        const skills = options.skills ?? [];
        if (skills.length > MAX_SOURCES) {
            snapshot.truncated = true;
        }
        for (const skill of skills.slice(0, MAX_SOURCES)) {
            const location = nativeAbsolutePath(skill.location);
            if (location) {
                await discoverFile(discovery, 'skill', location, skill.name);
            }
        }
    }
    snapshot.sources = [...discovery.sources.values()].sort((left, right) => left.scope.localeCompare(right.scope)
        || left.kind.localeCompare(right.kind)
        || (left.path ?? left.name).localeCompare(right.path ?? right.name));
    return snapshot;
}
function resolveResourceConfigurationSource(sourceId, snapshot) {
    const source = snapshot.sources.find((entry) => entry.id === sourceId);
    if (!source?.path) {
        throw new Error('The resource source is unavailable. Refresh the configuration list.');
    }
    return source;
}
async function assertResourceConfigurationSource(source) {
    const authority = authorityFor(source);
    if (!source.exists) {
        throw new Error('The resource file does not exist.');
    }
    const realBoundary = await assertSafePath(authority.path, authority.boundary);
    if (realBoundary !== authority.realBoundary) {
        throw new Error('The resource directory changed. Refresh the configuration list.');
    }
    const stat = await fs.lstat(authority.path);
    if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error('The resource source must be a regular file.');
    }
}
async function createResourceDefinition(kind, scope, name, mode, options = {}) {
    if (options.canCreate !== true) {
        throw new Error('Resource creation requires a trusted workspace.');
    }
    if (scope !== 'workspace' && scope !== 'global') {
        throw new Error('The resource scope is invalid.');
    }
    const roots = getRoots(options);
    if (scope === 'workspace' && !roots.workspace) {
        throw new Error('Open a filesystem workspace before creating a project resource.');
    }
    const directory = scope === 'workspace'
        ? path.join(roots.workspace, '.opencode')
        : roots.global;
    if (scope === 'workspace' && projectDirectoryOverlapsGlobal(roots)) {
        throw new Error('The project and global resource directories overlap.');
    }
    const boundary = scope === 'workspace' ? roots.workspace : roots.globalBoundary;
    let filePath;
    let contents;
    if (kind === 'config') {
        const candidates = scope === 'workspace'
            ? [...configPaths(roots.workspace), ...configPaths(directory)]
            : configPaths(directory);
        for (const candidate of candidates) {
            if (await pathExists(candidate)) {
                throw new Error('A configuration file already exists in this scope.');
            }
        }
        filePath = path.join(directory, 'opencode.jsonc');
        contents = '{\n  "$schema": "https://opencode.ai/config.json"\n}\n';
    }
    else if (kind === 'agent' || kind === 'skill') {
        assertSlug(name);
        if (kind === 'agent') {
            if (mode !== undefined && !['primary', 'subagent', 'all'].includes(mode)) {
                throw new Error('The agent mode is invalid.');
            }
            filePath = path.join(directory, 'agents', `${name}.md`);
            contents = `---\ndescription: Custom agent.\nmode: ${mode ?? 'primary'}\n---\n\nFollow the project's instructions and carry out the requested task.\n`;
        }
        else {
            filePath = path.join(directory, 'skills', name, 'SKILL.md');
            contents = `---\nname: ${name}\ndescription: Custom skill.\n---\n\n# ${name}\n\nDescribe the task-specific instructions here.\n`;
        }
    }
    else {
        throw new Error('The resource kind is invalid.');
    }
    const realBoundary = await assertSafePath(filePath, boundary);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if (await assertSafePath(filePath, boundary) !== realBoundary) {
        throw new Error('The resource directory changed before creation.');
    }
    try {
        await fs.writeFile(filePath, contents, { encoding: 'utf8', flag: 'wx' });
    }
    catch (error) {
        if (isNodeError(error, 'EEXIST')) {
            throw new Error('A resource with this name already exists.');
        }
        throw new Error('The resource file could not be created.');
    }
    const source = sourceMetadata(kind, scope, filePath, true, name);
    await registerAuthority(source, boundary);
    await assertResourceConfigurationSource(source);
    return source;
}
async function validateResourceConfiguration(source, raw, dirty = false) {
    await assertResourceConfigurationSource(source);
    if (source.kind !== 'config' || !source.path) {
        throw new Error('Only configuration documents support JSONC validation.');
    }
    const result = {
        sourceId: source.id,
        path: source.path,
        dirty,
        diagnostics: []
    };
    let contents = raw;
    if (contents === undefined) {
        const diskContents = await readBoundedConfig(source);
        if (diskContents === null) {
            result.diagnostics.push({ line: 1, column: 1, message: 'The configuration exceeds the 5 MB validation limit.' });
            return result;
        }
        contents = diskContents;
    }
    if (Buffer.byteLength(contents, 'utf8') > MAX_CONFIG_BYTES) {
        result.diagnostics.push({ line: 1, column: 1, message: 'The configuration exceeds the 5 MB validation limit.' });
        return result;
    }
    const body = contents.startsWith('\uFEFF') ? contents.slice(1) : contents;
    const parser = getJsoncParser();
    const errors = [];
    const parsed = parser.parse(body, errors, { allowTrailingComma: true, disallowComments: false });
    result.diagnostics = errors.slice(0, MAX_DIAGNOSTICS).map((error) => ({
        ...offsetLocation(body, error.offset),
        message: `JSONC syntax error (${parser.printParseErrorCode(error.error)}).`
    }));
    if (errors.length > MAX_DIAGNOSTICS) {
        result.diagnostics[MAX_DIAGNOSTICS - 1].message = 'Additional JSONC syntax errors were omitted.';
    }
    else if (errors.length === 0 && (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) {
        result.diagnostics.push({ line: 1, column: 1, message: 'The configuration root must be an object.' });
    }
    return result;
}
function getRoots(options) {
    const env = options.env ?? process.env;
    const home = path.resolve(options.homeDir ?? (0, node_os_1.homedir)());
    const global = explicitPath(env.OPENCODE_CONFIG_DIR)
        ?? path.join(explicitPath(env.XDG_CONFIG_HOME) ?? path.join(home, '.config'), 'opencode');
    const workspace = nativeAbsolutePath(options.workspaceFolder);
    return {
        home,
        global,
        globalBoundary: isWithin(home, global) ? home : path.dirname(global),
        ...(workspace ? { workspace } : {})
    };
}
function explicitPath(value) {
    return value?.trim() && !value.includes('\0') && !looksLikeUri(value.trim())
        ? path.resolve(value.trim())
        : undefined;
}
function nativeAbsolutePath(value) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
        return undefined;
    }
    const trimmed = value.trim();
    return !looksLikeUri(trimmed) && path.isAbsolute(trimmed) ? path.resolve(trimmed) : undefined;
}
function looksLikeUri(value) {
    return /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value);
}
function configPaths(directory) {
    return CONFIG_NAMES.map((name) => path.join(directory, name));
}
function sourceScope(filePath, roots) {
    if (isWithin(roots.global, filePath)) {
        return 'global';
    }
    if (roots.workspace && isWithin(roots.workspace, filePath)) {
        return 'workspace';
    }
    return 'other';
}
function projectDirectoryOverlapsGlobal(roots) {
    if (!roots.workspace) {
        return false;
    }
    const projectDirectory = path.join(roots.workspace, '.opencode');
    return isWithin(roots.global, projectDirectory) || isWithin(projectDirectory, roots.global);
}
function sourceBoundary(filePath, roots) {
    const scope = sourceScope(filePath, roots);
    return scope === 'workspace'
        ? roots.workspace
        : scope === 'global' ? roots.globalBoundary : path.dirname(filePath);
}
function sourceMetadata(kind, scope, filePath, exists, name) {
    const normalized = path.resolve(filePath);
    const id = (0, node_crypto_1.createHash)('sha256').update(`${kind}\0${scope}\0${pathKey(normalized)}`).digest('hex');
    return {
        id,
        kind,
        scope,
        name: name?.trim() || (kind === 'skill' ? path.basename(path.dirname(normalized)) : path.basename(normalized)),
        path: normalized,
        exists
    };
}
async function discoverFile(discovery, kind, filePath, name) {
    const key = `${kind}:${pathKey(filePath)}`;
    if (discovery.sources.has(key)) {
        if (name) {
            discovery.sources.get(key).name = name;
        }
        return true;
    }
    try {
        const stat = await fs.lstat(filePath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
            addError(discovery, 'A resource source was skipped because it is not a regular file.');
            return true;
        }
        const source = sourceMetadata(kind, sourceScope(filePath, discovery.roots), filePath, true, name);
        await registerAuthority(source, sourceBoundary(filePath, discovery.roots));
        addMetadata(discovery, source);
        return true;
    }
    catch (error) {
        if (!isNodeError(error, 'ENOENT') && !isNodeError(error, 'ENOTDIR')) {
            addError(discovery, 'A resource source could not be safely inspected.');
            return true;
        }
        return false;
    }
}
async function discoverMissingConfig(discovery, filePath) {
    try {
        if (await pathExists(filePath)) {
            await discoverFile(discovery, 'config', filePath);
            return;
        }
        const source = sourceMetadata('config', sourceScope(filePath, discovery.roots), filePath, false);
        await registerAuthority(source, sourceBoundary(filePath, discovery.roots));
        addMetadata(discovery, source);
    }
    catch {
        addError(discovery, 'A resource configuration directory is unavailable or unsafe.');
    }
}
function addMetadata(discovery, source) {
    if (discovery.sources.size >= MAX_SOURCES) {
        discovery.snapshot.truncated = true;
        return;
    }
    const key = source.path ? `${source.kind}:${pathKey(source.path)}` : source.id;
    discovery.sources.set(key, source);
}
function addError(discovery, message) {
    if (discovery.snapshot.errors.length < MAX_DIAGNOSTICS && !discovery.snapshot.errors.includes(message)) {
        discovery.snapshot.errors.push(message);
    }
}
async function scanDefinitions(discovery, kind, directory, depth) {
    if (discovery.visited >= MAX_SCAN_ENTRIES || discovery.sources.size >= MAX_SOURCES) {
        discovery.snapshot.truncated = true;
        return;
    }
    try {
        await assertSafePath(directory, sourceBoundary(directory, discovery.roots));
        const stat = await fs.lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
            addError(discovery, 'A resource directory was skipped because it is not a regular directory.');
            return;
        }
        const entries = await fs.opendir(directory);
        for await (const entry of entries) {
            discovery.visited += 1;
            if (discovery.visited > MAX_SCAN_ENTRIES || discovery.sources.size >= MAX_SOURCES) {
                discovery.snapshot.truncated = true;
                break;
            }
            const filePath = path.join(directory, entry.name);
            if (entry.isSymbolicLink()) {
                addError(discovery, 'A symbolic link in a resource directory was skipped.');
            }
            else if (entry.isDirectory()) {
                if (depth < MAX_SCAN_DEPTH) {
                    await scanDefinitions(discovery, kind, filePath, depth + 1);
                }
                else {
                    discovery.snapshot.truncated = true;
                }
            }
            else if (entry.isFile() && kind === 'agents' && /\.md$/i.test(entry.name)) {
                await discoverFile(discovery, 'agent', filePath);
            }
            else if (entry.isFile() && kind === 'skills'
                && (entry.name === 'SKILL.md' || (depth === 0 && /\.md$/i.test(entry.name) && !/^readme\.md$/i.test(entry.name)))) {
                await discoverFile(discovery, 'skill', filePath, depth === 0 ? entry.name : undefined);
            }
        }
    }
    catch (error) {
        if (!isNodeError(error, 'ENOENT') && !isNodeError(error, 'ENOTDIR')) {
            addError(discovery, 'A resource directory could not be safely inspected.');
        }
    }
}
async function registerAuthority(source, boundary) {
    const filePath = source.path;
    const realBoundary = await assertSafePath(filePath, boundary);
    authorities.delete(source.id);
    authorities.set(source.id, {
        path: filePath,
        kind: source.kind,
        scope: source.scope,
        boundary: path.resolve(boundary),
        realBoundary
    });
    if (authorities.size > MAX_AUTHORITIES) {
        authorities.delete(authorities.keys().next().value);
    }
}
function authorityFor(source) {
    const authority = authorities.get(source.id);
    if (!authority || !source.path || pathKey(source.path) !== pathKey(authority.path)
        || source.kind !== authority.kind || source.scope !== authority.scope) {
        throw new Error('The resource source is invalid. Refresh the configuration list.');
    }
    return authority;
}
async function assertSafePath(filePath, boundary) {
    const absoluteBoundary = path.resolve(boundary);
    const absolutePath = path.resolve(filePath);
    if (!isWithin(absoluteBoundary, absolutePath)) {
        throw new Error('The resource path is outside its allowed directory.');
    }
    let existingBoundary = absoluteBoundary;
    while (!await pathExists(existingBoundary)) {
        const parent = path.dirname(existingBoundary);
        if (parent === existingBoundary) {
            throw new Error('The resource root is unavailable.');
        }
        existingBoundary = parent;
    }
    const boundaryStat = await fs.lstat(existingBoundary);
    if (!boundaryStat.isDirectory() || boundaryStat.isSymbolicLink()) {
        throw new Error('Symbolic links cannot be used as resource directories.');
    }
    const canonicalAnchor = await fs.realpath(existingBoundary);
    const relativeBoundary = path.relative(existingBoundary, absoluteBoundary);
    const realBoundary = path.resolve(canonicalAnchor, relativeBoundary);
    const relative = path.relative(existingBoundary, absolutePath);
    let current = existingBoundary;
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        let stat;
        try {
            stat = await fs.lstat(current);
        }
        catch (error) {
            if (isNodeError(error, 'ENOENT')) {
                continue;
            }
            throw error;
        }
        if (stat.isSymbolicLink()) {
            throw new Error('Symbolic links cannot be used as resource sources.');
        }
        const realCurrent = await fs.realpath(current);
        const expectedCurrent = path.resolve(canonicalAnchor, path.relative(existingBoundary, current));
        if (pathKey(realCurrent) !== pathKey(expectedCurrent)) {
            throw new Error('The resource path escapes its allowed directory.');
        }
        if (pathKey(current) !== pathKey(absolutePath) && !stat.isDirectory()) {
            throw new Error('The resource parent must be a directory.');
        }
    }
    return realBoundary;
}
function isWithin(root, target) {
    const relative = path.relative(path.resolve(root), path.resolve(target));
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
function pathKey(value) {
    const normalized = path.resolve(value);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
async function pathExists(filePath) {
    try {
        await fs.lstat(filePath);
        return true;
    }
    catch (error) {
        if (isNodeError(error, 'ENOENT') || isNodeError(error, 'ENOTDIR')) {
            return false;
        }
        throw error;
    }
}
function assertSlug(name) {
    if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64
        || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
        throw new Error('Use a single lowercase ASCII resource name containing letters, numbers, and hyphens.');
    }
}
async function readBoundedConfig(source) {
    const handle = await fs.open(source.path, 'r');
    try {
        const original = await handle.stat();
        await assertResourceConfigurationSource(source);
        const current = await fs.lstat(source.path);
        if (!original.isFile() || !sameFileRevision(original, current)) {
            throw new Error('The configuration file changed before validation.');
        }
        if (original.size > MAX_CONFIG_BYTES) {
            return null;
        }
        const chunks = [];
        let size = 0;
        while (size <= MAX_CONFIG_BYTES) {
            const buffer = Buffer.alloc(Math.min(64 * 1024, MAX_CONFIG_BYTES + 1 - size));
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
            if (bytesRead === 0) {
                break;
            }
            chunks.push(buffer.subarray(0, bytesRead));
            size += bytesRead;
        }
        await assertResourceConfigurationSource(source);
        const after = await fs.lstat(source.path);
        const handleAfter = await handle.stat();
        if (!sameFileRevision(original, after) || !sameFileRevision(original, handleAfter)) {
            throw new Error('The configuration file changed during validation.');
        }
        return size > MAX_CONFIG_BYTES ? null : Buffer.concat(chunks, size).toString('utf8');
    }
    finally {
        await handle.close();
    }
}
function sameFileRevision(left, right) {
    return left.dev === right.dev && left.ino === right.ino && left.size === right.size
        && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}
function getJsoncParser() {
    if (!jsoncParser) {
        try {
            jsoncParser = require(path.join(__dirname, 'vendor', 'jsonc-parser', 'main.js'));
        }
        catch {
            jsoncParser = require('jsonc-parser');
        }
    }
    return jsoncParser;
}
function offsetLocation(text, offset) {
    const before = text.slice(0, Math.max(0, offset));
    const lines = before.split(/\r?\n/);
    return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 };
}
function isNodeError(error, code) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
//# sourceMappingURL=resourceConfiguration.js.map