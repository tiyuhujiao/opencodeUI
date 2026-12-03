export type EditorTaskAction = 'explain' | 'tests' | 'fix';

export type EditorTaskDraft = {
  action: EditorTaskAction;
  context: string;
};

export const EDITOR_CONTEXT_MAX_CHARS = 60_000;
export const EDITOR_CODE_MAX_CHARS = 24_000;

export type EditorContextSnapshot = {
  path: string;
  language: string;
  text: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  unsaved: boolean;
  truncated?: boolean;
  diagnostics: Array<{
    message: string;
    severity: 'error' | 'warning';
    line: number;
    column: number;
    source?: string;
    code?: string;
  }>;
  omittedDiagnostics?: number;
};

export function formatEditorContext(snapshot: EditorContextSnapshot): string {
  const text = snapshot.text.slice(0, EDITOR_CODE_MAX_CHARS);
  const longestFence = Math.max(2, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(longestFence + 1);
  const location = `${snapshot.startLine}:${snapshot.startColumn}-${snapshot.endLine}:${snapshot.endColumn}`;
  const diagnostics = snapshot.diagnostics.slice(0, 20).map((item) => {
    const source = [item.source, item.code].filter(Boolean).join(' ').slice(0, 160);
    return `- ${item.severity} ${item.line}:${item.column}${source ? ` [${source}]` : ''}: ${item.message.slice(0, 1200)}`;
  });
  const omitted = (snapshot.omittedDiagnostics ?? 0) + Math.max(0, snapshot.diagnostics.length - 20);
  return [
    `File: ${snapshot.path.slice(0, 4096)}`,
    `Range: ${location}`,
    ...(snapshot.unsaved ? ['Source: current editor buffer (unsaved changes).'] : []),
    '',
    `${fence}${snapshot.language.replace(/[^a-zA-Z0-9_+-]/g, '').slice(0, 80)}`,
    text,
    fence,
    ...(snapshot.truncated || text.length < snapshot.text.length ? ['[Code excerpt truncated.]'] : []),
    ...(diagnostics.length ? ['', 'Diagnostics:', ...diagnostics] : []),
    ...(omitted > 0 ? [`[${omitted} additional diagnostics omitted.]`] : [])
  ].join('\n').slice(0, EDITOR_CONTEXT_MAX_CHARS);
}

export function isEditorTaskDraft(value: unknown): value is EditorTaskDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Record<string, unknown>;
  return ['explain', 'tests', 'fix'].includes(String(draft.action))
    && typeof draft.context === 'string'
    && draft.context.trim().length > 0
    && draft.context.length <= EDITOR_CONTEXT_MAX_CHARS;
}
