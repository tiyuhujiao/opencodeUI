"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isObject = isObject;
exports.isBoundedString = isBoundedString;
exports.isStringArray = isStringArray;
exports.isNonEmptyString = isNonEmptyString;
exports.isNonNegativeInteger = isNonNegativeInteger;
function isObject(value) {
    return typeof value === 'object' && value !== null;
}
function isBoundedString(value, maxLength = 100000) {
    return typeof value === 'string' && value.length <= maxLength;
}
function isStringArray(value, maxItems = 500, maxItemLength = 2048) {
    return Array.isArray(value)
        && value.length <= maxItems
        && value.every((item) => isBoundedString(item, maxItemLength));
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
function isNonNegativeInteger(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}
//# sourceMappingURL=validationUtils.js.map