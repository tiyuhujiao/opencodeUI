import type { ProviderSettingsScope } from '../shared/protocol';
export type JsonObject = Record<string, unknown>;

export type JsoncParser = typeof import("jsonc-parser");

export type ProviderSettingsPathOptions = {
	workspaceFolder?: string;
	env?: NodeJS.ProcessEnv;
	homeDir?: string;
	configVersion?: ProviderConfigVersion;
	/** 宿主已授权的来源选择；每次操作都重新核对作用域中的真实来源。 */
	sourcePath?: string;
};

export type ProviderConfigVersion = "v1" | "v2";

export type ProviderConfigTarget = {
	scope: ProviderSettingsScope;
	path: string;
	workspaceAvailable: boolean;
	customConfigPath?: string;
};

export type ProviderConfigSource = {
	path: string;
	revision: string;
	providerIds: string[];
};

export type ProviderConfigDocument = ProviderConfigTarget & {
	exists: boolean;
	revision: string;
	raw: string;
	config: JsonObject;
	sources: ProviderConfigSource[];
};

export type ProviderDraftExtractionOptions = {
	connectedProviderIds?: ReadonlySet<string>;
	storedCredentialProviderIds?: ReadonlySet<string>;
	knownProviderIds?: ReadonlySet<string>;
	configVersion?: ProviderConfigVersion;
};

export class ProviderConfigParseError extends Error {
	public constructor(
		message: string,
		public readonly filePath: string,
		public readonly line: number,
		public readonly column: number,
	) {
		super(message);
		this.name = "ProviderConfigParseError";
	}
}

export class ProviderConfigConflictError extends Error {
	public constructor(public readonly filePath: string) {
		super("配置文件已在编辑器或其他进程中发生变化。请刷新设置后再保存。");
		this.name = "ProviderConfigConflictError";
	}
}
