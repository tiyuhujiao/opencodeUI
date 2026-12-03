import { describe, expect, it } from 'vitest';
import { isExtensionResponseMessage, isWebviewRequestMessage } from '../src/shared/protocol';
import { createEmptyProviderDraft, createEmptyProviderModelDraft } from '../webview-ui/src/providerSettings';

describe('provider settings protocol guards', () => {
  it('接受完整 provider/model 保存草稿', () => {
    const draft = createEmptyProviderDraft();
    draft.id = 'custom-openai';
    draft.models = [createEmptyProviderModelDraft('gpt-custom')];
    draft.models[0].description = 'Custom model';
    draft.models[0].experimental = false;
    draft.models[0].interleaved = { field: 'reasoning_content' };
    draft.models[0].cost.contextOver200k.input = 2;
    draft.headers = [{ name: 'Authorization', value: '', hasStoredValue: true }];

    expect(isWebviewRequestMessage({
      type: 'provider.settings.save',
      requestId: 'provider-save-1',
      payload: { scope: 'global', revision: 'abc', draft }
    })).toBe(true);
  });

  it('严格拒绝错误 scope、缺失敏感值标记和错误 interleaved 对象', () => {
    expect(isWebviewRequestMessage({
      type: 'provider.settings.get',
      requestId: 'provider-get-bad',
      payload: { scope: 'folder' }
    })).toBe(false);

    const missingHeaderState = createEmptyProviderDraft();
    missingHeaderState.id = 'custom';
    missingHeaderState.headers = [{ name: 'Authorization', value: '' } as never];
    expect(isWebviewRequestMessage({
      type: 'provider.settings.save',
      requestId: 'provider-save-bad-header',
      payload: { scope: 'workspace', revision: 'abc', draft: missingHeaderState }
    })).toBe(false);

    const invalidInterleaved = createEmptyProviderDraft();
    invalidInterleaved.id = 'custom';
    invalidInterleaved.models = [createEmptyProviderModelDraft('model')];
    invalidInterleaved.models[0].interleaved = { field: 3 } as never;
    expect(isWebviewRequestMessage({
      type: 'provider.settings.save',
      requestId: 'provider-save-bad-model',
      payload: { scope: 'workspace', revision: 'abc', draft: invalidInterleaved }
    })).toBe(false);
  });

  it('校验 catalog snapshot 与完整模型响应', () => {
    const model = createEmptyProviderModelDraft('gpt-test');
    const draft = createEmptyProviderDraft();
    draft.id = 'custom';
    const snapshot = {
      scope: 'global',
      path: 'C:/Users/test/.config/opencode/opencode.json',
      exists: true,
      revision: 'abc',
      workspaceAvailable: true,
      catalog: [{
        id: 'custom',
        label: 'Custom',
        source: 'config',
        api: '',
        npm: '@ai-sdk/openai-compatible',
        builtIn: false,
        connected: true,
        credentialStored: true,
        credentialType: 'api',
        configuredInScope: true,
        env: [],
        modelCount: 1,
        authMethods: [{ type: 'api', label: 'API key', prompts: [] }]
      }],
      configured: [draft]
    };

    expect(isExtensionResponseMessage({
      type: 'provider.settings.get.response',
      requestId: 'provider-get-1',
      ok: true,
      payload: snapshot
    })).toBe(true);
    expect(isExtensionResponseMessage({
      type: 'provider.settings.models.response',
      requestId: 'provider-models-1',
      ok: true,
      payload: { providerId: 'custom', models: [model] }
    })).toBe(true);
  });

  it('来源 ID 仅接受非空、无 NUL、最多 128 字符的不透明标识，所有来源请求共用约束', () => {
    const draft = createEmptyProviderDraft();
    draft.id = 'custom';
    const requests = [
      { type: 'provider.settings.get', payload: { scope: 'global' } },
      { type: 'provider.settings.save', payload: { scope: 'global', revision: 'r', draft } },
      { type: 'provider.settings.delete', payload: { scope: 'global', revision: 'r', providerId: 'custom' } },
      { type: 'provider.settings.openConfig', payload: { scope: 'global' } },
      { type: 'provider.settings.upstreamModels', payload: { scope: 'global', draft, endpoint: 'https://example.test/v1' } }
    ];
    for (const request of requests) {
      expect(isWebviewRequestMessage({ ...request, requestId: 'r', payload: { ...request.payload, sourceId: 'opaque-source' } })).toBe(true);
      expect(isWebviewRequestMessage({ ...request, requestId: 'r', payload: { ...request.payload, sourceId: 'x'.repeat(128) } })).toBe(true);
      for (const sourceId of ['', ' ', 'x'.repeat(129), 'bad\0id', 42]) {
        expect(isWebviewRequestMessage({ ...request, requestId: 'r', payload: { ...request.payload, sourceId } })).toBe(false);
      }
    }
  });

  it('接受原生 metadata、原模型身份和多档费用，并拒绝畸形 JSON、负费用及超限来源快照', () => {
    const draft = createEmptyProviderDraft();
    draft.id = 'custom';
    draft.models = [createEmptyProviderModelDraft('m')];
    draft.models[0].originalId = 'original';
    draft.models[0].nativeJson = JSON.stringify({ body: { custom: true }, compatibility: { maxTokensField: 'max_tokens' } });
    draft.nativeJson = JSON.stringify({ body: { trace: true } });
    draft.models[0].cost.input = 0;
    draft.models[0].cost.tiersJson = JSON.stringify([{ tier: { type: 'context', size: 300000 }, cache: { read: 0.1 }, unknown: true }]);
    const request = () => ({ type: 'provider.settings.save', requestId: 'r', payload: { scope: 'global', revision: 'r', draft } });
    expect(isWebviewRequestMessage(request())).toBe(true);
    draft.models[0].originalId = null;
    expect(isWebviewRequestMessage(request())).toBe(true);
    draft.models[0].cost.input = -1;
    expect(isWebviewRequestMessage(request())).toBe(false);
    draft.models[0].cost.input = null;
    draft.models[0].nativeJson = '[]';
    expect(isWebviewRequestMessage(request())).toBe(false);
    draft.models[0].nativeJson = '{}';
    draft.models[0].optionsJson = '{"nested":{"value":1e400}}';
    expect(isWebviewRequestMessage(request())).toBe(false);
    draft.models[0].optionsJson = '{}';
    const sources = Array.from({ length: 128 }, (_, index) => ({ id: `s-${index}`, path: `C:/config/${index}.json`, providerIds: ['custom'] }));
    const snapshot = { scope: 'global', path: sources[0].path, exists: true, revision: 'r', workspaceAvailable: true,
      sourceId: sources[0].id, sources, configured: [draft], catalog: [] };
    const response = () => ({ type: 'provider.settings.get.response', requestId: 'r', ok: true, payload: snapshot });
    expect(isExtensionResponseMessage(response())).toBe(true);
    snapshot.sources.push({ id: 'overflow', path: 'C:/overflow.json', providerIds: [] });
    expect(isExtensionResponseMessage(response())).toBe(false);
  });

  it('校验 API key、OAuth authorize/callback 与外部链接消息', () => {
    expect(isWebviewRequestMessage({
      type: 'provider.auth.api',
      requestId: 'auth-api-1',
      payload: { providerId: 'cloudflare-workers-ai', key: 'secret', metadata: { accountId: 'account' } }
    })).toBe(true);
    expect(isWebviewRequestMessage({
      type: 'provider.auth.oauth.authorize',
      requestId: 'auth-oauth-1',
      payload: { providerId: 'openai', method: 0, inputs: {} }
    })).toBe(true);
    expect(isWebviewRequestMessage({
      type: 'provider.auth.oauth.callback',
      requestId: 'auth-callback-1',
      payload: { providerId: 'openai', method: 0, code: 'code' }
    })).toBe(true);
    expect(isExtensionResponseMessage({
      type: 'provider.auth.oauth.authorize.response',
      requestId: 'auth-oauth-1',
      ok: true,
      payload: {
        providerId: 'openai',
        method: 0,
        authorization: { url: 'https://auth.openai.com', method: 'auto', instructions: 'Enter code: ABCD' }
      }
    })).toBe(true);
    expect(isWebviewRequestMessage({
      type: 'provider.auth.api',
      requestId: 'auth-api-bad',
      payload: { providerId: 'openai', key: '', metadata: {} }
    })).toBe(false);
  });
});
