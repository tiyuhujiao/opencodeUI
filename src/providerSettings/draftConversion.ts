import type { ProviderSettingsDraft, ProviderSettingsModelDraft } from '../shared/protocol';
import { restoreProviderConfigSecrets } from '../shared/providerConfigSecrets';
import { MODEL_RESERVED_KEYS, PROVIDER_OPTION_RESERVED_KEYS, PROVIDER_RESERVED_KEYS, PROVIDER_V2_RESERVED_KEYS, PROVIDER_V2_SETTINGS_RESERVED_KEYS, asObject, assertSafeJson, assignNullable, assignOptionalString, assignOptionalValue, assignString, assignStringArray, compactObject, headersFromDraft, headersToDraft, isValidConfigMapKey, normalizeInterleaved, normalizeModelStatus, normalizeOptionalHttpUrl, nullableBoolean, nullableModalityArray, nullableNumber, numberFalseOrNull, parseCostTiers, parseEnvReference, parseJsonObject, prettyJson, stringArray, stringValue, variantsToV2Config, withoutKeys } from './draftUtils';
import { validateProviderDraft } from './draftValidation';
import type { JsonObject, ProviderConfigVersion, ProviderDraftExtractionOptions } from './types';

export function providerConfigToDrafts(
	config: JsonObject,
	options: ProviderDraftExtractionOptions = {},
): ProviderSettingsDraft[] {
	const providers = asObject(config.provider);
	const nativeProviders = asObject(config.providers);
	if (!providers && !nativeProviders) {
		return [];
	}

	const connected = options.connectedProviderIds ?? new Set<string>();
	const storedCredentials = options.storedCredentialProviderIds ?? new Set<string>();
	const known = options.knownProviderIds ?? new Set<string>();
	const drafts: ProviderSettingsDraft[] = [];
	const seenProviderIds = new Set<string>();
	if (nativeProviders) {
		for (const [providerId, value] of Object.entries(nativeProviders)) {
			const provider = asObject(value);
			if (!provider) continue;
			seenProviderIds.add(providerId);
			drafts.push(
				providerV2ConfigToDraft(providerId, provider, {
					custom: known.size > 0 ? !known.has(providerId) : true,
					credential: {
						hasStoreValue: storedCredentials.has(providerId),
						connected: connected.has(providerId),
					},
				}),
			);
		}
	}
	if (!providers) {
		return drafts;
	}
	for (const [providerId, value] of Object.entries(providers)) {
		const provider = asObject(value);
		if (!provider || seenProviderIds.has(providerId)) {
			continue;
		}
		const providerOptions = asObject(provider.options) ?? {};
		const apiKey = providerOptions.apiKey;
		const envReference = typeof apiKey === "string" ? parseEnvReference(apiKey) : undefined;
		const hasConfigCredential = apiKey !== undefined && apiKey !== null && apiKey !== "";
		const isConnected = connected.has(providerId);
		const hasStoreCredential = storedCredentials.has(providerId);
		const models = asObject(provider.models) ?? {};
		const credentialMode = envReference
			? "env"
			: hasConfigCredential
				? "config"
				: hasStoreCredential
					? "store"
					: "none";

		drafts.push({
			originalId: providerId,
			nativeJson: prettyJson(withoutKeys(provider, PROVIDER_RESERVED_KEYS)),
			id: providerId,
			configId: stringValue(provider.id),
			custom: known.size > 0 ? !known.has(providerId) : true,
			name: stringValue(provider.name),
			api: stringValue(provider.api),
			npm: stringValue(provider.npm),
			env: stringArray(provider.env),
			whitelist: stringArray(provider.whitelist),
			blacklist: stringArray(provider.blacklist),
			baseURL: stringValue(providerOptions.baseURL),
			enterpriseUrl: stringValue(providerOptions.enterpriseUrl),
			setCacheKey: nullableBoolean(providerOptions.setCacheKey),
			timeout: numberFalseOrNull(providerOptions.timeout),
			headerTimeout: numberFalseOrNull(providerOptions.headerTimeout),
			chunkTimeout: nullableNumber(providerOptions.chunkTimeout),
			headers: headersToDraft(providerOptions.headers),
			credential: {
				mode: credentialMode,
				initialMode: credentialMode,
				value: "",
				env: envReference ?? "",
				hasConfigValue: hasConfigCredential && !envReference,
				hasStoreValue: hasStoreCredential,
				connected: isConnected,
			},
			optionExtrasJson: prettyJson(withoutKeys(providerOptions, PROVIDER_OPTION_RESERVED_KEYS)),
			providerExtrasJson: prettyJson(withoutKeys(provider, PROVIDER_RESERVED_KEYS)),
			models: Object.entries(models)
				.filter((entry): entry is [string, JsonObject] => Boolean(asObject(entry[1])))
				.map(([modelId, model]) => modelConfigToDraft(modelId, model)),
		});
	}

	return drafts;
}

export function providerV2ConfigToDraft(
	providerId: string,
	provider: JsonObject,
	options: {
		custom: boolean;
		credential: Pick<
			ProviderSettingsDraft["credential"],
			"hasStoreValue" | "connected"
		>;
	},
): ProviderSettingsDraft {
	const settings = asObject(provider.settings) ?? {};
	const compatibility = asObject(provider.compatibility) ?? {};
	const apiKey = settings.apiKey;
	const envReference = typeof apiKey === "string" ? parseEnvReference(apiKey) : undefined;
	const hasConfigCredential = apiKey !== undefined && apiKey !== null && apiKey !== "";
	const credentialMode = envReference
		? "env"
		: hasConfigCredential
			? "config"
			: options.credential.hasStoreValue
				? "store"
				: "none";
	const models = asObject(provider.models) ?? {};
	const baseURL = stringValue(settings.baseURL);
	return {
		originalId: providerId,
		nativeJson: prettyJson(withoutKeys(provider, new Set([...PROVIDER_V2_RESERVED_KEYS].filter((key) => !["body", "compatibility"].includes(key))))),
		id: providerId,
		configId: stringValue(provider.canonical),
		custom: options.custom,
		name: stringValue(provider.name),
		api: baseURL,
		npm: stripV2ProviderPackage(stringValue(provider.package)),
		env: stringArray(provider.env),
		whitelist: [],
		blacklist: [],
		baseURL,
		enterpriseUrl: stringValue(settings.enterpriseUrl),
		setCacheKey: nullableBoolean(compatibility.supportsPromptCacheKey),
		timeout: numberFalseOrNull(settings.timeout),
		headerTimeout: numberFalseOrNull(settings.headerTimeout),
		chunkTimeout: nullableNumber(settings.chunkTimeout),
		headers: headersToDraft(provider.headers),
		credential: {
			mode: credentialMode,
			initialMode: credentialMode,
			value: "",
			env: envReference ?? "",
			hasConfigValue: hasConfigCredential && !envReference,
			hasStoreValue: options.credential.hasStoreValue,
			connected: options.credential.connected,
		},
		optionExtrasJson: prettyJson(
			withoutKeys(settings, PROVIDER_V2_SETTINGS_RESERVED_KEYS),
		),
		providerExtrasJson: prettyJson(
			withoutKeys(provider, PROVIDER_V2_RESERVED_KEYS),
		),
		models: Object.entries(models)
			.filter((entry): entry is [string, JsonObject] => Boolean(asObject(entry[1])))
			.map(([modelId, model]) => modelConfigToDraft(modelId, model, "v2")),
	};
}

export function createEmptyProviderModelDraft(id = ""): ProviderSettingsModelDraft {
	return {
		id,
		originalId: null,
		apiModelId: "",
		name: id,
		description: "",
		api: "",
		npm: "",
		family: "",
		releaseDate: "",
		status: "",
		experimental: null,
		attachment: null,
		reasoning: null,
		temperature: null,
		toolCall: null,
		interleaved: null,
		limit: { context: null, input: null, output: null },
		cost: {
			input: null,
			output: null,
			cacheRead: null,
			cacheWrite: null,
			contextOver200k: {
				input: null,
				output: null,
				cacheRead: null,
				cacheWrite: null,
			},
		},
		modalities: { input: null, output: null },
		headers: [],
		optionsJson: "{}",
		variantsJson: "{}",
		extrasJson: "{}",
	};
}

export function modelConfigToDraft(modelId: string, value: unknown, configVersion?: ProviderConfigVersion): ProviderSettingsModelDraft {
	const model = asObject(value) ?? {};
	const native = configVersion === "v2" || ["modelID", "package", "settings", "body", "compatibility"].some((key) => model[key] !== undefined)
		|| Array.isArray(model.cost) || Array.isArray(model.variants) || model.canonical !== undefined
		|| asObject(model.capabilities)?.tools !== undefined || asObject(asObject(model.capabilities)?.reasoning) !== undefined;
	if (Array.isArray(model.cost)) {
		assertSafeJson(model.cost, `模型 ${modelId} 成本`);
		parseCostTiers(JSON.stringify(model.cost), false);
	}
	const providerOverride = asObject(model.provider) ?? {};
	const capabilities = asObject(model.capabilities) ?? {};
	const compatibility = asObject(model.compatibility) ?? {};
	const limit = asObject(model.limit) ?? {};
	const cost = normalizeModelCostForDraft(model.cost);
	const contextOver200k = asObject(cost.context_over_200k) ?? {};
	const modalities =
		asObject(model.modalities) ??
		(asObject(model.capabilities)
			? {
					input: capabilities.input,
					output: capabilities.output
				}
			: {});
	const interleaved =
		normalizeV2ReasoningField(compatibility.reasoningField) ??
		normalizeInterleaved(model.interleaved);
	const reasoning =
		normalizeV2Reasoning(capabilities.reasoning) ??
		nullableBoolean(model.reasoning);
	const attachment =
		Array.isArray(capabilities.input)
			? capabilities.input.includes("image")
			: nullableBoolean(model.attachment);

	return {
		...createEmptyProviderModelDraft(modelId),
		originalId: modelId,
		...(native || model.disabled !== undefined ? {
			nativeJson: prettyJson({
				...withoutKeys(model, new Set([...MODEL_RESERVED_KEYS].filter((key) => !["body", "compatibility", "capabilities", "disabled"].includes(key)))),
				// 导入和复制保留标准价格元数据，已建模数值仍由表单字段控制。
				...(Array.isArray(model.cost) ? { cost: model.cost.filter((entry) => asObject(entry)?.tier === undefined) } : {}),
			}),
		} : {}),
		apiModelId: stringValue(model.modelID) || stringValue(model.id),
		name: stringValue(model.name),
		description: stringValue(model.description),
		api: stringValue(providerOverride.api),
		npm:
			stripV2ModelPackage(stringValue(model.package)) ||
			stringValue(providerOverride.npm),
		family: stringValue(model.family),
		releaseDate: stringValue(model.releaseDate) || stringValue(model.release_date),
		status:
			model.disabled === true
				? "deprecated"
				: normalizeModelStatus(model.status),
		experimental: nullableBoolean(model.experimental),
		attachment,
		reasoning,
		temperature:
			nullableBoolean(capabilities.temperature) ??
			nullableBoolean(model.temperature),
		toolCall:
			nullableBoolean(capabilities.tools) ??
			nullableBoolean(model.tool_call),
		interleaved,
		limit: {
			context: nullableNumber(limit.context),
			input: nullableNumber(limit.input),
			output: nullableNumber(limit.output),
		},
		cost: {
			...(Array.isArray(model.cost) ? { tiersJson: prettyJson(model.cost.filter((entry) => asObject(entry)?.tier !== undefined)) } : {}),
			input: nullableNumber(cost.input),
			output: nullableNumber(cost.output),
			cacheRead: nullableNumber(cost.cache_read),
			cacheWrite: nullableNumber(cost.cache_write),
			contextOver200k: {
				input: nullableNumber(contextOver200k.input),
				output: nullableNumber(contextOver200k.output),
				cacheRead: nullableNumber(contextOver200k.cache_read),
				cacheWrite: nullableNumber(contextOver200k.cache_write),
			},
		},
		modalities: {
			input: nullableModalityArray(modalities.input),
			output: nullableModalityArray(modalities.output),
		},
		headers: headersToDraft(model.headers),
		optionsJson: prettyJson(
			asObject(model.settings) ?? asObject(model.options) ?? {},
		),
		variantsJson: prettyJson(normalizeVariantsForDraft(model.variants, native)),
		extrasJson: prettyJson(withoutKeys(model, MODEL_RESERVED_KEYS)),
	};
}

export function providerDraftToConfig(
	draft: ProviderSettingsDraft,
	existingProviderValue: unknown = {},
	configVersion: ProviderConfigVersion = "v1",
): JsonObject {
	validateProviderDraft(draft, configVersion);
	if (configVersion === "v2") {
		return providerV2DraftToConfig(draft, existingProviderValue);
	}
	const existingProvider = draft.originalId === draft.id ? asObject(existingProviderValue) ?? {} : {};
	const existingOptions = asObject(existingProvider.options) ?? {};
	const provider = parseJsonObject("Provider 扩展参数", draft.providerExtrasJson, PROVIDER_RESERVED_KEYS);
	const optionExtras = parseJsonObject("Provider options 扩展参数", draft.optionExtrasJson, PROVIDER_OPTION_RESERVED_KEYS);
	const providerOptions: JsonObject = { ...optionExtras };

	assignString(provider, "id", draft.configId);
	assignString(provider, "name", draft.name);
	assignString(provider, "api", draft.api);
	assignString(provider, "npm", draft.npm);
	assignStringArray(provider, "env", draft.env);
	assignStringArray(provider, "whitelist", draft.whitelist);
	assignStringArray(provider, "blacklist", draft.blacklist);

	assignString(providerOptions, "baseURL", draft.baseURL);
	assignString(providerOptions, "enterpriseUrl", draft.enterpriseUrl);
	assignNullable(providerOptions, "setCacheKey", draft.setCacheKey);
	assignNullable(providerOptions, "timeout", draft.timeout);
	assignNullable(providerOptions, "headerTimeout", draft.headerTimeout);
	assignNullable(providerOptions, "chunkTimeout", draft.chunkTimeout);

	if (draft.credential.mode === "env") {
		providerOptions.apiKey = `{env:${draft.credential.env.trim()}}`;
	} else if (draft.credential.mode === "config") {
		if (draft.credential.value.length > 0) {
			providerOptions.apiKey = draft.credential.value;
		} else if (
			draft.credential.hasConfigValue
			&& existingOptions.apiKey !== undefined
		) {
			providerOptions.apiKey = existingOptions.apiKey;
		} else {
			throw new Error("请输入要写入配置文件的 API key。");
		}
	}

	const providerHeaders = headersFromDraft(draft.headers, existingOptions.headers, "Provider");
	if (Object.keys(providerHeaders).length > 0) {
		providerOptions.headers = providerHeaders;
	}
	if (Object.keys(providerOptions).length > 0) {
		provider.options = providerOptions;
	}

	const existingModels = asObject(existingProvider.models) ?? {};
	const models: JsonObject = {};
	for (const model of draft.models) {
		models[model.id] = modelDraftToConfig(model, model.originalId ? existingModels[model.originalId] : undefined);
	}
	if (Object.keys(models).length > 0) {
		provider.models = models;
	}

	// 模型已按原始 ID 分别恢复，不能再按目标键名恢复凭据。
	return restoreProviderConfigSecrets(provider, withoutKeys(existingProvider, new Set(["models"]))) as JsonObject;
}

export function providerV2DraftToConfig(
	draft: ProviderSettingsDraft,
	existingProviderValue: unknown = {},
): JsonObject {
	const existingProvider = draft.originalId === draft.id ? asObject(existingProviderValue) ?? {} : {};
	const existingSettings = asObject(existingProvider.settings) ?? asObject(existingProvider.options) ?? {};
	const native = draft.nativeJson === undefined ? existingProvider : parseJsonObject("Provider native metadata", draft.nativeJson);
	const existingCompatibility = asObject(native.compatibility) ?? {};
	const provider = parseJsonObject(
		"Provider 扩展参数",
		draft.providerExtrasJson,
		PROVIDER_V2_RESERVED_KEYS,
	);
	const settings: JsonObject = {
		...parseJsonObject(
			"Provider settings 扩展参数",
			draft.optionExtrasJson,
			PROVIDER_V2_SETTINGS_RESERVED_KEYS,
		),
	};

	assignString(provider, "canonical", draft.configId);
	assignString(provider, "name", draft.name);
	assignString(provider, "package", v2ProviderPackage(draft.npm));
	assignStringArray(provider, "env", draft.env);
	if (asObject(native.body)) {
		provider.body = native.body;
	}

	assignOptionalString(
		settings,
		"baseURL",
		draft.baseURL.trim() || normalizeOptionalHttpUrl(draft.api),
	);
	assignOptionalString(settings, "enterpriseUrl", draft.enterpriseUrl);
	assignOptionalValue(settings, "timeout", draft.timeout);
	assignOptionalValue(settings, "headerTimeout", draft.headerTimeout);
	assignOptionalValue(settings, "chunkTimeout", draft.chunkTimeout);

	delete settings.apiKey;
	if (draft.credential.mode === "env") {
		settings.apiKey = `{env:${draft.credential.env.trim()}}`;
	} else if (draft.credential.mode === "config") {
		if (draft.credential.value.length > 0) {
			settings.apiKey = draft.credential.value;
		} else if (
			draft.credential.hasConfigValue
			&& existingSettings.apiKey !== undefined
		) {
			settings.apiKey = existingSettings.apiKey;
		} else {
			throw new Error("请输入要写入配置文件的 API key。");
		}
	}
	if (Object.keys(settings).length > 0) {
		provider.settings = settings;
	}

	const providerHeaders = headersFromDraft(
		draft.headers,
		existingProvider.headers ?? existingSettings.headers,
		"Provider",
	);
	if (Object.keys(providerHeaders).length > 0) {
		provider.headers = providerHeaders;
	}

	const compatibility = { ...existingCompatibility };
	assignOptionalValue(
		compatibility,
		"supportsPromptCacheKey",
		draft.setCacheKey,
	);
	if (Object.keys(compatibility).length > 0) {
		provider.compatibility = compatibility;
	}

	const existingModels = asObject(existingProvider.models) ?? {};
	const models: JsonObject = {};
	for (const model of draft.models) {
		models[model.id] = modelDraftToV2Config(model, model.originalId ? existingModels[model.originalId] : undefined);
		if (modelIsLegacyDisabled(model)) delete models[model.id];
	}
	if (Object.keys(models).length > 0) {
		provider.models = models;
	}

	// 模型已按原始 ID 分别恢复，不能再按目标键名恢复凭据。
	return restoreProviderConfigSecrets(provider, {
		...withoutKeys(existingProvider, new Set(["models"])),
		settings: existingSettings,
		headers: existingProvider.headers ?? existingSettings.headers,
	}) as JsonObject;
}

export function modelDraftToV2Config(
	model: ProviderSettingsModelDraft,
	existingValue: unknown,
): JsonObject {
	const existing = asObject(existingValue) ?? {};
	const native = model.nativeJson === undefined ? existing : parseJsonObject(`模型 ${model.id} native metadata`, model.nativeJson);
	const existingCapabilities = asObject(native.capabilities) ?? {};
	const existingCompatibility = asObject(native.compatibility) ?? {};
	const output = parseJsonObject(
		`模型 ${model.id} 扩展参数`,
		model.extrasJson,
		MODEL_RESERVED_KEYS,
	);
	assignString(output, "modelID", model.apiModelId);
	assignString(output, "family", model.family);
	assignString(output, "name", model.name);
	assignString(output, "releaseDate", model.releaseDate);
	assignString(output, "package", v2ModelPackage(model.npm));
	if (model.description.trim()) {
		output.description = model.description.trim();
	}
	if (asObject(native.body)) {
		output.body = native.body;
	}

	const settings = parseJsonObject(`模型 ${model.id} settings`, model.optionsJson);
	if (Object.keys(settings).length > 0) {
		output.settings = settings;
	}

	const headers = headersFromDraft(
		model.headers,
		existing.headers,
		`模型 ${model.id}`,
	);
	if (Object.keys(headers).length > 0) {
		output.headers = headers;
	}

	const capabilities: JsonObject = { ...existingCapabilities };
	if (model.toolCall === null) {
		delete capabilities.tools;
	} else {
		capabilities.tools = model.toolCall;
	}
	if (model.modalities.input === null) {
		delete capabilities.input;
	} else {
		capabilities.input = [...model.modalities.input];
	}
	const nativeAttachment = Array.isArray(existingCapabilities.input) ? existingCapabilities.input.includes("image") : null;
	if (model.attachment !== null && model.attachment !== nativeAttachment && Array.isArray(capabilities.input)) {
		capabilities.input = model.attachment
			? [...new Set([...capabilities.input, "image"])]
			: capabilities.input.filter((modality) => modality !== "image");
	}
	if (model.modalities.output === null) {
		delete capabilities.output;
	} else {
		capabilities.output = [...model.modalities.output];
	}
	if (model.temperature === null) {
		delete capabilities.temperature;
	} else {
		capabilities.temperature = model.temperature;
	}
	if (model.reasoning === null) {
		delete capabilities.reasoning;
	} else if (!model.reasoning) {
		capabilities.reasoning = { supported: false };
	} else {
		capabilities.reasoning = {
			...asObject(existingCapabilities.reasoning),
			supported: true,
		};
	}
	if (Object.keys(capabilities).length > 0) {
		output.capabilities = capabilities;
	}

	const compatibility = { ...existingCompatibility };
	if (model.interleaved === null) {
		delete compatibility.reasoningField;
	} else if (
		typeof model.interleaved === "string"
		|| (typeof model.interleaved === "boolean" && model.interleaved)
		|| (typeof model.interleaved === "object"
			&& model.interleaved !== null
			&& Boolean(model.interleaved.field))
	) {
		const field =
			typeof model.interleaved === "string"
				? model.interleaved
				: typeof model.interleaved === "object"
					&& model.interleaved !== null
					? model.interleaved.field
					: "";
		if (field) compatibility.reasoningField = field;
	}
	if (Object.keys(compatibility).length > 0) {
		output.compatibility = compatibility;
	}

	const variants = variantsToV2Config(
		parseJsonObject(`模型 ${model.id} variants`, model.variantsJson),
		model.nativeJson !== undefined,
	);
	if (variants.length > 0) {
		output.variants = variants;
	}

	const cost = modelCostToV2Config(model.cost, native.cost);
	if (cost.length > 0) {
		output.cost = cost;
	}
	const limit = compactObject({
		context: model.limit.context,
		input: model.limit.input,
		output: model.limit.output,
	});
	if (Object.keys(limit).length > 0) {
		output.limit = limit;
	}
	return restoreProviderConfigSecrets(output, {
		...existing,
		settings: existing.settings ?? existing.options,
		variants: Array.isArray(existing.variants) ? existing.variants : variantsToV2Config(asObject(existing.variants) ?? {}),
	}) as JsonObject;
}

export function modelDraftToConfig(model: ProviderSettingsModelDraft, existingValue: unknown): JsonObject {
	const existing = asObject(existingValue) ?? {};
	const output = parseJsonObject(`模型 ${model.id} 扩展参数`, model.extrasJson, MODEL_RESERVED_KEYS);
	assignString(output, "id", model.apiModelId);
	assignString(output, "name", model.name);
	assignString(output, "description", model.description);
	assignString(output, "family", model.family);
	assignString(output, "release_date", model.releaseDate);
	assignString(output, "status", model.status);
	assignNullable(output, "experimental", model.experimental);
	assignNullable(output, "attachment", model.attachment);
	assignNullable(output, "reasoning", model.reasoning);
	assignNullable(output, "temperature", model.temperature);
	assignNullable(output, "tool_call", model.toolCall);
	assignNullable(output, "interleaved", model.interleaved);

	const limit = compactObject({
		context: model.limit.context,
		input: model.limit.input,
		output: model.limit.output,
	});
	if (Object.keys(limit).length > 0) {
		output.limit = limit;
	}

	const contextOver200k = compactObject({
		input: model.cost.contextOver200k.input,
		output: model.cost.contextOver200k.output,
		cache_read: model.cost.contextOver200k.cacheRead,
		cache_write: model.cost.contextOver200k.cacheWrite,
	});
	const cost = compactObject({
		input: model.cost.input,
		output: model.cost.output,
		cache_read: model.cost.cacheRead,
		cache_write: model.cost.cacheWrite,
		context_over_200k: Object.keys(contextOver200k).length > 0 ? contextOver200k : null,
	});
	if (Object.keys(cost).length > 0) {
		output.cost = cost;
	}

	if (model.modalities.input !== null || model.modalities.output !== null) {
		output.modalities = compactObject({
			input: model.modalities.input === null ? null : [...model.modalities.input],
			output: model.modalities.output === null ? null : [...model.modalities.output],
		});
	}

	const providerOverride = compactObject({ api: model.api.trim() || null, npm: model.npm.trim() || null });
	if (Object.keys(providerOverride).length > 0) {
		output.provider = providerOverride;
	}

	const options = parseJsonObject(`模型 ${model.id} options`, model.optionsJson);
	if (Object.keys(options).length > 0) {
		output.options = options;
	}
	const variants = parseJsonObject(`模型 ${model.id} variants`, model.variantsJson);
	if (Object.keys(variants).length > 0) {
		output.variants = variants;
	}
	const headers = headersFromDraft(model.headers, existing.headers, `模型 ${model.id}`);
	if (Object.keys(headers).length > 0) {
		output.headers = headers;
	}
	return restoreProviderConfigSecrets(output, existing) as JsonObject;
}

export function normalizeModelCostForDraft(value: unknown): JsonObject {
	const costs = Array.isArray(value)
		? value.flatMap((entry): JsonObject[] => {
				const cost = asObject(entry);
				return cost ? [cost] : [];
			})
		: [asObject(value) ?? {}];
	const standard = costs.find((cost) => cost.tier === undefined) ?? {};
	const tiered =
		costs.find((cost) => {
			const tier = asObject(cost.tier);
			return tier?.type === "context" && tier.size === 200_000;
		}) ??
		asObject(standard.context_over_200k) ??
		{};
	return {
		...standard,
		cache_read: standard.cache_read ?? asObject(standard.cache)?.read,
		cache_write: standard.cache_write ?? asObject(standard.cache)?.write,
		context_over_200k: {
			...tiered,
			cache_read: tiered.cache_read ?? asObject(tiered.cache)?.read,
			cache_write: tiered.cache_write ?? asObject(tiered.cache)?.write,
		},
	};
}

export function normalizeV2Reasoning(value: unknown): boolean | null {
	if (typeof value === "boolean") return value;
	const reasoning = asObject(value);
	return reasoning && typeof reasoning.supported === "boolean"
		? reasoning.supported
		: null;
}

export function normalizeV2ReasoningField(
	value: unknown,
): { field: string } | null {
	return typeof value === "string" && value.trim()
		? { field: value.trim() }
		: null;
}

export function normalizeVariantsForDraft(value: unknown, native = false): JsonObject {
	if (!Array.isArray(value)) {
		const variants = asObject(value) ?? {};
		return native ? normalizeVariantsForDraft(variantsToV2Config(variants)) : variants;
	}
	const variants: JsonObject = {};
	for (const entry of value) {
		const variant = asObject(entry);
		const id = stringValue(variant?.id);
		if (!variant || !isValidConfigMapKey(id, 512)) throw new Error("原生 variant 必须包含有效的 ID。");
		if (Object.prototype.hasOwnProperty.call(variants, id)) throw new Error(`原生 variant ID 重复：${id}`);
		variants[id] = withoutKeys(variant, new Set(["id"]));
	}
	return variants;
}

export function modelIsLegacyDisabled(model: ProviderSettingsModelDraft): boolean {
	return model.nativeJson !== undefined && parseJsonObject(`模型 ${model.id} native metadata`, model.nativeJson).disabled === true;
}

export function modelCostToV2Config(cost: ProviderSettingsModelDraft["cost"], nativeCost: unknown): JsonObject[] {
	const result: JsonObject[] = [];
	const nativeStandard = Array.isArray(nativeCost) ? asObject(nativeCost.find((entry) => asObject(entry)?.tier === undefined)) ?? {} : {};
	if ([cost.input, cost.output, cost.cacheRead, cost.cacheWrite].some((value) => value !== null)) {
		const cache = { ...asObject(nativeStandard.cache) };
		assignOptionalValue(cache, "read", cost.cacheRead);
		assignOptionalValue(cache, "write", cost.cacheWrite);
		const standard = withoutKeys(nativeStandard, new Set(["tier", "input", "output", "cache"]));
		assignOptionalValue(standard, "input", cost.input);
		assignOptionalValue(standard, "output", cost.output);
		if (Object.keys(cache).length) standard.cache = cache;
		result.push(standard);
	}
	// 原生分级条目是档位的权威数据，基础价格始终来自表单字段。
	if (cost.tiersJson !== undefined) return [...result, ...parseCostTiers(cost.tiersJson)];
	const values = cost.contextOver200k;
	if ([values.input, values.output, values.cacheRead, values.cacheWrite].some((value) => value !== null)) {
		const cache = compactObject({ read: values.cacheRead, write: values.cacheWrite });
		result.push(compactObject({ tier: { type: "context", size: 200_000 }, input: values.input, output: values.output,
			...(Object.keys(cache).length ? { cache } : {}) }));
	}
	return result;
}

export function v2ProviderPackage(value: string): string {
	return packageWithAisdkPrefix(value);
}

export function v2ModelPackage(value: string): string {
	return packageWithAisdkPrefix(value);
}

export function packageWithAisdkPrefix(value: string): string {
	const trimmed = value.trim();
	if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
		return trimmed;
	}
	return trimmed.startsWith("@ai-sdk/") ? `aisdk:${trimmed}` : trimmed;
}

export function stripV2ProviderPackage(value: string): string {
	return value.startsWith("aisdk:@ai-sdk/") ? value.slice("aisdk:".length) : value;
}

export function stripV2ModelPackage(value: string): string {
	return stripV2ProviderPackage(value);
}

export function providerConfigRoot(version: ProviderConfigVersion): "provider" | "providers" {
	return version === "v2" ? "providers" : "provider";
}

export function resolveProviderConfigVersion(
	config: JsonObject,
	providerId: string,
	requested: ProviderConfigVersion | undefined,
): ProviderConfigVersion {
	const v2 = asObject(config.providers);
	if (v2 && providerId in v2) {
		return "v2";
	}
	const v1 = asObject(config.provider);
	if (v1 && providerId in v1) {
		return "v1";
	}
	if (v2 && !v1) {
		return "v2";
	}
	if (v1 && !v2) {
		return "v1";
	}
	if (requested) {
		return requested;
	}
	return v2 ? "v2" : "v1";
}
