import type { VsCodeApi } from './vscodeApi'

export type EditorDraftState = { value: string; receivedIds: string[] }

export function readEditorDraft(api: VsCodeApi | undefined): EditorDraftState {
  try {
    const state = api?.getState<{ editorDraft?: EditorDraftState }>()?.editorDraft
    return {
      value: typeof state?.value === 'string' ? state.value : '',
      receivedIds: Array.isArray(state?.receivedIds)
        ? state.receivedIds.filter((id): id is string => typeof id === 'string').slice(-64)
        : []
    }
  } catch {
    return { value: '', receivedIds: [] }
  }
}

export function appendEditorDraft(state: EditorDraftState, id: string, instruction: string, context: string): EditorDraftState {
  if (state.receivedIds.includes(id)) return state
  const text = `${instruction}\n\n${context}`
  return {
    value: state.value.trim() ? `${state.value}\n\n${text}` : text,
    receivedIds: [...state.receivedIds, id].slice(-64)
  }
}

export function persistEditorDraft(api: VsCodeApi | undefined, draft: EditorDraftState): void {
  try {
    const state = api?.getState<Record<string, unknown>>() ?? {}
    api?.setState({ ...state, editorDraft: draft })
  } catch {
    // Draft editing remains available when the host cannot persist webview state.
  }
}
