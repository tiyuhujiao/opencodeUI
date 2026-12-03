import { isProviderSettingsCostTiersJson } from '../shared/protocol';
import type { ProviderSettingsHeader, ProviderSettingsModelDraft } from '../shared/protocol';
import { isEnvironmentReference, isSensitiveProviderConfigKey, redactProviderConfigSecrets } from '../shared/providerConfigSecrets';
import type { JsonObject } from './types';

export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const PROVIDER_RESERVED_KEYS = new Set([
	"id",
	"api",
	"name",
	"env",
	"npm",
	"whitelist",
	"blacklist",
	"options",
	"models",
]);

export const PROVIDER_OPTION_RESERVED_KEYS = new Set([
	"apiKey",
	"baseURL",
	"enterpriseUrl",
	"setCacheKey",
	"timeout",
	"headerTimeout",
	"chunkTimeout",
	"headers",
]);

export const PROVIDER_V2_RESERVED_KEYS = new Set([
	"canonical",
	"name",
	"env",
	"package",
	"compatibility",
	"settings",
	"headers",
	"body",
	"models",
]);

export const PROVIDER_V2_SETTINGS_RESERVED_KEYS = new Set([
	"apiKey",
	"baseURL",
	"enterpriseUrl",
	"timeout",
	"headerTimeout",
	"chunkTimeout",
]);

export const MODEL_RESERVED_KEYS = new Set([
	"id",
	"modelID",
	"name",
	"description",
	"family",
	"release_date",
	"releaseDate",
	"attachment",
	"reasoning",
	"temperature",
	"tool_call",
	"interleaved",
	"cost",
	"limit",
	"modalities",
	"experimental",
	"status",
	"provider",
	"package",
	"options",
	"settings",
	"headers",
	"body",
	"variants",
	"capabilities",
	"compatibility",
	"disabled",
]);

export function variantsToV2Config(value: JsonObject, nativeArray = false): JsonObject[] {
	return Object.entries(value).flatMap(([id, rawVariant]) => {
		const variant = asObject(rawVariant);
		if (!variant || !isValidConfigMapKey(id, 512)) throw new Error("每个 variant 都必须包含有效的 ID 和 JSON 对象。");
		if (variant.id !== undefined && variant.id !== id) throw new Error(`Variant ID 与键名不一致：${id}`);
		if (variant.disabled === true) return [];
		for (const key of ["settings", "headers", "body"]) {
			if (variant[key] !== undefined && !asObject(variant[key])) throw new Error(`Variant ${id} 的 ${key} 必须是 JSON 对象。`);
		}
		const clean = withoutKeys(variant, new Set(["id", "disabled"]));
		if (nativeArray || asObject(clean.settings)) return [{ id, ...clean }];
		// 旧版扁平选项不能吞掉原生 headers/body 覆盖层。
		const settings = withoutKeys(clean, new Set(["headers", "body"]));
		return [{ id, ...(Object.keys(settings).length ? { settings } : {}),
			...(asObject(clean.headers) ? { headers: clean.headers } : {}),
			...(asObject(clean.body) ? { body: clean.body } : {}) }];
	});
}

export function parseCostTiers(value: string, tieredOnly = true): JsonObject[] {
	if (!isProviderSettingsCostTiersJson(value, tieredOnly)) throw new Error("成本 tiers JSON 必须是合法数组，费用须为有限非负数，context 阈值须为正整数；tiers 不能包含标准档。");
	return JSON.parse(value) as JsonObject[];
}

export function parseJsonObject(label: string, value: string, reserved?: ReadonlySet<string>): JsonObject {
	if (value.length > 200_000) throw new Error(`${label} 超过 200000 字符。`);
	const source = value.trim() || "{}";
	let parsed: unknown;
	try {
		parsed = JSON.parse(source);
	} catch {
		throw new Error(`${label} 必须是有效的 JSON 对象。`);
	}
	const object = asObject(parsed);
	if (!object) {
		throw new Error(`${label} 必须是 JSON 对象。`);
	}
	assertSafeJson(object, label);
	if (reserved) {
		const collision = Object.keys(object).find((key) => reserved.has(key));
		if (collision) {
			throw new Error(`${label} 中的 ${collision} 已有专用表单字段，请不要重复填写。`);
		}
	}
	return object;
}

export function assertSafeJson(value: unknown, label: string): void {
	if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`${label} 包含非有限数值。`);
	if (Array.isArray(value)) {
		for (const item of value) {
			assertSafeJson(item, label);
		}
		return;
	}
	const object = asObject(value);
	if (!object) {
		return;
	}
	for (const [key, child] of Object.entries(object)) {
		if (FORBIDDEN_JSON_KEYS.has(key)) {
			throw new Error(`${label} 包含不允许的字段：${key}`);
		}
		assertSafeJson(child, label);
	}
}

export function headersToDraft(value: unknown): ProviderSettingsHeader[] {
	const headers = asObject(value);
	if (!headers) {
		return [];
	}
	return Object.entries(headers).map(([name, headerValue]) => {
		const text = typeof headerValue === "string" ? headerValue : JSON.stringify(headerValue);
		const sensitive = isSensitiveProviderConfigKey(name) && text.length > 0 && !isEnvironmentReference(text);
		return {
			name,
			value: sensitive ? "" : text,
			hasStoredValue: sensitive,
		};
	});
}

export function headersFromDraft(headers: ProviderSettingsHeader[], existingValue: unknown, label: string): JsonObject {
	validateHeaders(headers, label);
	const existing = asObject(existingValue) ?? {};
	const existingByLowerName = new Map(Object.entries(existing).map(([name, value]) => [name.toLowerCase(), value]));
	const output: JsonObject = {};
	for (const header of headers) {
		const name = header.name.trim();
		if (header.value.length > 0) {
			output[name] = header.value;
			continue;
		}
		if (header.hasStoredValue) {
			const previous = existingByLowerName.get(name.toLowerCase());
			if (previous !== undefined) output[name] = previous;
		}
	}
	return output;
}

export function validateHeaders(headers: ProviderSettingsHeader[], label: string): void {
	const names = new Set<string>();
	for (const header of headers) {
		const name = header.name.trim();
		if (!name) {
			throw new Error(`${label} 存在未填写名称的 header。`);
		}
		const normalized = name.toLowerCase();
		if (names.has(normalized)) {
			throw new Error(`${label} 的 header 名称重复：${name}`);
		}
		names.add(normalized);
	}
}

export function isValidConfigMapKey(value: string, maxLength: number): boolean {
	return Boolean(value)
		&& value === value.trim()
		&& value.length <= maxLength
		&& !FORBIDDEN_JSON_KEYS.has(value);
}

export function withoutKeys(value: JsonObject, keys: ReadonlySet<string>): JsonObject {
	return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.has(key)));
}

export function prettyJson(value: unknown): string {
	return JSON.stringify(redactProviderConfigSecrets(value), null, 2);
}

export function stringArray(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value.filter((item): item is string => typeof item === "string");
}

export function nullableModalityArray(value: unknown): ProviderSettingsModelDraft["modalities"]["input"] {
	if (!Array.isArray(value)) {
		return null;
	}
	type Modality = NonNullable<ProviderSettingsModelDraft["modalities"]["input"]>[number];
	const allowed: ReadonlySet<string> = new Set(["text", "audio", "image", "video", "pdf"]);
	return stringArray(value).filter((item): item is Modality => allowed.has(item));
}

export function normalizeInterleaved(value: unknown): ProviderSettingsModelDraft["interleaved"] {
	if (typeof value === "boolean" || typeof value === "string") {
		return value;
	}
	const object = asObject(value);
	return object && typeof object.field === "string" ? { field: object.field } : null;
}

export function normalizeModelStatus(value: unknown): ProviderSettingsModelDraft["status"] {
	return value === "alpha" || value === "beta" || value === "deprecated" || value === "active" ? value : "";
}

export function parseEnvReference(value: string): string | undefined {
	return value.match(/^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/)?.[1];
}

export function stringValue(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function nullableBoolean(value: unknown): boolean | null {
	return typeof value === "boolean" ? value : null;
}

export function nullableNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function numberFalseOrNull(value: unknown): number | false | null {
	return value === false ? false : nullableNumber(value);
}

export function asObject(value: unknown): JsonObject | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

export function assignString(target: JsonObject, key: string, value: string): void {
	if (value.trim()) {
		target[key] = value;
	}
}

export function assignStringArray(target: JsonObject, key: string, values: string[]): void {
	const normalized = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
	if (normalized.length > 0) {
		target[key] = normalized;
	}
}

export function assignNullable(target: JsonObject, key: string, value: unknown): void {
	if (value !== null && value !== undefined && value !== "") {
		target[key] = value;
	}
}

export function assignOptionalString(target: JsonObject, key: string, value: string): void {
	if (value.trim()) {
		target[key] = value;
	} else {
		delete target[key];
	}
}

export function assignOptionalValue(target: JsonObject, key: string, value: unknown): void {
	if (value === null || value === undefined || value === "") {
		delete target[key];
		return;
	}
	target[key] = value;
}

export function compactObject(value: JsonObject): JsonObject {
	return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== null && entry[1] !== undefined));
}

export function normalizeOptionalHttpUrl(value: string): string {
	const trimmed = value.trim();
	if (!trimmed) {
		return "";
	}
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === "http:" || parsed.protocol === "https:"
			? trimmed
			: "";
	} catch {
		return "";
	}
}

export function jsonEqual(left: unknown, right: unknown): boolean {
	if (Object.is(left, right)) {
		return true;
	}
	if (Array.isArray(left) && Array.isArray(right)) {
		return left.length === right.length && left.every((value, index) => jsonEqual(value, right[index]));
	}
	const leftObject = asObject(left);
	const rightObject = asObject(right);
	if (!leftObject || !rightObject) {
		return false;
	}
	const leftKeys = Object.keys(leftObject);
	const rightKeys = Object.keys(rightObject);
	return leftKeys.length === rightKeys.length
		&& leftKeys.every((key) => key in rightObject && jsonEqual(leftObject[key], rightObject[key]));
}
