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
exports.MAX_CONFIG_BYTES = exports.MISSING_REVISION = void 0;
exports.resolveProviderConfigTarget = resolveProviderConfigTarget;
exports.readProviderConfigDocument = readProviderConfigDocument;
exports.saveProviderConfigDraft = saveProviderConfigDraft;
exports.deleteProviderConfigDraft = deleteProviderConfigDraft;
exports.ensureProviderConfigFile = ensureProviderConfigFile;
exports.parseConfigObject = parseConfigObject;
exports.patchConfigRaw = patchConfigRaw;
exports.patchJsonValue = patchJsonValue;
exports.deleteJsonProperty = deleteJsonProperty;
exports.writeFileAtomically = writeFileAtomically;
exports.assertRevisionUnchanged = assertRevisionUnchanged;
exports.assertCurrentSource = assertCurrentSource;
exports.assertWritableTarget = assertWritableTarget;
exports.assertRevision = assertRevision;
exports.discoverProviderConfigPaths = discoverProviderConfigPaths;
exports.configPathKey = configPathKey;
exports.sameConfigPath = sameConfigPath;
exports.isExistingConfigFile = isExistingConfigFile;
exports.readConfigSource = readConfigSource;
exports.getJsoncParser = getJsoncParser;
exports.revisionFor = revisionFor;
exports.stripBom = stripBom;
exports.detectFormatting = detectFormatting;
exports.ensureFinalNewline = ensureFinalNewline;
exports.offsetToLocation = offsetToLocation;
exports.isNodeError = isNodeError;
const draftConversion_1 = require("./draftConversion");
const draftValidation_1 = require("./draftValidation");
const draftUtils_1 = require("./draftUtils");
const types_1 = require("./types");
const node_crypto_1 = require("node:crypto");
const fs = __importStar(require("node:fs"));
const node_os_1 = require("node:os");
const path = __importStar(require("node:path"));
let jsoncParser;
exports.MISSING_REVISION = "missing";
exports.MAX_CONFIG_BYTES = 5 * 1024 * 1024;
function resolveProviderConfigTarget(scope, options = {}) {
    const candidates = discoverProviderConfigPaths(scope, options);
    const existing = candidates.filter(isExistingConfigFile);
    const defaultPath = existing.at(-1) ?? candidates.at(-1) ?? "";
    const selected = options.sourcePath === undefined ? defaultPath : path.resolve(options.sourcePath);
    // 不把 Webview 传入的原始路径当作授权；宿主只能从重新发现的来源中选择。
    if (options.sourcePath !== undefined && ![...existing, defaultPath].some((item) => sameConfigPath(item, selected))) {
        throw new Error("配置来源已变化或不属于当前作用域，请刷新设置后重试。");
    }
    const custom = (options.env ?? process.env).OPENCODE_CONFIG?.trim();
    const customPath = custom ? path.resolve(options.workspaceFolder || process.cwd(), custom) : undefined;
    return {
        scope,
        path: selected,
        workspaceAvailable: Boolean(options.workspaceFolder?.trim()),
        ...(scope === "global" && customPath && sameConfigPath(selected, customPath) ? { customConfigPath: customPath } : {}),
    };
}
async function readProviderConfigDocument(scope, options = {}) {
    const target = resolveProviderConfigTarget(scope, options);
    if (!target.path) {
        return {
            ...target,
            exists: false,
            revision: exports.MISSING_REVISION,
            raw: "",
            config: {},
            sources: [],
        };
    }
    const sourcePaths = discoverProviderConfigPaths(scope, options);
    const sources = [];
    let selected;
    // 只保留所选文件正文，不在内存中同时保存最多 128 份完整配置。
    for (const sourcePath of sourcePaths) {
        const document = await readConfigSource(sourcePath);
        sources.push({
            path: sourcePath,
            revision: document.revision,
            providerIds: [...new Set([
                    ...Object.keys((0, draftUtils_1.asObject)(document.config.provider) ?? {}),
                    ...Object.keys((0, draftUtils_1.asObject)(document.config.providers) ?? {}),
                ])],
        });
        if (sameConfigPath(sourcePath, target.path))
            selected = document;
    }
    if (!selected)
        throw new Error("配置来源已变化，请刷新设置后重试。");
    return { ...target, ...selected, sources };
}
async function saveProviderConfigDraft(scope, expectedRevision, draft, options = {}) {
    const document = await readProviderConfigDocument(scope, options);
    assertWritableTarget(document);
    assertRevision(document, expectedRevision);
    if (draft.originalId && draft.originalId !== draft.id) {
        throw new Error("已有 provider 的 ID 不可直接改名。请新建 provider，再删除旧配置。");
    }
    const configVersion = (0, draftConversion_1.resolveProviderConfigVersion)(document.config, draft.id, options.configVersion);
    (0, draftValidation_1.validateProviderDraft)(draft, configVersion);
    const providerRoot = (0, draftConversion_1.providerConfigRoot)(configVersion);
    const providers = (0, draftUtils_1.asObject)(document.config[providerRoot]) ?? {};
    const existingProvider = (0, draftUtils_1.asObject)(providers[draft.id]) ?? {};
    const desiredProvider = configVersion === "v2"
        ? (0, draftConversion_1.providerV2DraftToConfig)(draft, existingProvider)
        : (0, draftConversion_1.providerDraftToConfig)(draft, existingProvider);
    const nextRaw = patchConfigRaw(document.raw, [providerRoot, draft.id], existingProvider, desiredProvider);
    await assertRevisionUnchanged(document);
    assertCurrentSource(document, options);
    await writeFileAtomically(document.path, nextRaw);
    return readProviderConfigDocument(scope, options);
}
async function deleteProviderConfigDraft(scope, expectedRevision, providerId, options = {}) {
    if (!(0, draftUtils_1.isValidConfigMapKey)(providerId, 512)) {
        throw new Error("Provider ID 无效。");
    }
    const document = await readProviderConfigDocument(scope, options);
    assertWritableTarget(document);
    assertRevision(document, expectedRevision);
    const sections = [
        { root: "providers", providers: (0, draftUtils_1.asObject)(document.config.providers) },
        { root: "provider", providers: (0, draftUtils_1.asObject)(document.config.provider) },
    ].filter((section) => Boolean(section.providers) && providerId in section.providers);
    if (sections.length === 0) {
        return document;
    }
    let nextRaw = document.raw;
    for (const section of sections) {
        nextRaw = patchConfigRaw(nextRaw, [section.root, providerId], section.providers[providerId], undefined);
    }
    await assertRevisionUnchanged(document);
    assertCurrentSource(document, options);
    await writeFileAtomically(document.path, nextRaw);
    return readProviderConfigDocument(scope, options);
}
async function ensureProviderConfigFile(scope, options = {}) {
    const document = await readProviderConfigDocument(scope, options);
    assertWritableTarget(document);
    if (document.exists) {
        return document;
    }
    await fs.promises.mkdir(path.dirname(document.path), { recursive: true });
    assertCurrentSource(document, options);
    try {
        await fs.promises.writeFile(document.path, '{\n  "$schema": "https://opencode.ai/config.json"\n}\n', { encoding: "utf8", flag: "wx" });
    }
    catch (error) {
        if (!isNodeError(error, "EEXIST")) {
            throw error;
        }
    }
    return readProviderConfigDocument(scope, options);
}
function parseConfigObject(raw, filePath) {
    const body = stripBom(raw);
    if (!body.trim()) {
        return {};
    }
    const parser = getJsoncParser();
    const errors = [];
    const parsed = parser.parse(body, errors, { allowTrailingComma: true, disallowComments: false });
    if (errors.length > 0) {
        const first = errors[0];
        const location = offsetToLocation(body, first.offset);
        const code = parser.printParseErrorCode(first.error);
        throw new types_1.ProviderConfigParseError(`${path.basename(filePath)}:${String(location.line)}:${String(location.column)} JSONC 解析失败（${code}）。`, filePath, location.line, location.column);
    }
    if (!(0, draftUtils_1.asObject)(parsed)) {
        throw new types_1.ProviderConfigParseError(`${path.basename(filePath)} 的根值必须是对象。`, filePath, 1, 1);
    }
    return parsed;
}
function patchConfigRaw(raw, propertyPath, existingValue, desiredValue) {
    const parser = getJsoncParser();
    const hasBom = raw.startsWith("\uFEFF");
    let body = stripBom(raw);
    if (!body.trim()) {
        body = "{}\n";
    }
    const formatting = detectFormatting(body);
    const nextBody = patchJsonValue(parser, body, propertyPath, existingValue, desiredValue, formatting);
    parseConfigObject(nextBody, "opencode.json");
    return `${hasBom ? "\uFEFF" : ""}${ensureFinalNewline(nextBody, formatting.eol)}`;
}
function patchJsonValue(parser, text, propertyPath, existingValue, desiredValue, formatting) {
    if ((0, draftUtils_1.jsonEqual)(existingValue, desiredValue)) {
        return text;
    }
    const existingObject = (0, draftUtils_1.asObject)(existingValue);
    const desiredObject = (0, draftUtils_1.asObject)(desiredValue);
    if (existingObject && desiredObject) {
        let next = text;
        for (const key of Object.keys(existingObject)) {
            if (!(key in desiredObject)) {
                next = patchJsonValue(parser, next, [...propertyPath, key], existingObject[key], undefined, formatting);
            }
        }
        for (const [key, value] of Object.entries(desiredObject)) {
            next = patchJsonValue(parser, next, [...propertyPath, key], existingObject[key], value, formatting);
        }
        return next;
    }
    if (desiredValue === undefined) {
        const deleted = deleteJsonProperty(parser, text, propertyPath);
        if (deleted !== undefined) {
            return deleted;
        }
    }
    const edits = parser.modify(text, propertyPath, desiredValue, { formattingOptions: formatting });
    return parser.applyEdits(text, edits);
}
function deleteJsonProperty(parser, text, propertyPath) {
    const key = propertyPath.at(-1);
    if (typeof key !== "string") {
        return undefined;
    }
    const root = parser.parseTree(text);
    const parent = root ? parser.findNodeAtLocation(root, propertyPath.slice(0, -1)) : undefined;
    if (parent?.type !== "object" || !parent.children) {
        return undefined;
    }
    const properties = parent.children;
    const index = properties.findIndex((property) => property.children?.[0]?.value === key);
    if (index < 0) {
        return undefined;
    }
    const property = properties[index];
    const edits = [{ offset: property.offset, length: property.length, content: "" }];
    const adjacent = index < properties.length - 1 ? properties[index + 1] : properties[index - 1];
    if (adjacent) {
        const searchStart = index < properties.length - 1
            ? property.offset + property.length
            : adjacent.offset + adjacent.length;
        const searchEnd = index < properties.length - 1 ? adjacent.offset : property.offset;
        const comma = text.indexOf(",", searchStart);
        if (comma >= 0 && comma < searchEnd) {
            edits.push({ offset: comma, length: 1, content: "" });
        }
    }
    return parser.applyEdits(text, edits);
}
async function writeFileAtomically(filePath, raw) {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${String(process.pid)}.${(0, node_crypto_1.randomBytes)(6).toString("hex")}.tmp`);
    try {
        await fs.promises.writeFile(tempPath, raw, { encoding: "utf8", flag: "wx" });
        await fs.promises.rename(tempPath, filePath);
    }
    finally {
        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
    }
}
async function assertRevisionUnchanged(document) {
    let raw = "";
    let exists = true;
    try {
        raw = await fs.promises.readFile(document.path, "utf8");
    }
    catch (error) {
        if (isNodeError(error, "ENOENT")) {
            exists = false;
        }
        else {
            throw error;
        }
    }
    if (revisionFor(raw, exists) !== document.revision) {
        throw new types_1.ProviderConfigConflictError(document.path);
    }
}
function assertCurrentSource(document, options) {
    if (!sameConfigPath(resolveProviderConfigTarget(document.scope, options).path, document.path)) {
        throw new types_1.ProviderConfigConflictError(document.path);
    }
}
function assertWritableTarget(document) {
    if (!document.path || (document.scope === "workspace" && !document.workspaceAvailable)) {
        throw new Error("当前没有打开的工作区，无法写入工作区 opencode.json。");
    }
}
function assertRevision(document, expectedRevision) {
    if (document.revision !== expectedRevision) {
        throw new types_1.ProviderConfigConflictError(document.path);
    }
}
function discoverProviderConfigPaths(scope, options) {
    const env = options.env ?? process.env;
    const home = options.homeDir ?? (0, node_os_1.homedir)();
    const globalRoot = path.resolve(options.configVersion === "v2" && env.OPENCODE_CONFIG_DIR?.trim()
        ? env.OPENCODE_CONFIG_DIR.trim()
        : path.join(env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), "opencode"));
    const workspace = options.workspaceFolder?.trim();
    const explicit = env.OPENCODE_CONFIG?.trim();
    const explicitPath = explicit ? path.resolve(workspace || process.cwd(), explicit) : undefined;
    const names = ["opencode.json", "opencode.jsonc"];
    let candidates;
    let fallback;
    if (scope === "global") {
        candidates = names.map((name) => path.join(globalRoot, name));
        if (options.configVersion !== "v2" && env.OPENCODE_CONFIG_DIR?.trim()) {
            candidates.push(...names.map((name) => path.resolve(env.OPENCODE_CONFIG_DIR.trim(), name)));
        }
        if (explicitPath)
            candidates.push(explicitPath);
        fallback = path.join(globalRoot, "opencode.json");
    }
    else {
        if (!workspace)
            return [];
        const ancestors = [];
        for (let current = path.resolve(workspace);; current = path.dirname(current)) {
            ancestors.unshift(current);
            if (path.dirname(current) === current)
                break;
        }
        // 原生先加载各祖先目录中的直接配置，再加载祖先 .opencode 目录。
        // 同目录 JSONC 覆盖 JSON；编辑时不能把这些文件合并写回。
        candidates = [
            ...ancestors.flatMap((directory) => names.map((name) => path.join(directory, name))),
            ...ancestors.flatMap((directory) => names.map((name) => path.join(directory, ".opencode", name))),
        ].filter((item) => !sameConfigPath(path.dirname(item), globalRoot)
            && (!explicitPath || !sameConfigPath(item, explicitPath)));
        fallback = path.resolve(workspace, "opencode.json");
        if (sameConfigPath(path.dirname(fallback), globalRoot))
            return [];
    }
    const existing = [...new Map(candidates.filter(isExistingConfigFile).reverse().map((item) => [configPathKey(item), item])).values()].reverse();
    if (existing.length > 128)
        throw new Error("配置来源超过 128 个，无法安全地在设置页中编辑。");
    return existing.length ? existing : [fallback];
}
function configPathKey(value) {
    const resolved = path.resolve(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
function sameConfigPath(left, right) {
    return Boolean(left && right) && configPathKey(left) === configPathKey(right);
}
function isExistingConfigFile(value) {
    try {
        return fs.statSync(value).isFile();
    }
    catch (error) {
        if (isNodeError(error, "ENOENT") || isNodeError(error, "ENOTDIR"))
            return false;
        throw error;
    }
}
async function readConfigSource(filePath) {
    let raw = "";
    let exists = true;
    try {
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile() || stat.size > exports.MAX_CONFIG_BYTES)
            throw new Error("配置文件不是普通文件或超过 5 MB。");
        raw = await fs.promises.readFile(filePath, "utf8");
    }
    catch (error) {
        if (isNodeError(error, "ENOENT"))
            exists = false;
        else
            throw error;
    }
    if (Buffer.byteLength(raw, "utf8") > exports.MAX_CONFIG_BYTES)
        throw new Error("配置文件超过 5 MB。");
    return { raw, exists, revision: revisionFor(raw, exists), config: parseConfigObject(raw, filePath) };
}
function getJsoncParser() {
    if (jsoncParser) {
        return jsoncParser;
    }
    try {
        jsoncParser = require(path.join(__dirname, "vendor", "jsonc-parser", "main.js"));
    }
    catch {
        jsoncParser = require("jsonc-parser");
    }
    return jsoncParser;
}
function revisionFor(raw, exists) {
    return exists ? (0, node_crypto_1.createHash)("sha256").update(raw, "utf8").digest("hex") : exports.MISSING_REVISION;
}
function stripBom(value) {
    return value.startsWith("\uFEFF") ? value.slice(1) : value;
}
function detectFormatting(value) {
    const eol = value.includes("\r\n") ? "\r\n" : "\n";
    const indent = value.match(/(?:^|\r?\n)([\t ]+)["}]/)?.[1] ?? "  ";
    return {
        insertSpaces: !indent.includes("\t"),
        tabSize: indent.includes("\t") ? 1 : Math.max(1, indent.length),
        eol,
    };
}
function ensureFinalNewline(value, eol = "\n") {
    return value.endsWith("\n") ? value : `${value}${eol}`;
}
function offsetToLocation(value, offset) {
    const before = value.slice(0, Math.max(0, offset));
    const lines = before.split(/\r?\n/);
    return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}
function isNodeError(error, code) {
    return error instanceof Error && "code" in error && error.code === code;
}
//# sourceMappingURL=io.js.map