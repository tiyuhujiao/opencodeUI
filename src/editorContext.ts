import * as vscode from 'vscode';
import {
  EDITOR_CODE_MAX_CHARS,
  formatEditorContext,
  type EditorTaskAction,
  type EditorTaskDraft
} from './shared/editorContext';

export function registerEditorContextCommands(
  compose: (draft: EditorTaskDraft) => Promise<void>
): vscode.Disposable[] {
  const createDraft = async (action: EditorTaskAction, uri?: vscode.Uri, diagnostic?: vscode.Diagnostic): Promise<void> => {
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
      let range: vscode.Range;
      if (action === 'fix') {
        if (diagnostics.length === 0) throw new Error('No errors or warnings in this file. / 当前文件没有错误或警告。');
        const first = diagnostics[0].range;
        const start = Math.max(0, first.start.line - 8);
        const end = Math.min(document.lineCount - 1, first.end.line + 8);
        range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
      } else {
        if (!editor || editor.document !== document || editor.selection.isEmpty) {
          throw new Error('Select some code first. / 请先选中代码。');
        }
        range = editor.selection;
      }
      await compose(buildEditorTaskDraft(action, document, range, diagnostics));
    } catch (error) {
      void vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error));
    }
  };

  return [
    vscode.commands.registerCommand('opencodeUI.explainSelection', () => createDraft('explain')),
    vscode.commands.registerCommand('opencodeUI.generateSelectionTests', () => createDraft('tests')),
    vscode.commands.registerCommand('opencodeUI.fixProblems', (uri?: vscode.Uri, diagnostic?: vscode.Diagnostic) =>
      createDraft('fix', uri, diagnostic)
    ),
    vscode.languages.registerCodeActionsProvider(
      [{ scheme: 'file' }, { scheme: 'vscode-remote' }, { scheme: 'untitled' }],
      {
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
      },
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
    )
  ];
}

export function buildEditorTaskDraft(
  action: EditorTaskAction,
  document: vscode.TextDocument,
  requestedRange: vscode.Range,
  diagnostics: readonly vscode.Diagnostic[]
): EditorTaskDraft {
  const range = document.validateRange(requestedRange);
  const startOffset = document.offsetAt(range.start);
  const requestedEnd = document.offsetAt(range.end);
  const end = document.positionAt(Math.min(requestedEnd, startOffset + EDITOR_CODE_MAX_CHARS));
  const excerpt = new vscode.Range(range.start, end);
  return {
    action,
    context: formatEditorContext({
      path: document.isUntitled ? document.uri.toString() : document.uri.fsPath,
      language: document.languageId,
      text: document.getText(excerpt),
      startLine: excerpt.start.line + 1,
      startColumn: excerpt.start.character + 1,
      endLine: excerpt.end.line + 1,
      endColumn: excerpt.end.character + 1,
      unsaved: document.isDirty,
      truncated: requestedEnd > startOffset + EDITOR_CODE_MAX_CHARS,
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
