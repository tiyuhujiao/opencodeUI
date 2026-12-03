import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addProviderVariant,
  createEmptyProviderModelDraft,
  createProviderFormGuard,
  duplicateProviderModelDraft,
  duplicateProviderVariant,
  getModelThinkingAvailability,
  getOrderedThinkingVariantEntries,
  getRequestOptionValue,
  modelRequestOptionsJson,
  parseEditableJsonObject,
  renameThinkingLevelEntry,
  setRequestOption,
  setVariantRequestOption,
  supportsOpenAiServiceTier,
  updateModelRequestOptions
} from '../webview-ui/src/providerSettings';

const root = path.resolve(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'webview-ui/src/components/provider/ProviderSettingsPage.tsx'), 'utf8');
const editors = [
  'ProviderSettingsEditors.tsx',
  'ProviderEditorFields.tsx',
  'ProviderQuickSetupEditor.tsx',
  'ProviderAdvancedEditor.tsx',
  'ProviderModelsEditor.tsx'
].map((file) => fs.readFileSync(path.join(root, 'webview-ui/src/components/provider', file), 'utf8')).join('\n');
const app = fs.readFileSync(path.join(root, 'webview-ui/src/App.tsx'), 'utf8');

describe('native provider configuration UI', () => {
  it('edits real settings and body overlays without flattening or losing metadata', () => {
    const source = JSON.stringify({ high: {
      settings: { reasoningEffort: 'high', serviceTier: 'default', extra: 7 },
      body: { service_tier: 'priority', trace: true },
      headers: { Authorization: '' },
      vendor: 'keep'
    } });
    const first = setVariantRequestOption(source, 'high', 'reasoningEffort', 'low')!;
    const updated = parseEditableJsonObject(setVariantRequestOption(first, 'high', 'serviceTier', 'flex')!)!;
    expect(updated.high).toEqual({
      settings: { reasoningEffort: 'low', serviceTier: 'default', extra: 7 },
      body: { service_tier: 'flex', trace: true },
      headers: { Authorization: '' },
      vendor: 'keep'
    });
    expect(getRequestOptionValue(updated.high as Record<string, unknown>, 'serviceTier')).toBe('flex');
    expect(setVariantRequestOption(source, 'high', 'disabled', true)).toBeNull();
  });

  it('keeps native thinking IDs aligned with their effective wire effort', () => {
    const source = '{"high":{"settings":{"reasoningEffort":"high"},"body":{"reasoning":{"effort":"high","summary":"auto"}}}}';
    const updated = parseEditableJsonObject(renameThinkingLevelEntry(source, 'high', 'low')!)!;
    expect(updated.low).toEqual({ settings: { reasoningEffort: 'high' }, body: { reasoning: { effort: 'low', summary: 'auto' } } });
    expect(getOrderedThinkingVariantEntries(JSON.stringify(updated))?.[0][0]).toBe('low');
    expect(getModelThinkingAvailability({ reasoning: null, variantsJson: JSON.stringify(updated) }).available).toBe(true);
  });

  it('adds native variants and copies without borrowing masked credentials', () => {
    const source = '{"high":{"settings":{"reasoningEffort":"high","apiKey":""},"headers":{"Authorization":"","X-Region":"east"},"vendor":7}}';
    const copied = parseEditableJsonObject(duplicateProviderVariant(source, 'high')!)!;
    expect(copied['high-copy']).toEqual({ settings: { reasoningEffort: 'high' }, headers: { 'X-Region': 'east' }, vendor: 7 });
    const added = parseEditableJsonObject(addProviderVariant(source, 'medium', true, true)!)!;
    expect(added.medium).toEqual({ settings: { reasoningEffort: 'medium' } });
  });

  it('copies models with complete native metadata but without stored secret references', () => {
    const model = createEmptyProviderModelDraft('deployment');
    model.originalId = 'deployment';
    model.apiModelId = 'upstream-id';
    model.optionsJson = '{"apiKey":"","reasoningEffort":"low"}';
    model.nativeJson = '{"body":{"service_tier":"priority"},"capabilities":{"reasoning":{"supported":true,"effort":["low","high"]}}}';
    model.cost.tiersJson = '[{"tier":{"type":"context","size":128000},"input":2,"output":4}]';
    model.headers = [{ name: 'Authorization', value: '', hasStoredValue: true }];
    const copy = duplicateProviderModelDraft(model, [model]);
    expect(copy.originalId).toBeNull();
    expect(copy.apiModelId).toBe('upstream-id');
    expect(JSON.parse(copy.nativeJson!)).toEqual(JSON.parse(model.nativeJson));
    expect(copy.cost.tiersJson).toBe(model.cost.tiersJson);
    expect(copy.headers).toEqual([]);
    expect(JSON.parse(copy.optionsJson)).toEqual({ reasoningEffort: 'low' });
  });

  it('edits model-level effective body overrides without overwriting settings or capability metadata', () => {
    const model = createEmptyProviderModelDraft('gpt-test');
    model.optionsJson = '{"serviceTier":"default","adapterOption":7}';
    model.nativeJson = '{"body":{"service_tier":"priority"},"compatibility":{"maxTokensField":"max_completion_tokens"}}';
    const value = modelRequestOptionsJson(model);
    const updated = updateModelRequestOptions(model, setRequestOption(value, 'serviceTier', 'flex')!)!;
    expect(JSON.parse(updated.optionsJson)).toEqual(JSON.parse(model.optionsJson));
    expect(JSON.parse(updated.nativeJson!)).toEqual({ body: { service_tier: 'flex' }, compatibility: { maxTokensField: 'max_completion_tokens' } });
  });

  it.each(['@ai-sdk/openai', 'aisdk:@ai-sdk/openai', '@opencode/ai/providers/openai', '@opencode/ai/providers/openai/chat', '@opencode/ai/providers/openai/responses'])('recognizes the OpenAI service-tier runtime %s', (npm) => {
    const model = createEmptyProviderModelDraft('gpt-test');
    model.family = 'gpt';
    expect(supportsOpenAiServiceTier(model, npm)).toBe(true);
  });

  it('invalidates late replies on edits, edit-then-undo and local ID changes before blur', () => {
    const guard = createProviderFormGuard();
    const initial = guard.capture();
    expect(guard.accepts(initial)).toBe(true);
    guard.edited();
    expect(guard.accepts(initial)).toBe(false);
    const save = guard.capture();
    guard.edited();
    guard.edited();
    expect(guard.accepts(save)).toBe(false);
    expect(page).toContain('onInputCapture={() => formGuardRef.current.edited()}');
    expect(page).toContain('formGuardRef.current.accepts(pending.generation)');
    expect(page).toContain('disabled={loading || refreshing || saving || deleting}');
  });

  it('passes opaque source IDs on source-bound operations and displays actual tiers instead of forcing 200k', () => {
    expect(page).toContain("aria-label={t('Configuration source')}");
    expect(page).toContain('sourceId: snapshot.sourceId');
    expect(page).toContain('sourceId: snapshotRef.current?.sourceId');
    expect(editors).toContain('getNativeCostTiersJson(model.cost) !== undefined');
    expect(editors).toContain('Native context pricing tiers');
    expect(editors).toContain('native && !isNativeRequestOverlay(options)');
    expect(editors).toContain('Remove a V2 variant to disable it');
  });

  it('accepts editor drafts without unmounting unsaved provider configuration', () => {
    const draftHandler = app.slice(app.indexOf("message.type === 'composer.draft'"), app.indexOf("message.type === 'webview.ready.ack'"));
    expect(draftHandler).toContain('setComposerValue(next.value)');
    expect(draftHandler).not.toContain('setProviderSettingsOpen(false)');
  });
});
