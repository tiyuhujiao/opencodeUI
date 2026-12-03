import * as vscode from 'vscode';
import { configureServePortStorage, disposeServeManager, ensureServeRunning, requestServeJson } from './bridge/serveManager';
import { initializeDiagnostics, logError, logInfo, logWarn, showDiagnostics } from './diagnostics';
import { createInlineDiffController } from './inlineDiff';
import { SidebarProvider } from './webview/SidebarProvider';
import { registerEditorContextCommands } from './editorContext';
import type { HostKind } from './shared/protocol';

const LAST_PORT_KEY_PREFIX = 'opencodeUI.serve.lastPort';

export function activate(context: vscode.ExtensionContext): void {
  initializeDiagnostics(context);

  const hostKind = resolveHostKind(vscode.env.remoteName, process.platform);
  const inlineDiff = createInlineDiffController({
    requestServeJson: <T>(pathname: string) =>
      requestServeJson<T>(pathname, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath),
    log: (level, message) => {
      if (level === 'error') {
        logError(message);
        return;
      }
      if (level === 'warn') {
        logWarn(message);
        return;
      }
      logInfo(message);
    }
  });
  const sidebarProvider = new SidebarProvider(
    context.extensionUri,
    context.workspaceState,
    hostKind,
    vscode.env.remoteName,
    inlineDiff
  );

  const lastPortKey = buildLastPortKey(hostKind, vscode.env.remoteName);
  configureServePortStorage({
    getLastPort: () => context.globalState.get<number>(lastPortKey),
    setLastPort: async (port: number) => {
      await context.globalState.update(lastPortKey, port);
    },
    getPassword: (port: number) =>
      context.secrets.get(buildServePasswordKey(lastPortKey, port)),
    setPassword: async (port: number, password: string | undefined) => {
      const key = buildServePasswordKey(lastPortKey, port);
      if (password) {
        await context.secrets.store(key, password);
      } else {
        await context.secrets.delete(key);
      }
    }
  });

  if (hostKind === 'unsupported') {
    void vscode.window.showWarningMessage('OpenCode UI 当前支持 Windows、macOS、Linux、Remote-WSL 与 Remote-SSH 环境。');
  } else {
    void ensureServeRunning(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      logError(`ensureServeRunning failed: ${message}`);
      console.error('[opencode-ui] ensureServeRunning failed:', message);
      void vscode.window.showWarningMessage(`OpenCode serve 启动失败：${message}`);
    });
  }

  context.subscriptions.push(
    sidebarProvider,
    ...registerEditorContextCommands((draft) => sidebarProvider.composeEditorTask(draft)),
    vscode.window.registerWebviewViewProvider('opencodeUI.sidebar', sidebarProvider, {
      webviewOptions: {
        retainContextWhenHidden: true
      }
    }),
    vscode.commands.registerCommand('opencodeUI.refresh', () => {
      sidebarProvider.refresh();
    }),
    vscode.commands.registerCommand('opencodeUI.openSidebar', async () => {
      await vscode.commands.executeCommand('workbench.view.extension.opencodeUI');
    }),
    vscode.commands.registerCommand('opencodeUI.showDiagnostics', () => {
      showDiagnostics();
    })
  );
}

export function deactivate(): Promise<void> {
	return disposeServeManager();
}

export function resolveHostKind(remoteName: string | undefined, platform: NodeJS.Platform = process.platform): HostKind {
  if (remoteName === 'wsl' && platform === 'linux') {
    return 'wsl';
  }

  if (!remoteName && platform === 'win32') {
    return 'local-windows';
  }

  if (!remoteName && platform === 'linux') {
    return 'local-linux';
  }

  if (!remoteName && platform === 'darwin') {
    return 'local-macos';
  }

  if (remoteName === 'ssh-remote' && platform === 'linux') {
    return 'remote-ssh-linux';
  }

  if (remoteName && platform === 'linux') {
    return 'remote-linux';
  }

  if (remoteName === 'ssh-remote' && platform === 'darwin') {
    return 'remote-ssh-macos';
  }

  if (remoteName && platform === 'darwin') {
    return 'remote-macos';
  }

  return 'unsupported';
}

export function buildLastPortKey(hostKind: HostKind, remoteName: string | undefined): string {
  const scope = `${hostKind}:${remoteName ?? 'local'}`.replace(/[^A-Za-z0-9._:-]+/g, '-');
  return `${LAST_PORT_KEY_PREFIX}.${scope}`;
}

export function buildServePasswordKey(lastPortKey: string, port: number): string {
  return `${lastPortKey}.password.${String(port)}`;
}
