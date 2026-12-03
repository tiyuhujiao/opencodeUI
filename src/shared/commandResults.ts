import type { TranscriptMessage, TranscriptPartTool } from './protocol';

export type CommandResultStatus = 'pending' | 'running' | 'passed' | 'failed' | 'unknown';
export type CommandResult = {
  id: string;
  command: string;
  cwd?: string;
  status: CommandResultStatus;
  exitCode?: number;
  output: string;
  outputTruncated: boolean;
};

const SHELL_TOOLS = new Set(['bash', 'shell', 'terminal', 'exec', 'exec_command', 'execute_command']);
const OUTPUT_MAX_CHARS = 12_000;
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g');

export function collectCommandResults(messages: readonly TranscriptMessage[], active: boolean): CommandResult[] {
  const results = new Map<string, CommandResult>();
  messages.forEach((message, messageIndex) => {
    if (message.role !== 'assistant') return;
    message.parts.forEach((part, partIndex) => {
      if (part.type !== 'tool' || !SHELL_TOOLS.has(part.toolName.toLowerCase())) return;
      const result = readCommandResult(part, `${message.id ?? messageIndex}:${partIndex}`, active);
      if (result) results.set(result.id, result);
    });
  });
  return [...results.values()];
}

function readCommandResult(tool: TranscriptPartTool, fallbackId: string, active: boolean): CommandResult | null {
  const root = record(tool.raw);
  const part = record(root?.part) ?? root;
  const state = record(part?.state);
  const input = readInput(state?.input ?? part?.input);
  const command = string(input?.command) ?? string(input?.cmd);
  if (!command) return null;
  const metadata = record(state?.metadata) ?? record(part?.metadata);
  // Only structured process metadata is evidence of an exit code; output text is not.
  const exitCode = [metadata?.exit, metadata?.exitCode, metadata?.exit_code, state?.exitCode, part?.exitCode]
    .find((value): value is number => typeof value === 'number' && Number.isInteger(value));
  const status = String(state?.status ?? tool.status).toLowerCase();
  const error = string(state?.error) ?? string(record(state?.error)?.message);
  const rawOutput = string(state?.output) ?? string(metadata?.output) ?? error ?? '';
  const output = rawOutput.replace(ANSI_ESCAPE, '');
  const toolId = string(part?.callID) ?? string(part?.toolCallID) ?? string(part?.id);
  const messageId = string(part?.messageID) ?? fallbackId.split(':')[0];
  return {
    id: toolId ? `${messageId}:${toolId}` : fallbackId,
    command,
    cwd: string(input?.workdir) ?? string(input?.cwd),
    status: commandStatus(status, exitCode, active, part?.executed === false, Boolean(error)),
    ...(exitCode !== undefined ? { exitCode } : {}),
    output: output.slice(0, OUTPUT_MAX_CHARS),
    outputTruncated: output.length > OUTPUT_MAX_CHARS
  };
}

function commandStatus(status: string, exitCode: number | undefined, active: boolean, notExecuted: boolean, hasError: boolean): CommandResultStatus {
  if (hasError || ['error', 'failed', 'failure', 'cancelled', 'canceled', 'stopped'].includes(status)) return 'failed';
  if (notExecuted || ['pending', 'queued', 'waiting'].includes(status)) return active ? 'pending' : 'unknown';
  if (['running', 'in_progress', 'started'].includes(status)) return active ? 'running' : 'unknown';
  if (exitCode !== undefined) return exitCode === 0 ? 'passed' : 'failed';
  return 'unknown';
}

function readInput(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return record(value);
  try {
    return record(JSON.parse(value));
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
