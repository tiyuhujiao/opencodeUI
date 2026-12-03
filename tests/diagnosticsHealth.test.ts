import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('authoritative diagnostics health', () => {
  it('使用 OpenCode global health、重试与可见状态定时刷新', () => {
    const provider = readFileSync(join(process.cwd(), 'src/webview/SidebarProvider.ts'), 'utf8');
    const app = [
      readFileSync(join(process.cwd(), 'webview-ui/src/App.tsx'), 'utf8'),
      readFileSync(join(process.cwd(), 'webview-ui/src/appPresentation.tsx'), 'utf8'),
      readFileSync(join(process.cwd(), 'webview-ui/src/useSelfcheck.ts'), 'utf8')
    ].join('\n');
    expect(provider).toContain('"/global/health"');
    expect(provider).toContain('for (let attempt = 0; attempt < 2; attempt += 1)');
    expect(app).toContain("document.visibilityState === 'visible'");
    expect(app).toContain('window.setInterval(refresh, 30_000)');
    expect(app).toContain('const states = Object.values(selfcheck).map((entry) => entry.state)');
    expect(app).toContain('opencode: {selfcheck.opencode.state}');
    expect(app).toContain('latestRequestIdRef.current = requestId');
    expect(app).toContain('if (latestRequestIdRef.current !== requestId) return false');
    expect(app).toContain('if (message.payload.health.ok) {');
    expect(app).toContain('clearTransientServeErrors()');
    expect(app).toContain('scheduleSelfcheckRecovery()');
    expect(app).toContain('if (isTransientServeError(message.error)) {');

    const readyHandler = app.slice(
      app.indexOf("if (message.type === 'webview.ready.ack'"),
      app.indexOf("if (message.type === 'inlineDiff.state'")
    );
    expect(readyHandler).not.toContain('clearTransientServeErrors()');
  });
});
