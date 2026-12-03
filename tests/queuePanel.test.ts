import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const app = readFileSync(join(root, 'webview-ui/src/App.tsx'), 'utf8');
const panel = readFileSync(join(root, 'webview-ui/src/components/QueuePanel.tsx'), 'utf8');

describe('composer queue panel', () => {
  it('keeps the panel in its original composer slot and delegates queue actions', () => {
    expect(app).toContain("import { QueuePanel } from './components/QueuePanel'");
    expect(app).not.toContain('function QueuePanel(');
    expect(app).toContain('<QueuePanel items={runQueue} onUpdate={updateQueuedPrompt} onRemove={removeQueuedPrompt} />');
    expect(panel).toContain('items: QueuedPromptSummary[]');
    expect(panel).toContain('onUpdate: (id: string, message: string) => void');
    expect(panel).toContain('onRemove: (id: string) => void');
    expect(panel).toContain('onUpdate(editingId, draft)');
    expect(panel).toContain('onClick={() => onRemove(item.id)}');
  });

  it('keeps the queue hidden when empty and preserves its composer markup', () => {
    expect(panel).toMatch(/if \(items\.length === 0\) \{\s+return null/);
    expect(panel).toContain('className="composer-queue"');
    expect(panel).toContain('className="composer-queue__list"');
    expect(panel).toContain('className="composer-queue__item"');
    expect(panel).toContain('className="composer-queue__attachments"');
  });

  it('preserves edit validation, focus, save and cancel behavior', () => {
    expect(panel).toContain('if (editingId && !items.some((item) => item.id === editingId))');
    expect(panel).toContain('editInputRef.current?.focus()');
    expect(panel).toContain('editInputRef.current?.select()');
    expect(panel).toContain('if (!editingId || !draft.trim()) {');
    expect(panel).toContain("if (event.key === 'Enter') {");
    expect(panel).toContain("} else if (event.key === 'Escape') {");
    expect(panel).toContain('disabled={!draft.trim()}');
  });

  it('keeps delivery locks and queued-command edit restrictions', () => {
    expect(panel).toContain('disabled={item.locked || Boolean(item.commandName)}');
    expect(panel).toContain('disabled={item.locked}');
    expect(panel).toContain("t('Queued message is already being delivered')");
    expect(panel).toContain("t('Queued commands cannot be edited')");
  });
});
