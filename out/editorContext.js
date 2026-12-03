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
exports.registerEditorContextCommands = registerEditorContextCommands;
exports.buildEditorTaskDraft = buildEditorTaskDraft;
const vscode = __importStar(require("vscode"));
const editorContext_1 = require("./shared/editorContext");
function registerEditorContextCommands(compose) {
    const createDraft = async (action, uri, diagnostic) => {
        try {
            const editor = vscode.window.activeTextEditor;
            const document = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
            if (!document || !['file', 'vscode-remote', 'untitled'].includes(document.uri.scheme)) {
                throw new Error('Open a text file first. / 请先打开代码文件。');
            }
            const diagnostics = action === 'fix'
                ? (diagnostic ? [diagnostic] : vscode.languages.getDiagnostics(document.uri))
                    .filter((item) => item.severity <= vscode.DiagnosticSeverity.Warning)
                : [];
            let range;
            if (action === 'fix') {
                if (diagnostics.length === 0)
                    throw new Error('No errors or warnings in this file. / 当前文件没有错误或警告。');
                const first = diagnostics[0].range;
                const start = Math.max(0, first.start.line - 8);
                const end = Math.min(document.lineCount - 1, first.end.line + 8);
                range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
            }
            else {
                if (!editor || editor.document !== document || editor.selection.isEmpty) {
                    throw new Error('Select some code first. / 请先选中代码。');
                }
                range = editor.selection;
            }
            await compose(buildEditorTaskDraft(action, document, range, diagnostics));
        }
        catch (error) {
            void vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error));
        }
    };
    return [
        vscode.commands.registerCommand('opencodeUI.explainSelection', () => createDraft('explain')),
        vscode.commands.registerCommand('opencodeUI.generateSelectionTests', () => createDraft('tests')),
        vscode.commands.registerCommand('opencodeUI.fixProblems', (uri, diagnostic) => createDraft('fix', uri, diagnostic)),
        vscode.languages.registerCodeActionsProvider([{ scheme: 'file' }, { scheme: 'vscode-remote' }, { scheme: 'untitled' }], {
            provideCodeActions(document, _range, context) {
                return context.diagnostics
                    .filter((diagnostic) => diagnostic.severity <= vscode.DiagnosticSeverity.Warning)
                    .slice(0, 10)
                    .map((diagnostic) => {
                    const action = new vscode.CodeAction('Fix with OpenCode UI', vscode.CodeActionKind.QuickFix);
                    action.diagnostics = [diagnostic];
                    action.command = {
                        title: action.title,
                        command: 'opencodeUI.fixProblems',
                        arguments: [document.uri, diagnostic]
                    };
                    return action;
                });
            }
        }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] })
    ];
}
function buildEditorTaskDraft(action, document, requestedRange, diagnostics) {
    const range = document.validateRange(requestedRange);
    const startOffset = document.offsetAt(range.start);
    const requestedEnd = document.offsetAt(range.end);
    const end = document.positionAt(Math.min(requestedEnd, startOffset + editorContext_1.EDITOR_CODE_MAX_CHARS));
    const excerpt = new vscode.Range(range.start, end);
    return {
        action,
        context: (0, editorContext_1.formatEditorContext)({
            path: document.isUntitled ? document.uri.toString() : document.uri.fsPath,
            language: document.languageId,
            text: document.getText(excerpt),
            startLine: excerpt.start.line + 1,
            startColumn: excerpt.start.character + 1,
            endLine: excerpt.end.line + 1,
            endColumn: excerpt.end.character + 1,
            unsaved: document.isDirty,
            truncated: requestedEnd > startOffset + editorContext_1.EDITOR_CODE_MAX_CHARS,
            diagnostics: diagnostics.slice(0, 20).map((item) => ({
                message: item.message,
                severity: item.severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warning',
                line: item.range.start.line + 1,
                column: item.range.start.character + 1,
                source: item.source,
                code: item.code === undefined ? undefined : String(typeof item.code === 'object' ? item.code.value : item.code)
            })),
            omittedDiagnostics: Math.max(0, diagnostics.length - 20)
        })
    };
}
//# sourceMappingURL=editorContext.js.map