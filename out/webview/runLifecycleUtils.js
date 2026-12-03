"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toNonNegativeFiniteNumber = toNonNegativeFiniteNumber;
exports.isRecord = isRecord;
function toNonNegativeFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? value
        : undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
//# sourceMappingURL=runLifecycleUtils.js.map