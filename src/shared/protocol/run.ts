import type { V2FormInfo } from '../opencodeV2Form';
import type { PlanExecutionContext } from '../plans';

export type QueuedPromptSummary = {
  id: string;
  message: string;
  createdAt: number;
  attachmentCount: number;
  locked: boolean;
  commandName?: string;
};

export type RunQueueState = {
  items: QueuedPromptSummary[];
};

export type TranscriptRole = 'user' | 'assistant' | 'unknown';

export type TranscriptPartText = {
  type: 'text';
  text: string;
  streamKey?: string;
  /** Replace the accumulated stream text instead of appending to it. */
  replace?: boolean;
};

export type TranscriptPartReasoning = {
  type: 'reasoning';
  text: string;
  streamKey?: string;
  /** Replace the accumulated stream text instead of appending to it. */
  replace?: boolean;
  raw?: unknown;
};

export type TranscriptPartTool = {
  type: 'tool';
  toolName: string;
  status: string;
  raw: unknown;
};

export type TranscriptPartImage = {
  type: 'image';
  src: string;
  alt?: string;
};

export type TranscriptPartUnknown = {
  type: 'unknown';
  raw: unknown;
};

export type TranscriptPart =
  | TranscriptPartText
  | TranscriptPartReasoning
  | TranscriptPartTool
  | TranscriptPartImage
  | TranscriptPartUnknown;

export type TranscriptMessage = {
  id?: string;
  created?: number;
  completed?: number;
  finish?: string;
  role: TranscriptRole;
  parts: TranscriptPart[];
  contextUsage?: ContextUsage;
  messageUsage?: MessageUsage[];
};

export type ActiveRunSnapshot = {
  requestId: string;
  revision: number;
  sessionId?: string;
  startedAt: number;
  promptText: string;
  placeholderTitle: string;
  startedNewSession: boolean;
  transcript: TranscriptMessage[];
  assistantIndex: number;
  planExecution?: PlanExecutionContext;
  pendingPermission?: {
    permissionId: string;
    sessionId: string;
    toolName: string;
    patterns: string[];
    message?: string;
  };
  pendingQuestion?: {
    questionId: string;
    sessionId: string;
    questions: QuestionInfo[];
    form?: V2FormInfo;
  };
};

export type TerminalRunSnapshot = ActiveRunSnapshot & {
  outcome: 'done' | 'stopped' | 'failed';
  completedAt: number;
};

export type ContextUsage = {
  usedTokens: number;
  model?: string;
};

export type MessageUsage = {
  messageId: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cost?: number;
};

export type RunStartResponseMessage = {
  type: 'run.start.response';
  requestId: string;
  ok: true;
};

export type RunQueueAddResponseMessage = {
  type: 'run.queue.add.response';
  requestId: string;
  ok: true;
  payload: {
    state: RunQueueState;
  };
};

export type RunQueueUpdateResponseMessage = {
  type: 'run.queue.update.response';
  requestId: string;
  ok: true;
  payload: {
    state: RunQueueState;
  };
};

export type RunQueueRemoveResponseMessage = {
  type: 'run.queue.remove.response';
  requestId: string;
  ok: true;
  payload: {
    state: RunQueueState;
  };
};

export type RunQueueStateMessage = {
  type: 'run.queue.state';
  requestId: string;
  ok: true;
  payload: RunQueueState;
};

export type RunStopResponseMessage = {
  type: 'run.stop.response';
  requestId: string;
  ok: true;
  payload: {
    stopped: boolean;
  };
};

export type RunStreamEvent =
  | {
      type: 'part';
      part: TranscriptPart;
    }
  | {
      type: 'turn.start';
      prompts: Array<{
        queueId: string;
        messageId: string;
        message: string;
        created: number;
      }>;
      created: number;
    }
  | {
      type: 'context.usage';
      usage: ContextUsage;
    }
  | {
      type: 'message.usage';
      usage: MessageUsage;
    }
  | {
      type: 'permission';
      permissionId: string;
      sessionId: string;
      toolName: string;
      patterns: string[];
      message?: string;
    }
  | {
      type: 'question';
      questionId: string;
      sessionId: string;
      questions: QuestionInfo[];
      form?: V2FormInfo;
    }
  | {
      type: 'session';
      sessionId: string;
    }
  | {
      type: 'error';
      error: string;
    }
  | {
      type: 'done' | 'stopped';
    };

export type RunEventMessage = {
  type: 'run.event';
  requestId: string;
  ok: true;
  payload: {
    event: RunStreamEvent;
    revision: number;
  };
};

export type RunSnapshotMessage = {
  type: 'run.snapshot';
  requestId: string;
  ok: true;
  payload: {
    queue: RunQueueState;
    activeRun?: ActiveRunSnapshot;
    terminalRun?: TerminalRunSnapshot;
  };
};

export type QuestionOption = {
  label: string;
  description: string;
};

export type QuestionInfo = {
  header: string;
  question: string;
  options: QuestionOption[];
  multiple?: boolean;
  custom?: boolean;
};

export type PermissionReplyResponseMessage = {
  type: 'permission.reply.response';
  requestId: string;
  ok: true;
  payload: {
    permissionId: string;
    reply: 'once' | 'always' | 'reject';
  };
};

export type QuestionReplyResponseMessage = {
  type: 'question.reply.response';
  requestId: string;
  ok: true;
  payload: {
    questionId: string;
  };
};

export type QuestionRejectResponseMessage = {
  type: 'question.reject.response';
  requestId: string;
  ok: true;
  payload: {
    questionId: string;
  };
};
