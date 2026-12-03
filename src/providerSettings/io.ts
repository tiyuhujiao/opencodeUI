import type { ProviderSettingsDraft, ProviderSettingsScope } from '../shared/protocol';
import { providerDraftToConfig, providerV2DraftToConfig, providerConfigRoot, resolveProviderConfigVersion } from './draftConversion';
import { validateProviderDraft } from './draftValidation';
import { asObject, isValidConfigMapKey, jsonEqual } from './draftUtils';
import { ProviderConfigConflictError, ProviderConfigParseError } from './types';
import type { JsonObject, JsoncParser, ProviderConfigDocument, ProviderConfigSource, ProviderConfigTarget, ProviderSettingsPathOptions } from './types';
import type { FormattingOptions, ParseError } from 'jsonc-parser';
import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';

let jsoncParser: JsoncParser | undefined;

export const MISSING_REVISION = "missing";

export const MAX_CONFIG_BYTES = 5 * 1024 * 1024;

export function resolveProviderConfigTarget(
	scope: ProviderSettingsScope,
	options: ProviderSettingsPathOptions = {},
): ProviderConfigTarget {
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

export async function readProviderConfigDocument(
	scope: ProviderSettingsScope,
	options: ProviderSettingsPathOptions = {},
): Promise<ProviderConfigDocument> {
	const target = resolveProviderConfigTarget(scope, options);
	if (!target.path) {
		return {
			...target,
			exists: false,
			revision: MISSING_REVISION,
			raw: "",
			config: {},
			sources: [],
		};
	}

	const sourcePaths = discoverProviderConfigPaths(scope, options);
	const sources: ProviderConfigSource[] = [];
	let selected: Awaited<ReturnType<typeof readConfigSource>> | undefined;
	// 只保留所选文件正文，不在内存中同时保存最多 128 份完整配置。
	for (const sourcePath of sourcePaths) {
		const document = await readConfigSource(sourcePath);
		sources.push({
			path: sourcePath,
			revision: document.revision,
			providerIds: [...new Set([
				...Object.keys(asObject(document.config.provider) ?? {}),
				...Object.keys(asObject(document.config.providers) ?? {}),
			])],
		});
		if (sameConfigPath(sourcePath, target.path)) selected = document;
	}
	if (!selected) throw new Error("配置来源已变化，请刷新设置后重试。");
	return { ...target, ...selected, sources };
}

export async function saveProviderConfigDraft(
	scope: ProviderSettingsScope,
	expectedRevision: string,
	draft: ProviderSettingsDraft,
	options: ProviderSettingsPathOptions = {},
): Promise<ProviderConfigDocument> {
	const document = await readProviderConfigDocument(scope, options);
	assertWritableTarget(document);
	assertRevision(document, expectedRevision);
	if (draft.originalId && draft.originalId !== draft.id) {
		throw new Error("已有 provider 的 ID 不可直接改名。请新建 provider，再删除旧配置。");
	}

	const configVersion = resolveProviderConfigVersion(
		document.config,
		draft.id,
		options.configVersion,
	);
	validateProviderDraft(draft, configVersion);
	const providerRoot = providerConfigRoot(configVersion);
	const providers = asObject(document.config[providerRoot]) ?? {};
	const existingProvider = asObject(providers[draft.id]) ?? {};
	const desiredProvider =
		configVersion === "v2"
			? providerV2DraftToConfig(draft, existingProvider)
			: providerDraftToConfig(draft, existingProvider);
	const nextRaw = patchConfigRaw(
		document.raw,
		[providerRoot, draft.id],
		existingProvider,
		desiredProvider,
	);
	await assertRevisionUnchanged(document);
	assertCurrentSource(document, options);
	await writeFileAtomically(document.path, nextRaw);
	return readProviderConfigDocument(scope, options);
}

export async function deleteProviderConfigDraft(
	scope: ProviderSettingsScope,
	expectedRevision: string,
	providerId: string,
	options: ProviderSettingsPathOptions = {},
): Promise<ProviderConfigDocument> {
	if (!isValidConfigMapKey(providerId, 512)) {
		throw new Error("Provider ID 无效。");
	}
	const document = await readProviderConfigDocument(scope, options);
	assertWritableTarget(document);
	assertRevision(document, expectedRevision);
	const sections = [
		{ root: "providers", providers: asObject(document.config.providers) },
		{ root: "provider", providers: asObject(document.config.provider) },
	].filter(
		(section): section is { root: string; providers: JsonObject } =>
			Boolean(section.providers) && providerId in section.providers!,
	);
	if (sections.length === 0) {
		return document;
	}

	let nextRaw = document.raw;
	for (const section of sections) {
		nextRaw = patchConfigRaw(
			nextRaw,
			[section.root, providerId],
			section.providers[providerId],
			undefined,
		);
	}
	await assertRevisionUnchanged(document);
	assertCurrentSource(document, options);
	await writeFileAtomically(document.path, nextRaw);
	return readProviderConfigDocument(scope, options);
}

export async function ensureProviderConfigFile(
	scope: ProviderSettingsScope,
	options: ProviderSettingsPathOptions = {},
): Promise<ProviderConfigDocument> {
	const document = await readProviderConfigDocument(scope, options);
	assertWritableTarget(document);
	if (document.exists) {
		return document;
	}

	await fs.promises.mkdir(path.dirname(document.path), { recursive: true });
	assertCurrentSource(document, options);
	try {
		await fs.promises.writeFile(
			document.path,
			'{\n  "$schema": "https://opencode.ai/config.json"\n}\n',
			{ encoding: "utf8", flag: "wx" },
		);
	} catch (error) {
		if (!isNodeError(error, "EEXIST")) {
			throw error;
		}
	}
	return readProviderConfigDocument(scope, options);
}

export function parseConfigObject(raw: string, filePath: string): JsonObject {
	const body = stripBom(raw);
	if (!body.trim()) {
		return {};
	}
	const parser = getJsoncParser();
	const errors: ParseError[] = [];
	const parsed = parser.parse(body, errors, { allowTrailingComma: true, disallowComments: false }) as unknown;
	if (errors.length > 0) {
		const first = errors[0];
		const location = offsetToLocation(body, first.offset);
		const code = parser.printParseErrorCode(first.error);
		throw new ProviderConfigParseError(
			`${path.basename(filePath)}:${String(location.line)}:${String(location.column)} JSONC 解析失败（${code}）。`,
			filePath,
			location.line,
			location.column,
		);
	}
	if (!asObject(parsed)) {
		throw new ProviderConfigParseError(
			`${path.basename(filePath)} 的根值必须是对象。`,
			filePath,
			1,
			1,
		);
	}
	return parsed as JsonObject;
}

export function patchConfigRaw(
	raw: string,
	propertyPath: Array<string | number>,
	existingValue: unknown,
	desiredValue: unknown,
): string {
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

export function patchJsonValue(
	parser: JsoncParser,
	text: string,
	propertyPath: Array<string | number>,
	existingValue: unknown,
	desiredValue: unknown,
	formatting: FormattingOptions,
): string {
	if (jsonEqual(existingValue, desiredValue)) {
		return text;
	}
	const existingObject = asObject(existingValue);
	const desiredObject = asObject(desiredValue);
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

export function deleteJsonProperty(
	parser: JsoncParser,
	text: string,
	propertyPath: Array<string | number>,
): string | undefined {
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

export async function writeFileAtomically(filePath: string, raw: string): Promise<void> {
	await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
	const tempPath = path.join(
		path.dirname(filePath),
		`.${path.basename(filePath)}.${String(process.pid)}.${randomBytes(6).toString("hex")}.tmp`,
	);
	try {
		await fs.promises.writeFile(tempPath, raw, { encoding: "utf8", flag: "wx" });
		await fs.promises.rename(tempPath, filePath);
	} finally {
		await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
	}
}

export async function assertRevisionUnchanged(document: ProviderConfigDocument): Promise<void> {
	let raw = "";
	let exists = true;
	try {
		raw = await fs.promises.readFile(document.path, "utf8");
	} catch (error) {
		if (isNodeError(error, "ENOENT")) {
			exists = false;
		} else {
			throw error;
		}
	}
	if (revisionFor(raw, exists) !== document.revision) {
		throw new ProviderConfigConflictError(document.path);
	}
}

export function assertCurrentSource(document: ProviderConfigDocument, options: ProviderSettingsPathOptions): void {
	if (!sameConfigPath(resolveProviderConfigTarget(document.scope, options).path, document.path)) {
		throw new ProviderConfigConflictError(document.path);
	}
}

export function assertWritableTarget(document: ProviderConfigDocument): void {
	if (!document.path || (document.scope === "workspace" && !document.workspaceAvailable)) {
		throw new Error("当前没有打开的工作区，无法写入工作区 opencode.json。");
	}
}

export function assertRevision(document: ProviderConfigDocument, expectedRevision: string): void {
	if (document.revision !== expectedRevision) {
		throw new ProviderConfigConflictError(document.path);
	}
}

export function discoverProviderConfigPaths(scope: ProviderSettingsScope, options: ProviderSettingsPathOptions): string[] {
	const env = options.env ?? process.env;
	const home = options.homeDir ?? homedir();
	const globalRoot = path.resolve(options.configVersion === "v2" && env.OPENCODE_CONFIG_DIR?.trim()
		? env.OPENCODE_CONFIG_DIR.trim()
		: path.join(env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), "opencode"));
	const workspace = options.workspaceFolder?.trim();
	const explicit = env.OPENCODE_CONFIG?.trim();
	const explicitPath = explicit ? path.resolve(workspace || process.cwd(), explicit) : undefined;
	const names = ["opencode.json", "opencode.jsonc"];
	let candidates: string[];
	let fallback: string;
	if (scope === "global") {
		candidates = names.map((name) => path.join(globalRoot, name));
		if (options.configVersion !== "v2" && env.OPENCODE_CONFIG_DIR?.trim()) {
			candidates.push(...names.map((name) => path.resolve(env.OPENCODE_CONFIG_DIR!.trim(), name)));
		}
		if (explicitPath) candidates.push(explicitPath);
		fallback = path.join(globalRoot, "opencode.json");
	} else {
		if (!workspace) return [];
		const ancestors: string[] = [];
		for (let current = path.resolve(workspace); ; current = path.dirname(current)) {
			ancestors.unshift(current);
			if (path.dirname(current) === current) break;
		}
		// 原生先加载各祖先目录中的直接配置，再加载祖先 .opencode 目录。
		// 同目录 JSONC 覆盖 JSON；编辑时不能把这些文件合并写回。
		candidates = [
			...ancestors.flatMap((directory) => names.map((name) => path.join(directory, name))),
			...ancestors.flatMap((directory) => names.map((name) => path.join(directory, ".opencode", name))),
		].filter((item) => !sameConfigPath(path.dirname(item), globalRoot)
			&& (!explicitPath || !sameConfigPath(item, explicitPath)));
		fallback = path.resolve(workspace, "opencode.json");
		if (sameConfigPath(path.dirname(fallback), globalRoot)) return [];
	}
	const existing = [...new Map(candidates.filter(isExistingConfigFile).reverse().map((item) => [configPathKey(item), item])).values()].reverse();
	if (existing.length > 128) throw new Error("配置来源超过 128 个，无法安全地在设置页中编辑。");
	return existing.length ? existing : [fallback];
}

export function configPathKey(value: string): string {
	const resolved = path.resolve(value);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function sameConfigPath(left: string, right: string): boolean {
	return Boolean(left && right) && configPathKey(left) === configPathKey(right);
}

export function isExistingConfigFile(value: string): boolean {
	try {
		return fs.statSync(value).isFile();
	} catch (error) {
		if (isNodeError(error, "ENOENT") || isNodeError(error, "ENOTDIR")) return false;
		throw error;
	}
}

export async function readConfigSource(filePath: string): Promise<Pick<ProviderConfigDocument, "raw" | "exists" | "revision" | "config">> {
	let raw = "";
	let exists = true;
	try {
		const stat = await fs.promises.stat(filePath);
		if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) throw new Error("配置文件不是普通文件或超过 5 MB。");
		raw = await fs.promises.readFile(filePath, "utf8");
	} catch (error) {
		if (isNodeError(error, "ENOENT")) exists = false;
		else throw error;
	}
	if (Buffer.byteLength(raw, "utf8") > MAX_CONFIG_BYTES) throw new Error("配置文件超过 5 MB。");
	return { raw, exists, revision: revisionFor(raw, exists), config: parseConfigObject(raw, filePath) };
}

export function getJsoncParser(): JsoncParser {
	if (jsoncParser) {
		return jsoncParser;
	}
	try {
		jsoncParser = require(path.join(__dirname, "vendor", "jsonc-parser", "main.js")) as JsoncParser;
	} catch {
		jsoncParser = require("jsonc-parser") as JsoncParser;
	}
	return jsoncParser;
}

export function revisionFor(raw: string, exists: boolean): string {
	return exists ? createHash("sha256").update(raw, "utf8").digest("hex") : MISSING_REVISION;
}

export function stripBom(value: string): string {
	return value.startsWith("\uFEFF") ? value.slice(1) : value;
}

export function detectFormatting(value: string): FormattingOptions {
	const eol = value.includes("\r\n") ? "\r\n" : "\n";
	const indent = value.match(/(?:^|\r?\n)([\t ]+)["}]/)?.[1] ?? "  ";
	return {
		insertSpaces: !indent.includes("\t"),
		tabSize: indent.includes("\t") ? 1 : Math.max(1, indent.length),
		eol,
	};
}

export function ensureFinalNewline(value: string, eol = "\n"): string {
	return value.endsWith("\n") ? value : `${value}${eol}`;
}

export function offsetToLocation(value: string, offset: number): { line: number; column: number } {
	const before = value.slice(0, Math.max(0, offset));
	const lines = before.split(/\r?\n/);
	return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

export function isNodeError(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === code;
}
