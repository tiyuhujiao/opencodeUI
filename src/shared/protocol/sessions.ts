import type { TranscriptMessage } from './run';

export type SessionSummary = {
  id: string;
  title: string;
  updated: string;
};

export type SessionsListResponseMessage = {
  type: 'sessions.list.response';
  requestId: string;
  ok: true;
  payload: {
    sessions: SessionSummary[];
  };
};

export type SessionSearchHit = {
  sessionId: string;
  title: string;
  updated: string;
  messageIndex: number;
  messageId?: string;
  role: 'user' | 'assistant';
  occurrence: number;
  snippet: string;
  snippetMatch?: {
    start: number;
    end: number;
  };
};

export type SessionsSearchResponseMessage = {
  type: 'sessions.search.response';
  requestId: string;
  ok: true;
  payload: {
    query: string;
    hits: SessionSearchHit[];
  };
};

export type SessionExportResponseMessage = {
  type: 'session.export.response';
  requestId: string;
  ok: true;
  payload: {
    messages: TranscriptMessage[];
  };
};

export type SessionMarkdownExportResponseMessage = {
  type: 'session.export.markdown.response';
  requestId: string;
  ok: true;
  payload: {
    opened: true;
    filePath?: string;
  };
};

export type SubtaskTranscriptResponseMessage = {
  type: 'subtask.transcript.response';
  requestId: string;
  ok: true;
  payload: {
    sessionId: string;
    messages: TranscriptMessage[];
  };
};

export type SessionDeleteResponseMessage = {
  type: 'session.delete.response';
  requestId: string;
  ok: true;
  payload: {
    deleted: boolean;
  };
};

export type SessionTimelineItem = {
  messageId: string;
  created: number;
  text: string;
  assistantText: string;
  toolCount: number;
  reasoningCount: number;
  stepCount: number;
};

export type SessionTimelineResponseMessage = {
  type: 'session.timeline.response';
  requestId: string;
  ok: true;
  payload: {
    sessionId: string;
    revertMessageId?: string;
    items: SessionTimelineItem[];
  };
};

export type SessionUndoResponseMessage = {
  type: 'session.undo.response';
  requestId: string;
  ok: true;
  payload: {
    changed: boolean;
    sessionId: string;
    revertMessageId?: string;
    composerText?: string;
  };
};

export type SessionRevertResponseMessage = {
  type: 'session.revert.response';
  requestId: string;
  ok: true;
  payload: {
    changed: boolean;
    sessionId: string;
    revertMessageId?: string;
    composerText?: string;
  };
};

export type SessionRedoResponseMessage = {
  type: 'session.redo.response';
  requestId: string;
  ok: true;
  payload: {
    changed: boolean;
    sessionId: string;
    revertMessageId?: string;
    composerText?: string;
  };
};

export type SessionForkResponseMessage = {
  type: 'session.fork.response';
  requestId: string;
  ok: true;
  payload: {
    sourceSessionId: string;
    sessionId: string;
  };
};
