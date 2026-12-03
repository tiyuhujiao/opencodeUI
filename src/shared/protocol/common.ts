import type { ActiveRunSnapshot, RunQueueState, TerminalRunSnapshot } from './run';

export type HostKind =
  | 'local-windows'
  | 'local-linux'
  | 'local-macos'
  | 'wsl'
  | 'remote-ssh-linux'
  | 'remote-linux'
  | 'remote-ssh-macos'
  | 'remote-macos'
  | 'unsupported';

export type OpencodeCompatibility = {
  binary: string;
  minimumVersion: string;
  isCompatible: boolean;
  version?: string;
  warning?: string;
};

export type WebviewReadyAckMessage = {
  type: 'webview.ready.ack';
  requestId: string;
  ok: true;
  payload: {
    hostKind: HostKind;
    isSupportedHost: boolean;
    remoteName?: string;
    workspaceFolderPath?: string;
    lastSelectedModel?: string;
    lastSelectedAgent?: string;
    opencode?: OpencodeCompatibility;
    queue: RunQueueState;
    activeRun?: ActiveRunSnapshot;
    terminalRun?: TerminalRunSnapshot;
  };
};

export type WebviewErrorMessage = {
  type: 'webview.error';
  requestId: string;
  ok: false;
  error: string;
};

export type SelfcheckResponseMessage = {
  type: 'selfcheck.response';
  requestId: string;
  ok: true;
  payload: {
    hostKind: HostKind;
    isSupportedHost: boolean;
    remoteName?: string;
    opencodeBinary: string;
    opencode?: OpencodeCompatibility;
    health: { ok: true; version?: string } | { ok: false; error: string };
    sessions: { ok: true; count: number } | { ok: false; error: string };
    models: { ok: true; count: number } | { ok: false; error: string };
    agents: { ok: true; count: number } | { ok: false; error: string };
  };
};
