"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderConfigConflictError = exports.ProviderConfigParseError = void 0;
class ProviderConfigParseError extends Error {
    constructor(message, filePath, line, column) {
        super(message);
        this.filePath = filePath;
        this.line = line;
        this.column = column;
        this.name = "ProviderConfigParseError";
    }
}
exports.ProviderConfigParseError = ProviderConfigParseError;
class ProviderConfigConflictError extends Error {
    constructor(filePath) {
        super("配置文件已在编辑器或其他进程中发生变化。请刷新设置后再保存。");
        this.filePath = filePath;
        this.name = "ProviderConfigConflictError";
    }
}
exports.ProviderConfigConflictError = ProviderConfigConflictError;
//# sourceMappingURL=types.js.map