"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODEL_RESERVED_KEYS = exports.PROVIDER_V2_SETTINGS_RESERVED_KEYS = exports.PROVIDER_V2_RESERVED_KEYS = exports.PROVIDER_OPTION_RESERVED_KEYS = exports.PROVIDER_RESERVED_KEYS = exports.FORBIDDEN_JSON_KEYS = exports.ENV_NAME_PATTERN = void 0;
exports.variantsToV2Config = variantsToV2Config;
exports.parseCostTiers = parseCostTiers;
exports.parseJsonObject = parseJsonObject;
exports.assertSafeJson = assertSafeJson;
exports.headersToDraft = headersToDraft;
exports.headersFromDraft = headersFromDraft;
exports.validateHeaders = validateHeaders;
exports.isValidConfigMapKey = isValidConfigMapKey;
exports.withoutKeys = withoutKeys;
exports.prettyJson = prettyJson;
exports.stringArray = stringArray;
exports.nullableModalityArray = nullableModalityArray;
exports.normalizeInterleaved = normalizeInterleaved;
exports.normalizeModelStatus = normalizeModelStatus;
exports.parseEnvReference = parseEnvReference;
exports.stringValue = stringValue;
exports.nullableBoolean = nullableBoolean;
exports.nullableNumber = nullableNumber;
exports.numberFalseOrNull = numberFalseOrNull;
exports.asObject = asObject;
exports.assignString = assignString;
exports.assignStringArray = assignStringArray;
exports.assignNullable = assignNullable;
exports.assignOptionalString = assignOptionalString;
exports.assignOptionalValue = assignOptionalValue;
exports.compactObject = compactObject;
exports.normalizeOptionalHttpUrl = normalizeOptionalHttpUrl;
exports.jsonEqual = jsonEqual;
const protocol_1 = require("../shared/protocol");
const providerConfigSecrets_1 = require("../shared/providerConfigSecrets");
exports.ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
exports.FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);
exports.PROVIDER_RESERVED_KEYS = new Set([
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
exports.PROVIDER_OPTION_RESERVED_KEYS = new Set([
    "apiKey",
    "baseURL",
    "enterpriseUrl",
    "setCacheKey",
    "timeout",
    "headerTimeout",
    "chunkTimeout",
    "headers",
]);
exports.PROVIDER_V2_RESERVED_KEYS = new Set([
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
exports.PROVIDER_V2_SETTINGS_RESERVED_KEYS = new Set([
    "apiKey",
    "baseURL",
    "enterpriseUrl",
    "timeout",
    "headerTimeout",
    "chunkTimeout",
]);
exports.MODEL_RESERVED_KEYS = new Set([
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
function variantsToV2Config(value, nativeArray = false) {
    return Object.entries(value).flatMap(([id, rawVariant]) => {
        const variant = asObject(rawVariant);
        if (!variant || !isValidConfigMapKey(id, 512))
            throw new Error("每个 variant 都必须包含有效的 ID 和 JSON 对象。");
        if (variant.id !== undefined && variant.id !== id)
            throw new Error(`Variant ID 与键名不一致：${id}`);
        if (variant.disabled === true)
            return [];
        for (const key of ["settings", "headers", "body"]) {
            if (variant[key] !== undefined && !asObject(variant[key]))
                throw new Error(`Variant ${id} 的 ${key} 必须是 JSON 对象。`);
        }
        const clean = withoutKeys(variant, new Set(["id", "disabled"]));
        if (nativeArray || asObject(clean.settings))
            return [{ id, ...clean }];
        // 旧版扁平选项不能吞掉原生 headers/body 覆盖层。
        const settings = withoutKeys(clean, new Set(["headers", "body"]));
        return [{ id, ...(Object.keys(settings).length ? { settings } : {}),
                ...(asObject(clean.headers) ? { headers: clean.headers } : {}),
                ...(asObject(clean.body) ? { body: clean.body } : {}) }];
    });
}
function parseCostTiers(value, tieredOnly = true) {
    if (!(0, protocol_1.isProviderSettingsCostTiersJson)(value, tieredOnly))
        throw new Error("成本 tiers JSON 必须是合法数组，费用须为有限非负数，context 阈值须为正整数；tiers 不能包含标准档。");
    return JSON.parse(value);
}
function parseJsonObject(label, value, reserved) {
    if (value.length > 200000)
        throw new Error(`${label} 超过 200000 字符。`);
    const source = value.trim() || "{}";
    let parsed;
    try {
        parsed = JSON.parse(source);
    }
    catch {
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
function assertSafeJson(value, label) {
    if (typeof value === "number" && !Number.isFinite(value))
        throw new Error(`${label} 包含非有限数值。`);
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
        if (exports.FORBIDDEN_JSON_KEYS.has(key)) {
            throw new Error(`${label} 包含不允许的字段：${key}`);
        }
        assertSafeJson(child, label);
    }
}
function headersToDraft(value) {
    const headers = asObject(value);
    if (!headers) {
        return [];
    }
    return Object.entries(headers).map(([name, headerValue]) => {
        const text = typeof headerValue === "string" ? headerValue : JSON.stringify(headerValue);
        const sensitive = (0, providerConfigSecrets_1.isSensitiveProviderConfigKey)(name) && text.length > 0 && !(0, providerConfigSecrets_1.isEnvironmentReference)(text);
        return {
            name,
            value: sensitive ? "" : text,
            hasStoredValue: sensitive,
        };
    });
}
function headersFromDraft(headers, existingValue, label) {
    validateHeaders(headers, label);
    const existing = asObject(existingValue) ?? {};
    const existingByLowerName = new Map(Object.entries(existing).map(([name, value]) => [name.toLowerCase(), value]));
    const output = {};
    for (const header of headers) {
        const name = header.name.trim();
        if (header.value.length > 0) {
            output[name] = header.value;
            continue;
        }
        if (header.hasStoredValue) {
            const previous = existingByLowerName.get(name.toLowerCase());
            if (previous !== undefined)
                output[name] = previous;
        }
    }
    return output;
}
function validateHeaders(headers, label) {
    const names = new Set();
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
function isValidConfigMapKey(value, maxLength) {
    return Boolean(value)
        && value === value.trim()
        && value.length <= maxLength
        && !exports.FORBIDDEN_JSON_KEYS.has(value);
}
function withoutKeys(value, keys) {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.has(key)));
}
function prettyJson(value) {
    return JSON.stringify((0, providerConfigSecrets_1.redactProviderConfigSecrets)(value), null, 2);
}
function stringArray(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((item) => typeof item === "string");
}
function nullableModalityArray(value) {
    if (!Array.isArray(value)) {
        return null;
    }
    const allowed = new Set(["text", "audio", "image", "video", "pdf"]);
    return stringArray(value).filter((item) => allowed.has(item));
}
function normalizeInterleaved(value) {
    if (typeof value === "boolean" || typeof value === "string") {
        return value;
    }
    const object = asObject(value);
    return object && typeof object.field === "string" ? { field: object.field } : null;
}
function normalizeModelStatus(value) {
    return value === "alpha" || value === "beta" || value === "deprecated" || value === "active" ? value : "";
}
function parseEnvReference(value) {
    return value.match(/^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/)?.[1];
}
function stringValue(value) {
    return typeof value === "string" ? value : "";
}
function nullableBoolean(value) {
    return typeof value === "boolean" ? value : null;
}
function nullableNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function numberFalseOrNull(value) {
    return value === false ? false : nullableNumber(value);
}
function asObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}
function assignString(target, key, value) {
    if (value.trim()) {
        target[key] = value;
    }
}
function assignStringArray(target, key, values) {
    const normalized = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
    if (normalized.length > 0) {
        target[key] = normalized;
    }
}
function assignNullable(target, key, value) {
    if (value !== null && value !== undefined && value !== "") {
        target[key] = value;
    }
}
function assignOptionalString(target, key, value) {
    if (value.trim()) {
        target[key] = value;
    }
    else {
        delete target[key];
    }
}
function assignOptionalValue(target, key, value) {
    if (value === null || value === undefined || value === "") {
        delete target[key];
        return;
    }
    target[key] = value;
}
function compactObject(value) {
    return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== null && entry[1] !== undefined));
}
function normalizeOptionalHttpUrl(value) {
    const trimmed = value.trim();
    if (!trimmed) {
        return "";
    }
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "http:" || parsed.protocol === "https:"
            ? trimmed
            : "";
    }
    catch {
        return "";
    }
}
function jsonEqual(left, right) {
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
//# sourceMappingURL=draftUtils.js.map